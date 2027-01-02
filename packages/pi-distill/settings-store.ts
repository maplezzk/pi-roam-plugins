import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	defaultDistillConfigFile,
	type DistillToolConfig,
	getDistillConfigPath,
	loadDistillConfig,
} from "./src/summary-utils.ts";

export type DistillThinkingLevel = "" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const VALID_THINKING_LEVELS = new Set<string>(["", "off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export interface DistillSettingsConfig {
	enabled: boolean;
	model: string;
	thinkingLevel?: DistillThinkingLevel;
	minChars: number;
	maxChars: number;
	maxOutputChars: number;
	timeoutSeconds: number;
	timeoutRetryCount: number;
	errorRetryCount: number;
	missedCompressionRatio: number;
	summarizeErrors: boolean;
	render: {
		enabled: boolean;
		showPrompt: boolean;
		showResult: boolean;
	};
	tools: DistillToolConfig;
}

export interface DistillSettingsData {
	configPath: string;
	exists: boolean;
	warnings: string[];
	parseError?: string;
	config: DistillSettingsConfig;
	rawJson: string;
	unknownKeys: string[];
}

export type SaveDistillSettingsPayload =
	| { mode: "structured"; config: DistillSettingsConfig }
	| { mode: "json"; rawJson: string };

export class DistillConfigValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DistillConfigValidationError";
	}
}

const KNOWN_TOP_LEVEL_KEYS = new Set([
	"enabled",
	"model",
	"thinkingLevel",
	"minChars",
	"maxChars",
	"maxOutputChars",
	"timeoutSeconds",
	"timeoutRetryCount",
	"errorRetryCount",
	"missedCompressionRatio",
	"summarizeErrors",
	"render",
	"tools",
]);

