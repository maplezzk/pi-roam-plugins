import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ReviewerItem, SaveSettingsInput, SaveSettingsResult, SettingsSnapshot } from "../contract.ts";
import { DEFAULT_CLOUDFLARE_MODEL } from "./cloudflare-client.ts";
import { DEFAULT_OPENAI_DECISIONS_MODEL } from "./openai-decisions-client.ts";
import {
	DEFAULT_MAX_FILE_CONTEXT_CHARS,
	DEFAULT_MAX_RULE_LINES,
	DEFAULT_REVIEW_TOOLS,
	DEFAULT_REVIEW_TRIGGER,
	DEFAULT_TIMEOUT_SECONDS,
	DEFAULT_TYPESAFE_MODEL,
	getLegacyFileEditReviewConfigPath,
	getPiSupervisorConfigPath,
	normalizeReviewer,
	parseCloudflareConfig,
	parseOpenAiDecisionsConfig,
	parseTypeSafeConfig,
	REVIEW_BACKENDS,
	type ReviewBackend,
	type ReviewTrigger,
} from "./review-utils.ts";

export interface StorePathOptions {
	configPath?: string;
	legacyConfigPath?: string;
}

const SECRET_KEY_NAMES = new Set([
	"apikey",
	"api_key",
	"api-key",
	"secret",
	"token",
	"password",
	"accesstoken",
	"access_token",
	"access-token",
	"refreshtoken",
	"refresh_token",
	"refresh-token",
	"clientsecret",
	"client_secret",
	"client-secret",
	"privatekey",
	"private_key",
	"private-key",
	"bearer",
	"authorization",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function trimNonEmpty(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isPositiveSafeInt(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isSecretKeyName(key: string): boolean {
	return SECRET_KEY_NAMES.has(key.toLowerCase());
}

/**
 * Returns only presence and (for keys >= 8 chars) the last 4 characters.
 * Short keys omit last4 so the whole secret is never leaked.
 */
export function computeSecretMeta(rawKey: unknown): { apiKeySet: boolean; apiKeyLast4: string } {
	const trimmed = trimNonEmpty(rawKey);
	if (!trimmed) return { apiKeySet: false, apiKeyLast4: "" };
	return {
		apiKeySet: true,
		apiKeyLast4: trimmed.length >= 8 ? trimmed.slice(-4) : "",
	};
}

function redactValue(value: unknown): unknown {
	if (Array.isArray(value)) return value.map((item) => redactValue(item));
	if (!isPlainObject(value)) return value;
	const out: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(value)) {
		if (isSecretKeyName(key)) continue;
		const redacted = redactValue(entry);
		if (isPlainObject(entry) && isPlainObject(redacted) && Object.keys(redacted).length === 0 && key === "typesafe") {
			continue;
		}
		out[key] = redacted;
	}
	return out;
}

/** Deeply removes `typesafe.apiKey` and any inline secret keys before sending config JSON to the browser. */
export function redactConfigForBrowser(raw: Record<string, unknown>): Record<string, unknown> {
	return redactValue(raw) as Record<string, unknown>;
}

/**
 * Strips all inline secret keys from browser-submitted JSON, then restores existing non-typesafe.apiKey
 * secrets from disk so unknown secret fields are never overwritten or dropped by raw JSON editing.
 */
function stripSecretsAndRestoreUnknown(
	candidate: Record<string, unknown>,
	existing: Record<string, unknown> | undefined,
	isRoot = true,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(candidate)) {
		if (isSecretKeyName(key)) continue;
		if (isPlainObject(entry)) {
			const prevChild = existing && isPlainObject(existing[key]) ? existing[key] : undefined;
			const isTypesafeChild = isRoot && key === "typesafe";
			const cleanedChild = stripSecretsAndRestoreUnknown(entry, isTypesafeChild ? undefined : prevChild, false);
			if (isTypesafeChild) {
				if (Object.keys(cleanedChild).length > 0) out[key] = cleanedChild;
			} else {
				out[key] = cleanedChild;
			}
			continue;
		}
		if (Array.isArray(entry)) {
			out[key] = entry.map((item) => (isPlainObject(item) ? stripSecretsAndRestoreUnknown(item, undefined, false) : item));
			continue;
		}
		out[key] = entry;
	}
	if (existing) {
		for (const [key, prevVal] of Object.entries(existing)) {
			if (isRoot && key === "typesafe") continue;
			if (isSecretKeyName(key)) {
				out[key] = deepClone(prevVal);
				continue;
			}
			if (isPlainObject(prevVal) && !isPlainObject(out[key]) && hasAnySecret(prevVal)) {
				out[key] = stripSecretsAndRestoreUnknown(isPlainObject(out[key]) ? out[key] : {}, prevVal, false);
			}
		}
	}
	return out;
}

function hasAnySecret(obj: Record<string, unknown>): boolean {
	for (const [key, value] of Object.entries(obj)) {
		if (isSecretKeyName(key)) return true;
		if (isPlainObject(value) && hasAnySecret(value)) return true;
	}
	return false;
}

function resolvePaths(options?: StorePathOptions): {
	targetPath: string;
	sourcePath: string;
	exists: boolean;
	isLegacy: boolean;
} {
	const targetPath = options?.configPath ?? getPiSupervisorConfigPath();
	const legacyPath = options?.legacyConfigPath ?? getLegacyFileEditReviewConfigPath();
	if (existsSync(targetPath)) {
		return { targetPath, sourcePath: targetPath, exists: true, isLegacy: false };
	}
	if (!options?.configPath && existsSync(legacyPath)) {
		return { targetPath, sourcePath: legacyPath, exists: true, isLegacy: true };
	}
	return { targetPath, sourcePath: targetPath, exists: false, isLegacy: false };
}

function readRawDiskConfig(sourcePath: string): {
	raw?: Record<string, unknown>;
	parseError: boolean;
	errorMessage?: string;
} {
	if (!existsSync(sourcePath)) return { parseError: false };
	let text: string;
	try {
		text = readFileSync(sourcePath, "utf8");
	} catch {
		return { parseError: true, errorMessage: "Unable to read existing config.json from disk." };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text) as unknown;
	} catch {
		// Do not echo SyntaxError.message because Node may include snippets near secrets.
		return { parseError: true, errorMessage: "Existing config.json is not valid JSON." };
	}
	if (!isPlainObject(parsed)) {
		return { parseError: true, errorMessage: "Existing config.json must be a JSON object." };
	}
	return { raw: parsed, parseError: false };
}

function reviewerItemFromRaw(entry: Record<string, unknown>, index: number): ReviewerItem {
	const backendRaw = typeof entry.backend === "string" ? entry.backend : "model";
	const backend: ReviewBackend = REVIEW_BACKENDS.includes(backendRaw as ReviewBackend)
		? (backendRaw as ReviewBackend)
		: "model";
	const trigger: ReviewTrigger = entry.trigger === "before" || entry.trigger === "after"
		? entry.trigger
		: DEFAULT_REVIEW_TRIGGER;
	const rulesFiles = Array.isArray(entry.rulesFiles)
		? entry.rulesFiles.filter((f): f is string => typeof f === "string" && Boolean(f.trim())).map((f) => f.trim())
		: typeof entry.rulesFile === "string" && entry.rulesFile.trim()
			? [entry.rulesFile.trim()]
			: [];
	const tools = Array.isArray(entry.tools)
		? entry.tools.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).map((t) => t.trim())
		: [...DEFAULT_REVIEW_TOOLS];
	const filePatterns = Array.isArray(entry.filePatterns)
		? entry.filePatterns.filter((p): p is string => typeof p === "string" && Boolean(p.trim())).map((p) => p.trim())
		: [];
	const model = trimNonEmpty(entry.model);
	const rawThinking = trimNonEmpty(entry.thinkingLevel);
	const validThinkingLevels = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
	const thinkingLevel =
		rawThinking && validThinkingLevels.has(rawThinking)
			? (rawThinking as "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")
			: undefined;
	const typesafeModel = trimNonEmpty(entry.typesafeModel);
	const cloudflareModel = trimNonEmpty(entry.cloudflareModel);
	const openaiDecisionsModel = trimNonEmpty(entry.openaiDecisionsModel);
	const condition = trimNonEmpty(entry.condition);
	return {
		sourceIndex: index,
		name: trimNonEmpty(entry.name) ?? `reviewer-${index + 1}`,
		enabled: entry.enabled !== false,
		trigger,
		backend,
		...(model !== undefined ? { model } : {}),
		...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
		...(typesafeModel !== undefined ? { typesafeModel } : {}),
		...(cloudflareModel !== undefined ? { cloudflareModel } : {}),
		...(openaiDecisionsModel !== undefined ? { openaiDecisionsModel } : {}),
		tools: tools.length > 0 ? tools : [...DEFAULT_REVIEW_TOOLS],
		filePatterns,
		rulesFiles,
		...(condition !== undefined ? { condition } : {}),
	};
}

