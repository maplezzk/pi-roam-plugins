import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildModelsHeaders,
	buildRequestHeaders,
	composeEffectiveModels,
	parseModelsResponse,
	redactSecret,
	resolveModelsUrl,
	toModelDefinitionJson,
} from "../catalog-fetch.ts";

describe("resolveModelsUrl", () => {
	it("appends /models for openai-completions", () => {
		assert.equal(
			resolveModelsUrl({ baseUrl: "http://localhost:11434/v1/", api: "openai-completions" }),
			"http://localhost:11434/v1/models",
		);
		assert.equal(
			resolveModelsUrl({ baseUrl: "https://example.com/api", api: "openai-completions" }),
			"https://example.com/api/models",
		);
	});

	it("avoids duplicating /v1 for anthropic-messages", () => {
		assert.equal(
			resolveModelsUrl({ baseUrl: "https://api.anthropic.com", api: "anthropic-messages" }),
			"https://api.anthropic.com/v1/models",
		);
		assert.equal(
			resolveModelsUrl({ baseUrl: "https://proxy.internal/v1/", api: "anthropic-messages" }),
			"https://proxy.internal/v1/models",
		);
	});

	it("prefers custom modelsUrl verbatim", () => {
		assert.equal(
			resolveModelsUrl({
				baseUrl: "https://proxy.internal/v1",
				api: "openai-completions",
				modelsUrl: "https://proxy.internal/custom/list",
			}),
			"https://proxy.internal/custom/list",
		);
	});
});

describe("buildModelsHeaders / buildRequestHeaders", () => {
	it("uses Bearer by default for OpenAI-style APIs and keeps custom headers", () => {
		const headers = buildModelsHeaders({ api: "openai-completions" }, "sk-123", [
			{ name: "X-Custom", value: "abc" },
		]);
		assert.equal(headers.Authorization, "Bearer sk-123");
		assert.equal(headers["X-Custom"], "abc");
	});

	it("uses x-api-key and anthropic-version for Anthropic unless authHeader is true", () => {
		const native = buildModelsHeaders({ api: "anthropic-messages", authHeader: false }, "sk-ant", []);
		assert.equal(native["x-api-key"], "sk-ant");
		assert.equal(native["anthropic-version"], "2023-06-01");
		assert.equal(native.Authorization, undefined);

		const bearer = buildModelsHeaders({ api: "anthropic-messages", authHeader: true }, "sk-ant", []);
		assert.equal(bearer.Authorization, "Bearer sk-ant");
		assert.equal(bearer["x-api-key"], undefined);
	});

	it("uses x-goog-api-key for Google unless authHeader is true", () => {
		const native = buildModelsHeaders({ api: "google-generative-ai", authHeader: false }, "gk-1", []);
		assert.equal(native["x-goog-api-key"], "gk-1");
		const req = buildRequestHeaders({ api: "google-generative-ai", authHeader: true }, "gk-1", []);
		assert.equal(req?.Authorization, "Bearer gk-1");
	});

	it("does not clobber explicit Authorization header", () => {
		const headers = buildModelsHeaders({ api: "openai-completions" }, "sk-123", [
			{ name: "authorization", value: "Token custom" },
		]);
		assert.equal(headers.authorization, "Token custom");
		assert.equal(headers.Authorization, undefined);
	});
});

