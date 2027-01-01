// Pure /models endpoint URL resolution, header building, response parsing, and model composition.
// No Pi Roam server imports so it can be unit-tested directly without mocks.

import type { CompatibleApi } from "@earendil-works/pi-roam/v1/providers";

export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MAX_TOKENS = 16_384;
export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;
export const ANTHROPIC_VERSION = "2023-06-01";

export type ModelCostData = {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
};

export type ThinkingLevelKey = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export type ThinkingLevelMapData = Partial<Record<ThinkingLevelKey, ThinkingLevelKey | null>>;

export type StoredModelDef = {
	readonly id: string;
	readonly name: string;
	readonly api: CompatibleApi;
	readonly baseUrl: string;
	readonly reasoning: boolean;
	readonly thinkingLevelMap?: ThinkingLevelMapData;
	readonly input: readonly ("text" | "image")[];
	readonly contextWindow: number;
	readonly maxTokens: number;
	readonly cost: ModelCostData;
};

export type ModelOverride = {
	readonly name?: string;
	readonly contextWindow?: number;
	readonly maxTokens?: number;
	readonly reasoning?: boolean;
	readonly images?: boolean;
	readonly hidden?: boolean;
};

export type CustomModelEntry = {
	readonly id: string;
	readonly name?: string;
	readonly api?: CompatibleApi;
	readonly contextWindow?: number;
	readonly maxTokens?: number;
	readonly reasoning?: boolean;
	readonly images?: boolean;
};

export type ConnectionConfig = {
	readonly baseUrl: string;
	readonly api: CompatibleApi;
	readonly modelsUrl?: string;
	readonly authHeader?: boolean;
};

export type HeaderEntry = {
	readonly name: string;
	readonly value: string;
};