function defaultSnapshot(targetPath: string, sourcePath: string, exists: boolean, isLegacy: boolean): SettingsSnapshot {
	return {
		exists,
		path: targetPath,
		sourcePath,
		isLegacy,
		parseError: false,
		enabled: false,
		timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
		maxFileContextChars: DEFAULT_MAX_FILE_CONTEXT_CHARS,
		maxRuleLines: DEFAULT_MAX_RULE_LINES,
		typesafe: { endpoint: "", apiKeySet: false, apiKeyLast4: "" },
		cloudflare: {},
		openaiDecisions: {},
		reviewers: [],
		rawJson: JSON.stringify(
			{
				enabled: false,
				timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
				maxFileContextChars: DEFAULT_MAX_FILE_CONTEXT_CHARS,
				maxRuleLines: DEFAULT_MAX_RULE_LINES,
				reviewers: [],
			},
			null,
			2,
		),
		warnings: [],
	};
}

export function readSupervisorSettings(options?: StorePathOptions): SettingsSnapshot {
	const paths = resolvePaths(options);
	if (!paths.exists) {
		return defaultSnapshot(paths.targetPath, paths.sourcePath, false, false);
	}
	const disk = readRawDiskConfig(paths.sourcePath);
	const warnings: string[] = [];
	if (paths.isLegacy) {
		warnings.push(`Loaded legacy config from ${paths.sourcePath}; saving will migrate it to ${paths.targetPath}.`);
	}
	if (disk.parseError || !disk.raw) {
		return {
			...defaultSnapshot(paths.targetPath, paths.sourcePath, true, paths.isLegacy),
			parseError: true,
			rawJson: "",
			warnings: [...warnings, disk.errorMessage ?? "Unable to parse config.json."],
		};
	}

	const raw = disk.raw;
	const rawTypesafe = isPlainObject(raw.typesafe) ? raw.typesafe : undefined;
	const secretMeta = computeSecretMeta(rawTypesafe?.apiKey);
	const typesafeEndpoint = trimNonEmpty(rawTypesafe?.endpoint) ?? "";
	const rawCloudflare = isPlainObject(raw.cloudflare) ? raw.cloudflare : undefined;
	const cloudflare = {
		...(trimNonEmpty(rawCloudflare?.baseUrl) ? { baseUrl: trimNonEmpty(rawCloudflare?.baseUrl)! } : {}),
		...(trimNonEmpty(rawCloudflare?.accountId) ? { accountId: trimNonEmpty(rawCloudflare?.accountId)! } : {}),
		...(trimNonEmpty(rawCloudflare?.accountIdEnv) ? { accountIdEnv: trimNonEmpty(rawCloudflare?.accountIdEnv)! } : {}),
		...(trimNonEmpty(rawCloudflare?.tokenEnv) ? { tokenEnv: trimNonEmpty(rawCloudflare?.tokenEnv)! } : {}),
	};
	const rawOpenAi = isPlainObject(raw.openaiDecisions) ? raw.openaiDecisions : undefined;
	const openaiDecisions = {
		...(trimNonEmpty(rawOpenAi?.baseUrl) ? { baseUrl: trimNonEmpty(rawOpenAi?.baseUrl)! } : {}),
		...(trimNonEmpty(rawOpenAi?.apiKeyEnv) ? { apiKeyEnv: trimNonEmpty(rawOpenAi?.apiKeyEnv)! } : {}),
	};
	const rawReviewers = Array.isArray(raw.reviewers) ? raw.reviewers : [];
	const reviewers: ReviewerItem[] = [];
	rawReviewers.forEach((entry, index) => {
		if (!isPlainObject(entry)) {
			warnings.push(`reviewers[${index}] is not an object.`);
			return;
		}
		const reviewerWarnings: string[] = [];
		const normalized = normalizeReviewer(entry, index, reviewerWarnings);
		warnings.push(...reviewerWarnings);
		if (!normalized) {
			warnings.push(`reviewers[${index}] failed validation and will be skipped by the runtime.`);
		}
		reviewers.push(reviewerItemFromRaw(entry, index));
	});

	if (rawReviewers.length === 0 && raw.enabled !== false) {
		warnings.push("No reviewers configured; tool supervision will not run.");
	} else if (raw.enabled !== false && !reviewers.some((r) => r.enabled)) {
		warnings.push("Global supervision is enabled, but all reviewers are disabled.");
	}

	const timeoutSeconds = isPositiveSafeInt(raw.timeoutSeconds)
		? raw.timeoutSeconds
		: typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs) && raw.timeoutMs > 0
			? Math.max(1, Math.ceil(raw.timeoutMs / 1000))
			: DEFAULT_TIMEOUT_SECONDS;
	const maxOutputChars = isPositiveSafeInt(raw.maxOutputChars) ? raw.maxOutputChars : undefined;
	const maxFileContextChars = isPositiveSafeInt(raw.maxFileContextChars)
		? raw.maxFileContextChars
		: DEFAULT_MAX_FILE_CONTEXT_CHARS;
	const maxRuleLines = isPositiveSafeInt(raw.maxRuleLines) ? raw.maxRuleLines : DEFAULT_MAX_RULE_LINES;
	const redacted = redactConfigForBrowser(raw);

	return {
		exists: true,
		path: paths.targetPath,
		sourcePath: paths.sourcePath,
		isLegacy: paths.isLegacy,
		parseError: false,
		enabled: raw.enabled !== false,
		timeoutSeconds,
		...(maxOutputChars !== undefined ? { maxOutputChars } : {}),
		maxFileContextChars,
		maxRuleLines,
		typesafe: {
			endpoint: typesafeEndpoint,
			apiKeySet: secretMeta.apiKeySet,
			apiKeyLast4: secretMeta.apiKeyLast4,
		},
		cloudflare,
		openaiDecisions,
		reviewers,
		rawJson: JSON.stringify(redacted, null, 2),
		warnings,
	};
}