describe("parseModelsResponse", () => {
	it("parses OpenAI { data: [...] } with optional metadata and deduplicates", () => {
		const models = parseModelsResponse(
			{
				data: [
					{
						id: "gpt-4.1",
						display_name: "GPT 4.1",
						context_window: 200_000,
						max_output_tokens: 32_768,
						capabilities: { vision: true, reasoning: false },
						pricing: { prompt: "0.000002", completion: "0.000008" },
					},
					{ id: "gpt-4.1", name: "Duplicate" },
					{ id: "o3-mini", supported_parameters: ["reasoning"] },
				],
			},
			{ baseUrl: "https://gw.test/v1", api: "openai-completions" },
		);
		assert.equal(models.length, 2);
		const gpt = models.find((m) => m.id === "gpt-4.1")!;
		assert.equal(gpt.name, "GPT 4.1");
		assert.equal(gpt.contextWindow, 200_000);
		assert.equal(gpt.maxTokens, 32_768);
		assert.deepEqual(gpt.input, ["text", "image"]);
		assert.equal(gpt.cost.input, 2);
		assert.equal(gpt.cost.output, 8);
		assert.equal(models.find((m) => m.id === "o3-mini")!.reasoning, true);
	});

	it("parses Google { models: [...] } and skips non-generateContent entries", () => {
		const models = parseModelsResponse(
			{
				models: [
					{
						name: "models/gemini-2.5-pro",
						displayName: "Gemini 2.5 Pro",
						inputTokenLimit: 1_000_000,
						outputTokenLimit: 65_536,
						supportedGenerationMethods: ["generateContent"],
					},
					{
						name: "models/text-embedding-004",
						supportedGenerationMethods: ["embedContent"],
					},
				],
			},
			{ baseUrl: "https://generativelanguage.googleapis.com/v1beta", api: "google-generative-ai" },
		);
		assert.equal(models.length, 1);
		assert.equal(models[0]!.id, "gemini-2.5-pro");
		assert.equal(models[0]!.name, "Gemini 2.5 Pro");
		assert.equal(models[0]!.contextWindow, 1_000_000);
		assert.equal(models[0]!.maxTokens, 65_536);
	});

	it("parses magpie modalities.input and reasoning_levels", () => {
		const models = parseModelsResponse(
			{
				data: [
					{
						id: "auto/deepseek-flash",
						display_name: "DeepSeek V4.1 Flash",
						context_window: 512_000,
						max_output_tokens: 393_216,
						modalities: { input: ["text", "image"] },
						reasoning: true,
						reasoning_levels: ["low", "high", "max"],
						pricing: {
							prompt: "0.00000015",
							completion: "0.0000006",
							input_cache_read: "0.000000003",
						},
					},
					{
						id: "ai-studio/gemini-helium",
						display_name: "Gemini Helium",
						modalities: { input: ["text", "image", "video"], output: ["text"] },
						reasoning: true,
						supported_reasoning_levels: [{ effort: "minimal" }, { effort: "low" }, { effort: "high" }, { effort: "xhigh" }],
					},
				],
			},
			{ baseUrl: "http://127.0.0.1:3425/v1", api: "openai-completions" },
		);
		const ds = models.find((m) => m.id === "auto/deepseek-flash")!;
		assert.deepEqual(ds.input, ["text", "image"]);
		assert.deepEqual(ds.thinkingLevelMap, {
			off: null,
			minimal: null,
			low: "low",
			medium: null,
			high: "high",
			xhigh: null,
			max: "max",
		});
		const gm = models.find((m) => m.id === "ai-studio/gemini-helium")!;
		assert.deepEqual(gm.input, ["text", "image"]);
		assert.equal(gm.thinkingLevelMap?.xhigh, "xhigh");
		assert.equal(gm.thinkingLevelMap?.medium, null);
	});

	it("uses magpie_label and disambiguates duplicate names", () => {
		const models = parseModelsResponse(
			{
				data: [
					{
						id: "auto/deepseek-flash",
						display_name: "DeepSeek V4.1 Flash",
						magpie_label: "DeepSeek V4.1 Flash · routing group",
					},
					{
						id: "cider/deepseek-flash",
						display_name: "DeepSeek V4.1 Flash",
						magpie_label: "DeepSeek V4.1 Flash · Cider",
					},
					{
						id: "route-a/same",
						display_name: "Same Name",
					},
					{
						id: "route-b/same",
						display_name: "Same Name",
					},
				],
			},
			{ baseUrl: "http://127.0.0.1:3425/v1", api: "openai-completions" },
		);
		assert.equal(models.find((m) => m.id === "auto/deepseek-flash")!.name, "DeepSeek V4.1 Flash · routing group");
		assert.equal(models.find((m) => m.id === "cider/deepseek-flash")!.name, "DeepSeek V4.1 Flash · Cider");
		assert.equal(models.find((m) => m.id === "route-a/same")!.name, "Same Name (route-a/same)");
		assert.equal(models.find((m) => m.id === "route-b/same")!.name, "Same Name (route-b/same)");
	});

	it("parses bare array payloads", () => {
		const models = parseModelsResponse(
			[{ id: "qwen2.5-coder:7b" }],
			{ baseUrl: "http://localhost:11434/v1", api: "openai-completions" },
		);
		assert.equal(models.length, 1);
		assert.equal(models[0]!.id, "qwen2.5-coder:7b");
		assert.equal(models[0]!.contextWindow, 128_000);
	});
});

describe("composeEffectiveModels & redactSecret", () => {
	it("applies overrides, hides models, and adds custom models", () => {
		const catalog = parseModelsResponse(
			{ data: [{ id: "m1", name: "Model 1" }, { id: "m2", name: "Model 2" }] },
			{ baseUrl: "https://gw.test/v1", api: "openai-completions" },
		);
		const composed = composeEffectiveModels(
			catalog,
			{ m1: { name: "Renamed", reasoning: true, images: true }, m2: { hidden: true } },
			[{ id: "custom-1", name: "Custom 1", api: "openai-responses", contextWindow: 64_000 }],
			{ baseUrl: "https://gw.test/v1", api: "openai-completions" },
		);
		assert.deepEqual(
			composed.effective.map((m) => m.id),
			["custom-1", "m1"],
		);
		assert.equal(composed.allById.get("m2")!.hidden, true);
		const m1 = toModelDefinitionJson("prov-1", composed.allById.get("m1")!.effective);
		assert.equal(m1.provider, "prov-1");
		assert.equal(m1.name, "Renamed");
		assert.equal(m1.reasoning, true);
		assert.deepEqual(m1.input, ["text", "image"]);
	});

	it("redacts raw secrets and Bearer tokens", () => {
		assert.equal(
			redactSecret("bad key sk-secret-xyz and Bearer tok-999", "sk-secret-xyz"),
			"bad key [redacted] and Bearer [redacted]",
		);
	});
});