/** Whether `raw` is a valid http:// or https:// URL. */
export function isHttpUrl(raw: string): boolean {
	try {
		const url = new URL(raw);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}

/** Strips trailing slashes without modifying path segments. */
function trimTrailingSlashes(url: string): string {
	return url.replace(/\/+$/, "");
}

/**
 * Resolves the URL used to discover models for a compatible endpoint.
 * - Custom `modelsUrl` wins verbatim when provided.
 * - Anthropic appends `/models` when baseUrl already ends with `/v1`, otherwise `/v1/models`.
 * - OpenAI / Responses / Mistral / Google append `/models`.
 */
export function resolveModelsUrl(connection: Pick<ConnectionConfig, "baseUrl" | "api" | "modelsUrl">): string {
	const custom = connection.modelsUrl?.trim();
	if (custom) return custom;
	const base = trimTrailingSlashes(connection.baseUrl.trim());
	if (connection.api === "anthropic-messages") {
		try {
			const parsed = new URL(base);
			const path = trimTrailingSlashes(parsed.pathname);
			parsed.pathname = path.endsWith("/v1") ? `${path}/models` : `${path}/v1/models`;
			return parsed.toString();
		} catch {
			return base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
		}
	}
	try {
		const parsed = new URL(base);
		const path = trimTrailingSlashes(parsed.pathname);
		parsed.pathname = `${path}/models`;
		return parsed.toString();
	} catch {
		return `${base}/models`;
	}
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
	const lower = name.toLowerCase();
	return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

/** Builds HTTP headers for fetching the `/models` endpoint without clobbering user headers. */
export function buildModelsHeaders(
	connection: Pick<ConnectionConfig, "api" | "authHeader">,
	apiKey: string,
	customHeaders: readonly HeaderEntry[],
): Record<string, string> {
	const headers: Record<string, string> = { Accept: "application/json" };
	for (const header of customHeaders) {
		const name = header.name.trim();
		if (name !== "") headers[name] = header.value;
	}
	const key = apiKey.trim();
	if (connection.api === "anthropic-messages") {
		if (!hasHeader(headers, "anthropic-version")) headers["anthropic-version"] = ANTHROPIC_VERSION;
		if (key !== "") {
			if (connection.authHeader) {
				if (!hasHeader(headers, "authorization")) headers.Authorization = `Bearer ${key}`;
			} else if (!hasHeader(headers, "x-api-key") && !hasHeader(headers, "authorization")) {
				headers["x-api-key"] = key;
			}
		}
		return headers;
	}
	if (connection.api === "google-generative-ai") {
		if (key !== "") {
			if (connection.authHeader) {
				if (!hasHeader(headers, "authorization")) headers.Authorization = `Bearer ${key}`;
			} else if (!hasHeader(headers, "x-goog-api-key") && !hasHeader(headers, "authorization")) {
				headers["x-goog-api-key"] = key;
			}
		}
		return headers;
	}
	if (key !== "" && !hasHeader(headers, "authorization")) {
		headers.Authorization = `Bearer ${key}`;
	}
	return headers;
}

/** Builds runtime auth headers for model inference requests. */
export function buildRequestHeaders(
	connection: Pick<ConnectionConfig, "api" | "authHeader">,
	apiKey: string,
	customHeaders: readonly HeaderEntry[],
): Record<string, string> | undefined {
	const headers: Record<string, string> = {};
	for (const header of customHeaders) {
		const name = header.name.trim();
		if (name !== "") headers[name] = header.value;
	}
	const key = apiKey.trim();
	if (connection.authHeader && key !== "" && !hasHeader(headers, "authorization")) {
		headers.Authorization = `Bearer ${key}`;
	}
	return Object.keys(headers).length === 0 ? undefined : headers;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function asPositiveInt(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

function asNonNegativeNumber(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		if (Number.isFinite(parsed) && parsed >= 0) return parsed;
	}
	return undefined;
}

function parseCost(raw: Record<string, unknown>): ModelCostData {
	const pricing = asRecord(raw.pricing) ?? asRecord(raw.cost);
	if (!pricing) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	// OpenRouter-style pricing is per token (e.g. "0.000003"); already-million values are uncommon and >= 0.01.
	const toPerMillion = (val: unknown, isPerTokenKey: boolean): number => {
		const n = asNonNegativeNumber(val);
		if (n === undefined) return 0;
		return isPerTokenKey ? Number((n * 1_000_000).toFixed(6)) : n;
	};
	if ("prompt" in pricing || "completion" in pricing) {
		return {
			input: toPerMillion(pricing.prompt, true),
			output: toPerMillion(pricing.completion, true),
			cacheRead: toPerMillion(pricing.input_cache_read ?? pricing.cache_read, true),
			cacheWrite: toPerMillion(pricing.input_cache_write ?? pricing.cache_write, true),
		};
	}
	return {
		input: toPerMillion(pricing.input, false),
		output: toPerMillion(pricing.output, false),
		cacheRead: toPerMillion(pricing.cacheRead ?? pricing.cache_read, false),
		cacheWrite: toPerMillion(pricing.cacheWrite ?? pricing.cache_write, false),
	};
}

const ALL_THINKING_LEVELS: readonly ThinkingLevelKey[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

function isThinkingLevelKey(value: string): value is ThinkingLevelKey {
	return (ALL_THINKING_LEVELS as readonly string[]).includes(value);
}

function parseInputModalities(raw: Record<string, unknown>): readonly ("text" | "image")[] {
	const arch = asRecord(raw.architecture);
	const caps = asRecord(raw.capabilities);
	const modalities = asRecord(raw.modalities);
	const rawList = raw.input_modalities ?? arch?.input_modalities ?? modalities?.input ?? raw.input;
	if (Array.isArray(rawList)) {
		const hasImage = rawList.some((item) => typeof item === "string" && item.toLowerCase() === "image");
		return hasImage ? ["text", "image"] : ["text"];
	}
	if (caps?.vision === true || caps?.image === true) return ["text", "image"];
	return ["text"];
}

function parseThinkingLevelMap(raw: Record<string, unknown>): ThinkingLevelMapData | undefined {
	const found = new Set<ThinkingLevelKey>();
	if (Array.isArray(raw.reasoning_levels)) {
		for (const item of raw.reasoning_levels) {
			if (typeof item !== "string") continue;
			const key = item.toLowerCase() === "none" ? "off" : item.toLowerCase();
			if (isThinkingLevelKey(key)) found.add(key);
		}
	} else if (Array.isArray(raw.supported_reasoning_levels)) {
		for (const item of raw.supported_reasoning_levels) {
			const rec = asRecord(item);
			const effort = typeof rec?.effort === "string" ? rec.effort.toLowerCase() : typeof item === "string" ? item.toLowerCase() : "";
			const key = effort === "none" ? "off" : effort;
			if (isThinkingLevelKey(key)) found.add(key);
		}
	}
	if (found.size === 0) return undefined;
	const map: ThinkingLevelMapData = {};
	for (const level of ALL_THINKING_LEVELS) {
		map[level] = found.has(level) ? level : null;
	}
	return map;
}

function parseReasoning(raw: Record<string, unknown>): boolean {
	if (typeof raw.reasoning === "boolean") return raw.reasoning;
	if (typeof raw.thinking === "boolean") return raw.thinking;
	const caps = asRecord(raw.capabilities);
	if (caps?.reasoning === true || caps?.thinking === true) return true;
	if (Array.isArray(raw.supported_parameters)) {
		if (raw.supported_parameters.some((p) => p === "reasoning" || p === "include_reasoning")) return true;
	}
	return false;
}

function parseSingleModel(
	rawValue: unknown,
	connection: Pick<ConnectionConfig, "baseUrl" | "api">,
): StoredModelDef | undefined {
	const raw = asRecord(rawValue);
	if (!raw) return undefined;

	let id: string | undefined;
	if (connection.api === "google-generative-ai") {
		const methods = raw.supportedGenerationMethods;
		if (Array.isArray(methods) && methods.length > 0 && !methods.includes("generateContent")) {
			return undefined;
		}
		const nameField = typeof raw.name === "string" ? raw.name.trim() : "";
		if (typeof raw.id === "string" && raw.id.trim() !== "") {
			id = raw.id.trim();
		} else if (nameField !== "") {
			id = nameField.replace(/^models\//, "");
		}
	} else if (typeof raw.id === "string" && raw.id.trim() !== "") {
		id = raw.id.trim();
	} else if (typeof raw.model === "string" && raw.model.trim() !== "") {
		id = raw.model.trim();
	}
	if (!id) return undefined;

	const rawName =
		(typeof raw.magpie_label === "string" && raw.magpie_label.trim()) ||
		(typeof raw.display_name === "string" && raw.display_name.trim()) ||
		(typeof raw.displayName === "string" && raw.displayName.trim()) ||
		(connection.api !== "google-generative-ai" && typeof raw.name === "string" && raw.name.trim()) ||
		id;

	const contextWindow =
		asPositiveInt(raw.context_window) ??
		asPositiveInt(raw.context_length) ??
		asPositiveInt(raw.max_context_length) ??
		asPositiveInt(raw.input_token_limit) ??
		asPositiveInt(raw.inputTokenLimit) ??
		DEFAULT_CONTEXT_WINDOW;

	const maxTokens =
		asPositiveInt(raw.max_output_tokens) ??
		asPositiveInt(raw.max_tokens) ??
		asPositiveInt(raw.output_token_limit) ??
		asPositiveInt(raw.outputTokenLimit) ??
		Math.min(DEFAULT_MAX_TOKENS, contextWindow);

	const reasoning = parseReasoning(raw);
	const thinkingLevelMap = reasoning ? parseThinkingLevelMap(raw) : undefined;

	return {
		id,
		name: rawName,
		api: connection.api,
		baseUrl: connection.baseUrl.trim(),
		reasoning,
		...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
		input: parseInputModalities(raw),
		contextWindow,
		maxTokens: Math.min(maxTokens, contextWindow),
		cost: parseCost(raw),
	};
}

/**
 * Parses a JSON payload returned by a `/models` endpoint into normalized `StoredModelDef` entries.
 * Supports `{ data: [...] }` (OpenAI/Anthropic/Mistral), `{ models: [...] }` (Google/Ollama-style),
 * and bare JSON arrays `[...]`.
 */
export function parseModelsResponse(
	payload: unknown,
	connection: Pick<ConnectionConfig, "baseUrl" | "api">,
): StoredModelDef[] {
	let list: unknown[] | undefined;
	if (Array.isArray(payload)) {
		list = payload;
	} else {
		const record = asRecord(payload);
		if (record) {
			if (Array.isArray(record.data)) list = record.data;
			else if (Array.isArray(record.models)) list = record.models;
		}
	}
	if (!list) {
		throw new Error("Unexpected /models response format: expected { data: [...] }, { models: [...] }, or an array");
	}
	const seen = new Set<string>();
	const models: StoredModelDef[] = [];
	for (const item of list) {
		const parsed = parseSingleModel(item, connection);
		if (!parsed || seen.has(parsed.id)) continue;
		seen.add(parsed.id);
		models.push(parsed);
	}
	const nameCounts = new Map<string, number>();
	for (const model of models) {
		nameCounts.set(model.name, (nameCounts.get(model.name) ?? 0) + 1);
	}
	const disambiguated = models.map((model) =>
		(nameCounts.get(model.name) ?? 0) > 1 ? { ...model, name: `${model.name} (${model.id})` } : model,
	);
	disambiguated.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
	return disambiguated;
}

/** Applies per-model overrides and custom models on top of the fetched catalog. */
export function composeEffectiveModels(
	catalog: readonly StoredModelDef[],
	overrides: Readonly<Record<string, ModelOverride>>,
	customModels: readonly CustomModelEntry[],
	connection: Pick<ConnectionConfig, "baseUrl" | "api">,
): {
	readonly effective: StoredModelDef[];
	readonly allById: ReadonlyMap<string, { readonly effective: StoredModelDef; readonly catalog: StoredModelDef | null; readonly custom: boolean; readonly hidden: boolean }>;
} {
	const baseUrl = connection.baseUrl.trim();
	const allById = new Map<
		string,
		{ readonly effective: StoredModelDef; readonly catalog: StoredModelDef | null; readonly custom: boolean; readonly hidden: boolean }
	>();
	const catalogIds = new Set<string>();

	for (const model of catalog) {
		catalogIds.add(model.id);
		const override = overrides[model.id];
		const effective: StoredModelDef = {
			...model,
			api: connection.api,
			baseUrl,
			name: override?.name?.trim() || model.name,
			contextWindow: override?.contextWindow ?? model.contextWindow,
			maxTokens: override?.maxTokens ?? model.maxTokens,
			reasoning: override?.reasoning ?? model.reasoning,
			input: override?.images === undefined ? model.input : override.images ? ["text", "image"] : ["text"],
		};
		allById.set(model.id, {
			effective,
			catalog: model,
			custom: false,
			hidden: override?.hidden === true,
		});
	}

	for (const entry of customModels) {
		const id = entry.id.trim();
		if (id === "") continue;
		const contextWindow = entry.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
		const maxTokens = Math.min(entry.maxTokens ?? DEFAULT_MAX_TOKENS, contextWindow);
		const model: StoredModelDef = {
			id,
			name: entry.name?.trim() || id,
			api: entry.api ?? connection.api,
			baseUrl,
			reasoning: entry.reasoning === true,
			input: entry.images === true ? ["text", "image"] : ["text"],
			contextWindow,
			maxTokens,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		};
		allById.set(id, {
			effective: model,
			catalog: catalogIds.has(id) ? (allById.get(id)?.catalog ?? null) : null,
			custom: true,
			hidden: overrides[id]?.hidden === true,
		});
	}

	const effective = [...allById.values()]
		.filter((row) => !row.hidden)
		.map((row) => row.effective)
		.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

	return { effective, allById };
}

/** Converts a `StoredModelDef` into pi-ai's JSON model definition shape for `ModelDefinitions`. */
export function toModelDefinitionJson(providerId: string, model: StoredModelDef): Record<string, unknown> {
	return {
		id: model.id,
		name: model.name,
		api: model.api,
		provider: providerId,
		baseUrl: model.baseUrl,
		reasoning: model.reasoning,
		...(model.thinkingLevelMap === undefined ? {} : { thinkingLevelMap: model.thinkingLevelMap }),
		input: [...model.input],
		cost: {
			input: model.cost.input,
			output: model.cost.output,
			cacheRead: model.cost.cacheRead,
			cacheWrite: model.cost.cacheWrite,
		},
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
	};
}

/** Removes occurrences of `secret` and Bearer tokens from error text before returning or logging it. */
export function redactSecret(text: string, secret: string): string {
	let out = text;
	if (secret !== "") {
		out = out.split(secret).join("[redacted]");
	}
	return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
}

/** Fetches and parses models from the configured `/models` endpoint. */
export async function fetchModelsFromEndpoint(
	connection: ConnectionConfig,
	apiKey: string,
	customHeaders: readonly HeaderEntry[],
	signal?: AbortSignal,
	fetchImpl: typeof fetch = fetch,
): Promise<StoredModelDef[]> {
	const url = resolveModelsUrl(connection);
	if (!isHttpUrl(url)) {
		throw new Error(`Invalid models URL: ${url}`);
	}
	const headers = buildModelsHeaders(connection, apiKey, customHeaders);
	const timeoutSignal = AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS);
	const combined = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
	const response = await fetchImpl(url, {
		method: "GET",
		headers,
		signal: combined,
	});
	if (!response.ok) {
		const body = await response.text().catch(() => "");
		const snippet = redactSecret(body.slice(0, 300).replace(/\s+/g, " ").trim(), apiKey);
		throw new Error(
			snippet
				? `GET ${url} failed with HTTP ${response.status}: ${snippet}`
				: `GET ${url} failed with HTTP ${response.status}`,
		);
	}
	const payload = await response.json();
	const models = parseModelsResponse(payload, connection);
	if (models.length === 0) {
		throw new Error(`GET ${url} returned no usable models`);
	}
	return models;
}