const FORBIDDEN_TOOL_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const POSITIVE_DECIMAL_RE = /^\d+(?:\.\d+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isPositiveSafeInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveDecimal(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 && POSITIVE_DECIMAL_RE.test(String(value));
}

function isValidModelRef(value: string): boolean {
	if (value === "") return true;
	if (/\s/.test(value)) return false;
	const slash = value.indexOf("/");
	return slash > 0 && slash < value.length - 1;
}

function validateToolsRecord(value: unknown, errors: string[]): void {
	if (!isRecord(value)) {
		errors.push("tools must be a JSON object mapping tool names to { enabled: boolean }.");
		return;
	}
	for (const [toolName, entry] of Object.entries(value)) {
		if (!toolName || toolName !== toolName.trim() || FORBIDDEN_TOOL_KEYS.has(toolName)) {
			errors.push(`Invalid tool name "${toolName}".`);
			continue;
		}
		if (!isRecord(entry) || typeof entry.enabled !== "boolean") {
			errors.push(`tools.${toolName} must be an object with boolean "enabled".`);
		}
	}
}

export function validateStructuredConfig(config: DistillSettingsConfig): string[] {
	const errors: string[] = [];
	if (typeof config.enabled !== "boolean") errors.push("enabled must be a boolean.");
	if (typeof config.model !== "string" || !isValidModelRef(config.model.trim())) {
		errors.push("model must be empty or use provider/model format without spaces.");
	}
	if (config.thinkingLevel !== undefined && (typeof config.thinkingLevel !== "string" || !VALID_THINKING_LEVELS.has(config.thinkingLevel))) {
		errors.push("thinkingLevel must be one of off, minimal, low, medium, high, xhigh, max, or empty.");
	}
	for (const key of ["minChars", "maxChars", "maxOutputChars", "timeoutSeconds"] as const) {
		if (!isPositiveSafeInteger(config[key])) {
			errors.push(`${key} must be a positive integer.`);
		}
	}
	for (const key of ["timeoutRetryCount", "errorRetryCount"] as const) {
		if (!isNonNegativeSafeInteger(config[key])) {
			errors.push(`${key} must be a non-negative integer.`);
		}
	}
	if (!isPositiveDecimal(config.missedCompressionRatio)) {
		errors.push("missedCompressionRatio must be a positive decimal number.");
	}
	if (typeof config.summarizeErrors !== "boolean") {
		errors.push("summarizeErrors must be a boolean.");
	}
	if (!isRecord(config.render)) {
		errors.push("render must be an object.");
	} else {
		for (const key of ["enabled", "showPrompt", "showResult"] as const) {
			if (typeof config.render[key] !== "boolean") {
				errors.push(`render.${key} must be a boolean.`);
			}
		}
	}
	validateToolsRecord(config.tools, errors);
	return errors;
}

export function validateConfigDocument(doc: unknown): string[] {
	if (!isRecord(doc)) {
		return ["Config must be a JSON object."];
	}
	const errors: string[] = [];
	if ("enabled" in doc && typeof doc.enabled !== "boolean") {
		errors.push("enabled must be a boolean.");
	}
	if ("model" in doc) {
		const value = doc.model;
		if (value !== undefined && value !== null && value !== "") {
			if (typeof value !== "string" || !isValidModelRef(value.trim())) {
				errors.push("model must be empty or use provider/model format without spaces.");
			}
		}
	}
	if ("thinkingLevel" in doc) {
		const value = doc.thinkingLevel;
		if (value !== undefined && value !== null && value !== "") {
			if (typeof value !== "string" || !VALID_THINKING_LEVELS.has(value)) {
				errors.push("thinkingLevel must be one of off, minimal, low, medium, high, xhigh, max, or empty.");
			}
		}
	}
	for (const key of ["minChars", "maxChars", "maxOutputChars", "timeoutSeconds"] as const) {
		if (key in doc && !isPositiveSafeInteger(doc[key])) {
			errors.push(`${key} must be a positive integer.`);
		}
	}
	for (const key of ["timeoutRetryCount", "errorRetryCount"] as const) {
		if (key in doc && !isNonNegativeSafeInteger(doc[key])) {
			errors.push(`${key} must be a non-negative integer.`);
		}
	}
	if ("missedCompressionRatio" in doc && !isPositiveDecimal(doc.missedCompressionRatio)) {
		errors.push("missedCompressionRatio must be a positive decimal number.");
	}
	if ("summarizeErrors" in doc && typeof doc.summarizeErrors !== "boolean") {
		errors.push("summarizeErrors must be a boolean.");
	}
	if ("render" in doc) {
		if (!isRecord(doc.render)) {
			errors.push("render must be an object.");
		} else {
			for (const key of ["enabled", "showPrompt", "showResult"] as const) {
				if (key in doc.render && typeof doc.render[key] !== "boolean") {
					errors.push(`render.${key} must be a boolean.`);
				}
			}
		}
	}
	if ("tools" in doc) {
		validateToolsRecord(doc.tools, errors);
	}
	return errors;
}

function defaultsAsSettingsConfig(): DistillSettingsConfig {
	const d = defaultDistillConfigFile();
	return {
		enabled: d.enabled ?? true,
		model: d.model ?? "",
		thinkingLevel: "",
		minChars: d.minChars ?? 200,
		maxChars: d.maxChars ?? 100_000,
		maxOutputChars: d.maxOutputChars ?? 10_000,
		timeoutSeconds: d.timeoutSeconds ?? 10,
		timeoutRetryCount: d.timeoutRetryCount ?? 1,
		errorRetryCount: d.errorRetryCount ?? 1,
		missedCompressionRatio: d.missedCompressionRatio ?? 10,
		summarizeErrors: d.summarizeErrors ?? true,
		render: {
			enabled: d.render?.enabled ?? true,
			showPrompt: d.render?.showPrompt ?? true,
			showResult: d.render?.showResult ?? true,
		},
		tools: {},
	};
}

function extractValidTools(raw: unknown): DistillToolConfig {
	const out: DistillToolConfig = {};
	if (!isRecord(raw)) return out;
	const entries = Object.entries(raw).sort(([a], [b]) => a.localeCompare(b));
	for (const [toolName, entry] of entries) {
		if (!toolName || toolName !== toolName.trim() || FORBIDDEN_TOOL_KEYS.has(toolName)) continue;
		if (isRecord(entry) && typeof entry.enabled === "boolean") {
			out[toolName] = { enabled: entry.enabled };
		}
	}
	return out;
}

export function loadDistillSettings(
	env: NodeJS.ProcessEnv = process.env,
	configPath: string = getDistillConfigPath(env),
): DistillSettingsData {
	const exists = existsSync(configPath);
	const defaults = defaultsAsSettingsConfig();
	let rawJson = JSON.stringify(defaultDistillConfigFile(), null, 2);
	let rawDoc: Record<string, unknown> | undefined;
	let parseError: string | undefined;

	if (exists) {
		try {
			rawJson = readFileSync(configPath, "utf8");
			const parsed = JSON.parse(rawJson) as unknown;
			if (!isRecord(parsed)) {
				parseError = "Config file root must be a JSON object.";
			} else {
				rawDoc = parsed;
			}
		} catch (err) {
			parseError = `Failed to read/parse config JSON: ${err instanceof Error ? err.message : String(err)}`;
		}
	}

	const loaded = loadDistillConfig(env, configPath);
	const warnings = [...loaded.warnings];
	if (parseError && !warnings.some((w) => w.includes(parseError as string))) {
		warnings.unshift(parseError);
	}

	const loadedModel =
		loaded.config?.modelProvider && loaded.config?.modelId
			? `${loaded.config.modelProvider}/${loaded.config.modelId}`
			: undefined;

	const rawModel =
		typeof rawDoc?.model === "string"
			? rawDoc.model
			: rawDoc?.model === null
				? ""
				: undefined;

	const rawThinking =
		typeof rawDoc?.thinkingLevel === "string" && VALID_THINKING_LEVELS.has(rawDoc.thinkingLevel)
			? (rawDoc.thinkingLevel as DistillThinkingLevel)
			: "";

	const config: DistillSettingsConfig = {
		enabled: loaded.enabled,
		model: loadedModel ?? rawModel ?? defaults.model,
		thinkingLevel: rawThinking,
		minChars:
			loaded.config?.minChars ?? (isPositiveSafeInteger(rawDoc?.minChars) ? rawDoc.minChars : defaults.minChars),
		maxChars:
			loaded.config?.maxChars ?? (isPositiveSafeInteger(rawDoc?.maxChars) ? rawDoc.maxChars : defaults.maxChars),
		maxOutputChars:
			loaded.config?.maxOutputChars ??
			(isPositiveSafeInteger(rawDoc?.maxOutputChars) ? rawDoc.maxOutputChars : defaults.maxOutputChars),
		timeoutSeconds:
			loaded.config?.timeoutSeconds ??
			(isPositiveSafeInteger(rawDoc?.timeoutSeconds) ? rawDoc.timeoutSeconds : defaults.timeoutSeconds),
		timeoutRetryCount:
			loaded.config?.timeoutRetryCount ??
			(isNonNegativeSafeInteger(rawDoc?.timeoutRetryCount)
				? rawDoc.timeoutRetryCount
				: defaults.timeoutRetryCount),
		errorRetryCount:
			loaded.config?.errorRetryCount ??
			(isNonNegativeSafeInteger(rawDoc?.errorRetryCount) ? rawDoc.errorRetryCount : defaults.errorRetryCount),
		missedCompressionRatio:
			loaded.config?.missedCompressionRatio ??
			(isPositiveDecimal(rawDoc?.missedCompressionRatio)
				? rawDoc.missedCompressionRatio
				: defaults.missedCompressionRatio),
		summarizeErrors:
			loaded.config?.summarizeErrors ??
			(typeof rawDoc?.summarizeErrors === "boolean" ? rawDoc.summarizeErrors : defaults.summarizeErrors),
		render: {
			enabled: loaded.render.enabled,
			showPrompt: loaded.render.showPrompt,
			showResult: loaded.render.showResult,
		},
		tools: extractValidTools(loaded.config?.tools ?? rawDoc?.tools),
	};

	const unknownKeys = rawDoc ? Object.keys(rawDoc).filter((k) => !KNOWN_TOP_LEVEL_KEYS.has(k)).sort() : [];

	return {
		configPath,
		exists,
		warnings,
		...(parseError ? { parseError } : {}),
		config,
		rawJson,
		unknownKeys,
	};
}

export function mergeStructuredConfig(
	existing: Record<string, unknown> | undefined,
	next: DistillSettingsConfig,
): Record<string, unknown> {
	const base: Record<string, unknown> = existing ? { ...existing } : {};
	const existingRender = isRecord(existing?.render) ? existing.render : {};
	const existingTools = isRecord(existing?.tools) ? existing.tools : {};

	const mergedTools: Record<string, unknown> = {};
	const toolNames = Object.keys(next.tools).sort((a, b) => a.localeCompare(b));
	for (const name of toolNames) {
		const prevEntry = isRecord(existingTools[name]) ? existingTools[name] : {};
		mergedTools[name] = {
			...prevEntry,
			enabled: next.tools[name].enabled,
		};
	}

	const merged: Record<string, unknown> = {
		...base,
		enabled: next.enabled,
		model: next.model.trim(),
		minChars: next.minChars,
		maxChars: next.maxChars,
		maxOutputChars: next.maxOutputChars,
		timeoutSeconds: next.timeoutSeconds,
		timeoutRetryCount: next.timeoutRetryCount,
		errorRetryCount: next.errorRetryCount,
		missedCompressionRatio: next.missedCompressionRatio,
		summarizeErrors: next.summarizeErrors,
		render: {
			...existingRender,
			enabled: next.render.enabled,
			showPrompt: next.render.showPrompt,
			showResult: next.render.showResult,
		},
		tools: mergedTools,
	};
	if (next.thinkingLevel && next.thinkingLevel !== "") {
		merged.thinkingLevel = next.thinkingLevel;
	} else {
		delete merged.thinkingLevel;
	}
	return merged;
}

export function saveDistillSettings(
	payload: SaveDistillSettingsPayload,
	env: NodeJS.ProcessEnv = process.env,
	configPath: string = getDistillConfigPath(env),
): DistillSettingsData {
	let nextDocument: Record<string, unknown>;

	if (payload.mode === "structured") {
		const errors = validateStructuredConfig(payload.config);
		if (errors.length > 0) {
			throw new DistillConfigValidationError(errors.join(" "));
		}
		let existing: Record<string, unknown> | undefined;
		if (existsSync(configPath)) {
			let parsed: unknown;
			try {
				parsed = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
			} catch (err) {
				throw new DistillConfigValidationError(
					`Existing config.json is not valid JSON (${err instanceof Error ? err.message : String(err)}). Fix it in Advanced JSON mode before saving.`,
				);
			}
			if (!isRecord(parsed)) {
				throw new DistillConfigValidationError(
					"Existing config.json root must be a JSON object. Fix it in Advanced JSON mode before saving.",
				);
			}
			existing = parsed;
		}
		nextDocument = mergeStructuredConfig(existing, payload.config);
	} else {
		let parsed: unknown;
		try {
			parsed = JSON.parse(payload.rawJson) as unknown;
		} catch (err) {
			throw new DistillConfigValidationError(
				`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		const errors = validateConfigDocument(parsed);
		if (errors.length > 0) {
			throw new DistillConfigValidationError(errors.join(" "));
		}
		nextDocument = parsed as Record<string, unknown>;
	}

	const dir = dirname(configPath);
	mkdirSync(dir, { recursive: true });
	const tmpPath = `${configPath}.${process.pid}.${Date.now()}.${randomBytes(4).toString("hex")}.tmp`;
	const serialized = `${JSON.stringify(nextDocument, null, 2)}\n`;

	try {
		writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o644 });
		// Verify with the plugin's own parser before atomically replacing config.json.
		const verified = loadDistillConfig({}, tmpPath);
		if (!verified.config || verified.warnings.length > 0) {
			throw new DistillConfigValidationError(
				verified.warnings.join(" ") || "Config failed validation by loadDistillConfig().",
			);
		}
		renameSync(tmpPath, configPath);
	} catch (err) {
		try {
			if (existsSync(tmpPath)) unlinkSync(tmpPath);
		} catch {
			// best-effort temp cleanup
		}
		throw err;
	}

	return loadDistillSettings(env, configPath);
}