function validateEndpoint(endpoint: string): string | undefined {
	let parsed: URL;
	try {
		parsed = new URL(endpoint);
	} catch {
		return "TypeSafe endpoint must be a valid http:// or https:// URL.";
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return "TypeSafe endpoint must use http:// or https://.";
	}
	if (parsed.username || parsed.password) {
		return "TypeSafe endpoint must not embed credentials in the URL.";
	}
	return undefined;
}

const ENV_VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function validateServiceBaseUrl(label: string, rawUrl: string): string | undefined {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return `${label} must be a valid URL.`;
	}
	const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(parsed.hostname);
	if (
		(parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) ||
		parsed.username ||
		parsed.password ||
		parsed.search ||
		parsed.hash
	) {
		return `${label} must use https:// (or http:// on localhost) without credentials, query, or hash.`;
	}
	return undefined;
}

function validateEnvName(label: string, rawName: string): string | undefined {
	if (!ENV_VAR_NAME.test(rawName)) {
		return `${label} must be a valid environment variable name (e.g. MY_API_KEY).`;
	}
	return undefined;
}

function validateMergedConfig(candidate: Record<string, unknown>): string | undefined {
	if (candidate.enabled !== undefined && typeof candidate.enabled !== "boolean") {
		return "enabled must be a boolean.";
	}
	for (const intField of ["timeoutSeconds", "maxOutputChars", "maxFileContextChars", "maxRuleLines"] as const) {
		if (candidate[intField] !== undefined && !isPositiveSafeInt(candidate[intField])) {
			return `${intField} must be a positive integer.`;
		}
	}
	if (candidate.typesafe !== undefined) {
		if (!isPlainObject(candidate.typesafe)) return "typesafe must be a JSON object.";
		const tsEndpoint = trimNonEmpty(candidate.typesafe.endpoint);
		if (candidate.typesafe.endpoint !== undefined && !tsEndpoint) {
			return "typesafe.endpoint must be a non-empty URL string.";
		}
		if (tsEndpoint) {
			const endpointErr = validateEndpoint(tsEndpoint);
			if (endpointErr) return endpointErr;
		}
		// Ensure parseTypeSafeConfig accepts the object when non-empty.
		if (Object.keys(candidate.typesafe).length > 0 && !parseTypeSafeConfig(candidate.typesafe)) {
			return "typesafe configuration is invalid.";
		}
	}
	if (candidate.cloudflare !== undefined) {
		if (!isPlainObject(candidate.cloudflare)) return "cloudflare must be a JSON object.";
		const cfBaseUrl = trimNonEmpty(candidate.cloudflare.baseUrl);
		if (cfBaseUrl) {
			const err = validateServiceBaseUrl("cloudflare.baseUrl", cfBaseUrl);
			if (err) return err;
		}
		for (const envField of ["accountIdEnv", "tokenEnv"] as const) {
			const val = trimNonEmpty(candidate.cloudflare[envField]);
			if (val) {
				const err = validateEnvName(`cloudflare.${envField}`, val);
				if (err) return err;
			}
		}
		if (Object.keys(candidate.cloudflare).length > 0 && !parseCloudflareConfig(candidate.cloudflare)) {
			return "cloudflare configuration is invalid.";
		}
	}
	if (candidate.openaiDecisions !== undefined) {
		if (!isPlainObject(candidate.openaiDecisions)) return "openaiDecisions must be a JSON object.";
		const oaiBaseUrl = trimNonEmpty(candidate.openaiDecisions.baseUrl);
		if (oaiBaseUrl) {
			const err = validateServiceBaseUrl("openaiDecisions.baseUrl", oaiBaseUrl);
			if (err) return err;
		}
		const apiKeyEnv = trimNonEmpty(candidate.openaiDecisions.apiKeyEnv);
		if (apiKeyEnv) {
			const err = validateEnvName("openaiDecisions.apiKeyEnv", apiKeyEnv);
			if (err) return err;
		}
		if (Object.keys(candidate.openaiDecisions).length > 0 && !parseOpenAiDecisionsConfig(candidate.openaiDecisions)) {
			return "openaiDecisions configuration is invalid.";
		}
	}
	if (candidate.reviewers !== undefined && !Array.isArray(candidate.reviewers)) {
		return "reviewers must be an array.";
	}
	const reviewers = Array.isArray(candidate.reviewers) ? candidate.reviewers : [];
	for (let i = 0; i < reviewers.length; i += 1) {
		const entry = reviewers[i];
		if (!isPlainObject(entry)) return `reviewers[${i}] must be a JSON object.`;
		const warnings: string[] = [];
		const normalized = normalizeReviewer(entry, i, warnings);
		if (!normalized) {
			const hasSingle = Boolean(trimNonEmpty(entry.rulesFile));
			const hasList = Array.isArray(entry.rulesFiles) && entry.rulesFiles.some((f) => Boolean(trimNonEmpty(f)));
			if (hasSingle && hasList) return `reviewers[${i}] cannot specify both rulesFile and rulesFiles.`;
			if (!hasSingle && !hasList) return `reviewers[${i}] requires at least one rules file (rulesFile or rulesFiles).`;
			if (warnings.length > 0) return warnings.join(" ");
			return `reviewers[${i}] is invalid: check backend, model (provider/model for model backend), tools, trigger, and rules files.`;
		}
	}
	return undefined;
}

