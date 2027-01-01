import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { SafetyGuardsSettingsSnapshot, SafetyRuleDraft } from "../contract.ts";
import { configPath, DEFAULT_RULES, parseConfig } from "./config.ts";
import { fieldPath, object, parseAction, parseMatch, parseMessage } from "./rules.ts";

/** Raw validated rule entry written back to config.json (preserving `enabled: false`). */
export interface RawSafetyRule {
	readonly id: string;
	readonly enabled?: boolean;
	readonly action: "warn" | "confirm" | "block";
	readonly match: Record<string, unknown>;
	readonly message?: string | { "zh-CN": string; "en-US": string };
}

export interface ValidatedRawConfig {
	readonly rules: RawSafetyRule[];
	readonly activeCount: number;
	readonly disabledCount: number;
}

/** Convert a validated raw rule list into editable UI drafts without losing disabled entries or message shape. */
export function toRuleDrafts(rawRules: readonly unknown[]): SafetyRuleDraft[] {
	return rawRules.map((entry) => {
		const raw = entry as Record<string, unknown>;
		const id = typeof raw.id === "string" ? raw.id.trim() : "";
		const enabled = raw.enabled !== false;
		const action = raw.action === "warn" || raw.action === "block" ? raw.action : "confirm";
		const matchJson = JSON.stringify(raw.match ?? {}, null, 2);
		const msg = raw.message;
		if (typeof msg === "string") {
			return {
				id,
				enabled,
				action,
				matchJson,
				messageMode: "text",
				messageZh: "",
				messageEn: "",
				messageText: msg,
			};
		}
		if (msg && typeof msg === "object" && !Array.isArray(msg)) {
			const m = msg as Record<string, unknown>;
			return {
				id,
				enabled,
				action,
				matchJson,
				messageMode: "bilingual",
				messageZh: typeof m["zh-CN"] === "string" ? m["zh-CN"] : "",
				messageEn: typeof m["en-US"] === "string" ? m["en-US"] : "",
				messageText: "",
			};
		}
		return {
			id,
			enabled,
			action,
			matchJson,
			messageMode: "bilingual",
			messageZh: "",
			messageEn: "",
			messageText: "",
		};
	});
}

/** Built-in default rules formatted as UI drafts (used only when the owner clicks Load default rules). */
export function defaultRuleDrafts(): SafetyRuleDraft[] {
	return toRuleDrafts(DEFAULT_RULES);
}

/**
 * Validate raw config using `parseConfig` (rejecting unknown keys, presets, detector, duplicates, invalid regex, etc.),
 * then produce the normalized raw rules array WITH disabled rules (`enabled: false`) preserved.
 */
export function validateRawConfig(value: unknown): ValidatedRawConfig {
	// Authoritative validation via the plugin's own parser (validates disabled rules too).
	parseConfig(value);
	const raw = object(value, "config");
	const entries = raw.rules === undefined ? [] : (raw.rules as unknown[]);
	const rules: RawSafetyRule[] = [];
	let activeCount = 0;
	let disabledCount = 0;

	for (const entry of entries) {
		const item = object(entry, "rules");
		const id = (item.id as string).trim();
		const action = parseAction(item.action, fieldPath(id, "action"));
		const match = parseMatch(item.match, fieldPath(id, "match")) as unknown as Record<string, unknown>;
		const message = item.message === undefined ? undefined : parseMessage(item.message, fieldPath(id, "message"));
		const hasExplicitEnabled = typeof item.enabled === "boolean";
		const isEnabled = item.enabled !== false;
		if (isEnabled) activeCount += 1;
		else disabledCount += 1;

		rules.push({
			id,
			...(hasExplicitEnabled ? { enabled: item.enabled } : {}),
			action,
			match,
			...(message === undefined ? {} : { message }),
		});
	}
	return { rules, activeCount, disabledCount };
}