function buildReviewerRecord(item: ReviewerItem, existing: Record<string, unknown> | undefined): Record<string, unknown> {
	const base: Record<string, unknown> = existing ? deepClone(existing) : {};
	base.name = item.name.trim();
	base.enabled = item.enabled;
	base.trigger = item.trigger;

	delete base.backend;
	delete base.model;
	delete base.thinkingLevel;
	delete base.typesafeModel;
	delete base.cloudflareModel;
	delete base.openaiDecisionsModel;

	if (item.backend === "typesafe") {
		base.backend = "typesafe";
		base.typesafeModel = trimNonEmpty(item.typesafeModel) ?? DEFAULT_TYPESAFE_MODEL;
	} else if (item.backend === "cloudflare") {
		base.backend = "cloudflare";
		base.cloudflareModel = trimNonEmpty(item.cloudflareModel) ?? DEFAULT_CLOUDFLARE_MODEL;
	} else if (item.backend === "openai-decisions") {
		base.backend = "openai-decisions";
		base.openaiDecisionsModel = trimNonEmpty(item.openaiDecisionsModel) ?? DEFAULT_OPENAI_DECISIONS_MODEL;
	} else {
		base.model = trimNonEmpty(item.model) ?? "";
		const lvl = trimNonEmpty(item.thinkingLevel);
		if (lvl) {
			base.thinkingLevel = lvl;
		}
	}

	const cleanedTools = [...new Set(item.tools.map((t) => t.trim()).filter(Boolean))];
	base.tools = cleanedTools.includes("*") ? ["*"] : cleanedTools;

	const cleanedPatterns = item.filePatterns.map((p) => p.trim()).filter(Boolean);
	if (cleanedPatterns.length > 0) {
		base.filePatterns = cleanedPatterns;
	} else if (Array.isArray(existing?.filePatterns)) {
		base.filePatterns = [];
	} else {
		delete base.filePatterns;
	}

	const cleanedRules = item.rulesFiles.map((f) => f.trim()).filter(Boolean);
	const hadSingleRuleFile = typeof existing?.rulesFile === "string" && !Array.isArray(existing?.rulesFiles);
	if (hadSingleRuleFile && cleanedRules.length === 1) {
		base.rulesFile = cleanedRules[0];
		delete base.rulesFiles;
	} else {
		delete base.rulesFile;
		base.rulesFiles = cleanedRules;
	}

	const cleanedCondition = trimNonEmpty(item.condition);
	if (cleanedCondition) {
		base.condition = cleanedCondition;
	} else {
		delete base.condition;
	}

	return base;
}

function applyTypeSafeKeyPolicy(
	target: Record<string, unknown>,
	existingApiKey: string | undefined,
	newApiKey: string | undefined,
	clearApiKey: boolean,
): void {
	const existingTs = isPlainObject(target.typesafe) ? { ...target.typesafe } : {};
	delete existingTs.apiKey;
	if (newApiKey) {
		existingTs.apiKey = newApiKey;
	} else if (!clearApiKey && existingApiKey) {
		existingTs.apiKey = existingApiKey;
	}
	if (Object.keys(existingTs).length > 0) {
		target.typesafe = existingTs;
	} else {
		delete target.typesafe;
	}
}

function atomicWriteSecretJson(targetPath: string, payload: Record<string, unknown>): void {
	const dir = dirname(targetPath);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const tmpPath = join(dir, `.config.json.tmp-${process.pid}-${Date.now()}-${randomBytes(4).toString("hex")}`);
	const content = `${JSON.stringify(payload, null, 2)}\n`;
	let created = false;
	try {
		writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
		created = true;
		chmodSync(tmpPath, 0o600);
		renameSync(tmpPath, targetPath);
		created = false;
	} finally {
		if (created) {
			try {
				unlinkSync(tmpPath);
			} catch {
				// Best-effort cleanup of temp file.
			}
		}
	}
}