/** Convert structured UI drafts into raw config rule entries before passing through `parseConfig`. */
export function draftsToRawRules(drafts: readonly SafetyRuleDraft[]): Record<string, unknown>[] {
	return drafts.map((draft, index) => {
		const label = draft.id.trim() || `#${index + 1}`;
		let match: unknown;
		try {
			match = JSON.parse(draft.matchJson);
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			throw new Error(`Invalid match JSON for rule "${label}": ${detail}`);
		}

		const rule: Record<string, unknown> = {
			id: draft.id,
			...(draft.enabled === false ? { enabled: false } : {}),
			action: draft.action,
			match,
		};

		if (draft.messageMode === "text") {
			if (draft.messageText.trim() !== "") {
				rule.message = draft.messageText;
			}
		} else if (draft.messageMode === "bilingual") {
			const hasZh = draft.messageZh.trim() !== "";
			const hasEn = draft.messageEn.trim() !== "";
			if (hasZh || hasEn) {
				rule.message = {
					"zh-CN": draft.messageZh,
					"en-US": draft.messageEn,
				};
			}
		}

		return rule;
	});
}

/** Atomic write via temp file in the same directory + renameSync. Cleans up temp file on failure. */
export function atomicWriteFile(path: string, content: string, mode = 0o644): void {
	const dir = dirname(path);
	mkdirSync(dir, { recursive: true });
	const tmp = join(dir, `.${basename(path)}.${process.pid}.${Date.now()}.${randomBytes(4).toString("hex")}.tmp`);
	try {
		writeFileSync(tmp, content, { encoding: "utf8", mode });
		renameSync(tmp, path);
	} catch (err) {
		try {
			if (existsSync(tmp)) unlinkSync(tmp);
		} catch {
			// Best-effort cleanup only.
		}
		throw err;
	}
}

/** Read current settings snapshot without creating or modifying files on disk. */
export function readSafetyGuardsSettings(path = configPath()): SafetyGuardsSettingsSnapshot {
	const defaults = defaultRuleDrafts();
	if (!existsSync(path)) {
		return {
			exists: false,
			path,
			rules: [],
			defaultRules: defaults,
			rawJson: `${JSON.stringify({ rules: [] }, null, 2)}\n`,
			activeCount: 0,
			disabledCount: 0,
		};
	}

	try {
		const rawText = readFileSync(path, "utf8");
		const parsed = JSON.parse(rawText);
		const validated = validateRawConfig(parsed);
		return {
			exists: true,
			path,
			rules: toRuleDrafts(validated.rules),
			defaultRules: defaults,
			rawJson: `${JSON.stringify({ rules: validated.rules }, null, 2)}\n`,
			activeCount: validated.activeCount,
			disabledCount: validated.disabledCount,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		let rawText = "";
		try {
			rawText = readFileSync(path, "utf8");
		} catch {
			// Unreadable file (e.g. EACCES / EISDIR) — leave rawText empty and surface error.
		}
		return {
			exists: true,
			path,
			rules: [],
			defaultRules: defaults,
			rawJson: rawText,
			activeCount: 0,
			disabledCount: 0,
			error: msg,
		};
	}
}

/** Validate JSON string with `parseConfig` BEFORE atomically writing config.json. */
export function saveSafetyGuardsJson(rawJson: string, path = configPath()): SafetyGuardsSettingsSnapshot {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawJson);
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		throw new Error(`Invalid JSON: ${detail}`);
	}
	const validated = validateRawConfig(parsed);
	const formatted = `${JSON.stringify({ rules: validated.rules }, null, 2)}\n`;
	atomicWriteFile(path, formatted, 0o644);
	return {
		exists: true,
		path,
		rules: toRuleDrafts(validated.rules),
		defaultRules: defaultRuleDrafts(),
		rawJson: formatted,
		activeCount: validated.activeCount,
		disabledCount: validated.disabledCount,
	};
}

/** Validate structured UI rule drafts with `parseConfig` BEFORE atomically writing config.json. */
export function saveSafetyGuardsRules(
	drafts: readonly SafetyRuleDraft[],
	path = configPath(),
): SafetyGuardsSettingsSnapshot {
	const rawRules = draftsToRawRules(drafts);
	return saveSafetyGuardsJson(JSON.stringify({ rules: rawRules }), path);
}