export function saveSupervisorSettings(input: SaveSettingsInput, options?: StorePathOptions): SaveSettingsResult {
	const newApiKey = trimNonEmpty(input.newApiKey);
	const clearApiKey = input.clearApiKey === true;
	if (clearApiKey && newApiKey) {
		return { ok: false, error: "Cannot replace and clear TypeSafe API key at the same time." };
	}

	const paths = resolvePaths(options);
	const disk = paths.exists ? readRawDiskConfig(paths.sourcePath) : { parseError: false as const };
	const existingRaw = disk.raw;
	const existingApiKey =
		existingRaw && isPlainObject(existingRaw.typesafe) ? trimNonEmpty(existingRaw.typesafe.apiKey) : undefined;

	if (disk.parseError) {
		return {
			ok: false,
			error: "Existing config.json cannot be parsed. Fix it on disk before saving so existing secrets and unknown fields are not lost.",
		};
	}

	let merged: Record<string, unknown>;
	if (input.mode === "json") {
		if (typeof input.rawJson !== "string") {
			return { ok: false, error: "rawJson is required when saving in JSON mode." };
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(input.rawJson) as unknown;
		} catch {
			return { ok: false, error: "Invalid JSON syntax. Fix errors before saving." };
		}
		if (!isPlainObject(parsed)) {
			return { ok: false, error: "Configuration JSON must be an object." };
		}
		// Never trust or accept typesafe.apiKey (or any inline secret) from browser raw JSON.
		merged = stripSecretsAndRestoreUnknown(parsed, existingRaw);
		applyTypeSafeKeyPolicy(merged, existingApiKey, newApiKey, clearApiKey);
	} else {
		if (input.enabled === undefined || input.timeoutSeconds === undefined || input.maxRuleLines === undefined) {
			return { ok: false, error: "Missing required global settings fields." };
		}
		merged = existingRaw ? deepClone(existingRaw) : {};
		merged.enabled = input.enabled;
		merged.timeoutSeconds = input.timeoutSeconds;
		merged.maxRuleLines = input.maxRuleLines;
		if (input.maxOutputChars !== undefined) {
			merged.maxOutputChars = input.maxOutputChars;
		}
		if (input.maxFileContextChars !== undefined) {
			merged.maxFileContextChars = input.maxFileContextChars;
		}

		const nextTs = isPlainObject(merged.typesafe) ? { ...merged.typesafe } : {};
		delete nextTs.apiKey;
		const endpoint = trimNonEmpty(input.typesafeEndpoint);
		if (endpoint) {
			nextTs.endpoint = endpoint;
		} else {
			delete nextTs.endpoint;
		}
		merged.typesafe = nextTs;
		applyTypeSafeKeyPolicy(merged, existingApiKey, newApiKey, clearApiKey);

		if (input.cloudflare !== undefined) {
			const nextCf = isPlainObject(merged.cloudflare) ? { ...merged.cloudflare } : {};
			for (const field of ["baseUrl", "accountId", "accountIdEnv", "tokenEnv"] as const) {
				const value = trimNonEmpty(input.cloudflare[field]);
				if (value) {
					nextCf[field] = value;
				} else {
					delete nextCf[field];
				}
			}
			if (Object.keys(nextCf).length > 0) {
				merged.cloudflare = nextCf;
			} else {
				delete merged.cloudflare;
			}
		}

		if (input.openaiDecisions !== undefined) {
			const nextOai = isPlainObject(merged.openaiDecisions) ? { ...merged.openaiDecisions } : {};
			for (const field of ["baseUrl", "apiKeyEnv"] as const) {
				const value = trimNonEmpty(input.openaiDecisions[field]);
				if (value) {
					nextOai[field] = value;
				} else {
					delete nextOai[field];
				}
			}
			if (Object.keys(nextOai).length > 0) {
				merged.openaiDecisions = nextOai;
			} else {
				delete merged.openaiDecisions;
			}
		}

		const existingReviewers = existingRaw && Array.isArray(existingRaw.reviewers) ? existingRaw.reviewers : [];
		const incomingReviewers = input.reviewers ?? [];
		merged.reviewers = incomingReviewers.map((item) => {
			const idx = item.sourceIndex;
			const prev =
				idx !== undefined && Number.isInteger(idx) && idx >= 0 && idx < existingReviewers.length && isPlainObject(existingReviewers[idx])
					? existingReviewers[idx]
					: undefined;
			return buildReviewerRecord(item, prev);
		});
	}

	const validationError = validateMergedConfig(merged);
	if (validationError) {
		return { ok: false, error: validationError };
	}

	try {
		atomicWriteSecretJson(paths.targetPath, merged);
	} catch (err) {
		return {
			ok: false,
			error: `Failed to save config.json: ${err instanceof Error ? err.message : "unknown write error"}`,
		};
	}

	return {
		ok: true,
		snapshot: readSupervisorSettings(options),
	};
}
