import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	DistillConfigValidationError,
	loadDistillSettings,
	saveDistillSettings,
} from "./settings-store.ts";
import { limitReturnedToolResult } from "./src/output-limit.ts";
import {
	buildSummaryUserPrompt,
	isDistillToolEnabled,
	loadDistillConfig,
} from "./src/summary-utils.ts";

let tempDir = "";
let configPath = "";

beforeEach(() => {
	tempDir = mkdtempSync(join(tmpdir(), "pi-distill-test-"));
	configPath = join(tempDir, "extensions", "pi-distill", "config.json");
});

afterEach(() => {
	if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

describe("pi-distill worker helpers", () => {
	it("matches loadDistillConfig and isDistillToolEnabled(config, toolName) signatures", () => {
		const loaded = loadDistillConfig({}, configPath);
		assert.equal(loaded.enabled, true);
		assert.ok(loaded.config);
		assert.equal(loaded.configPath, configPath);
		assert.deepEqual(loaded.warnings, []);
		assert.equal(isDistillToolEnabled(loaded.config, "bash"), true);
		assert.equal(isDistillToolEnabled(loaded.config, "edit"), false);
		assert.equal(isDistillToolEnabled(loaded.config, "write"), false);

		const overridden = { tools: { edit: { enabled: true }, bash: { enabled: false } } };
		assert.equal(isDistillToolEnabled(overridden, "edit"), true);
		assert.equal(isDistillToolEnabled(overridden, "bash"), false);
		assert.equal(isDistillToolEnabled(overridden, "read"), true);
	});

	it("puts output inside <tool-output> and respects numeric maxChars", async () => {
		const prompt = buildSummaryUserPrompt("Summarize bash output", "LINE_ONE\nLINE_TWO");
		assert.match(prompt, /<tool-output>\nLINE_ONE\nLINE_TWO\n<\/tool-output>/);

		const kept = await limitReturnedToolResult({ content: [{ type: "text", text: "hello" }] }, 100);
		assert.equal(kept.content[0]?.text, "hello");
	});
});

describe("pi-distill settings store", () => {
	it("returns defaults cleanly when config file does not exist", () => {
		const data = loadDistillSettings({}, configPath);
		assert.equal(data.exists, false);
		assert.equal(data.configPath, configPath);
		assert.deepEqual(data.warnings, []);
		assert.equal(data.parseError, undefined);
		assert.equal(data.config.enabled, true);
		assert.equal(data.config.model, "");
		assert.equal(data.config.minChars, 200);
		assert.equal(data.config.maxChars, 100_000);
		assert.equal(data.config.maxOutputChars, 10_000);
		assert.equal(data.config.timeoutSeconds, 10);
		assert.equal(data.config.timeoutRetryCount, 1);
		assert.equal(data.config.errorRetryCount, 1);
		assert.equal(data.config.missedCompressionRatio, 10);
		assert.equal(data.config.summarizeErrors, true);
		assert.deepEqual(data.config.render, { enabled: true, showPrompt: true, showResult: true });
		assert.deepEqual(data.config.tools, {});
		assert.deepEqual(data.unknownKeys, []);
	});

	it("round-trips structured saves while preserving unknown fields and removing deleted overrides", () => {
		const seeded = {
			enabled: true,
			customTopLevel: { keep: [1, 2, 3] },
			legacyFlag: "hello",
			render: { enabled: true, showPrompt: true, showResult: false, extraRenderKey: "keep" },
			tools: {
				bash: { enabled: true, note: "preserve-me" },
				grep: { enabled: false },
			},
		};
		saveDistillSettings({ mode: "json", rawJson: JSON.stringify(seeded, null, 2) }, {}, configPath);

		const loaded = loadDistillSettings({}, configPath);
		assert.equal(loaded.exists, true);
		assert.deepEqual(loaded.warnings, []);
		assert.deepEqual(loaded.unknownKeys, ["customTopLevel", "legacyFlag"]);
		assert.equal(loaded.config.render.showResult, false);
		assert.deepEqual(loaded.config.tools, { bash: { enabled: true }, grep: { enabled: false } });

		const saved = saveDistillSettings(
			{
				mode: "structured",
				config: {
					enabled: false,
					model: "openrouter/anthropic/claude-sonnet-4",
					minChars: 500,
					maxChars: 50_000,
					maxOutputChars: 8_000,
					timeoutSeconds: 20,
					timeoutRetryCount: 0,
					errorRetryCount: 2,
					missedCompressionRatio: 4.5,
					summarizeErrors: false,
					render: { enabled: false, showPrompt: false, showResult: true },
					tools: {
						bash: { enabled: false },
						edit: { enabled: true },
					},
				},
			},
			{},
			configPath,
		);

		assert.equal(saved.config.enabled, false);
		assert.equal(saved.config.model, "openrouter/anthropic/claude-sonnet-4");
		assert.equal(saved.config.minChars, 500);
		assert.equal(saved.config.missedCompressionRatio, 4.5);
		assert.deepEqual(saved.config.tools, { bash: { enabled: false }, edit: { enabled: true } });

		const onDisk = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>;
		assert.deepEqual(onDisk.customTopLevel, { keep: [1, 2, 3] });
		assert.equal(onDisk.legacyFlag, "hello");
		assert.equal((onDisk.render as Record<string, unknown>).extraRenderKey, "keep");
		assert.deepEqual((onDisk.tools as Record<string, unknown>).bash, { enabled: false, note: "preserve-me" });
		assert.deepEqual((onDisk.tools as Record<string, unknown>).edit, { enabled: true });
		assert.equal("grep" in (onDisk.tools as Record<string, unknown>), false);

		// Verify no leftover temp files in directory.
		const files = readdirSync(join(tempDir, "extensions", "pi-distill"));
		assert.deepEqual(files, ["config.json"]);
	});

	it("rejects invalid structured values without overwriting existing config", () => {
		const initial = saveDistillSettings(
			{
				mode: "json",
				rawJson: JSON.stringify({ enabled: true, minChars: 300, model: "openai/gpt-4o-mini" }),
			},
			{},
			configPath,
		);
		const beforeText = readFileSync(configPath, "utf8");

		const badCases: Array<(c: typeof initial.config) => typeof initial.config> = [
			(c) => ({ ...c, model: "gpt-4o-mini" }),
			(c) => ({ ...c, model: "openai/" }),
			(c) => ({ ...c, model: "/gpt-4o-mini" }),
			(c) => ({ ...c, model: "openai/ gpt-4o-mini" }),
			(c) => ({ ...c, minChars: 0 }),
			(c) => ({ ...c, maxChars: -10 }),
			(c) => ({ ...c, maxOutputChars: 1.5 }),
			(c) => ({ ...c, timeoutSeconds: 0 }),
			(c) => ({ ...c, timeoutRetryCount: -1 }),
			(c) => ({ ...c, errorRetryCount: 0.5 }),
			(c) => ({ ...c, missedCompressionRatio: 0 }),
			(c) => ({ ...c, missedCompressionRatio: -2 }),
			(c) => ({ ...c, missedCompressionRatio: 1e25 }),
			(c) => ({ ...c, tools: { " bash": { enabled: true } } }),
			(c) => ({ ...c, tools: { "": { enabled: true } } }),
			(c) => ({ ...c, tools: { constructor: { enabled: true } } }),
		];

		for (const mutate of badCases) {
			assert.throws(
				() => saveDistillSettings({ mode: "structured", config: mutate(structuredClone(initial.config)) }, {}, configPath),
				DistillConfigValidationError,
			);
		}
		assert.equal(readFileSync(configPath, "utf8"), beforeText);
	});

	it("blocks structured save when disk JSON is corrupt, and allows repair via Advanced JSON", () => {
		const dir = join(tempDir, "extensions", "pi-distill");
		saveDistillSettings({ mode: "json", rawJson: "{}" }, {}, configPath);
		writeFileSync(configPath, "{ broken json", "utf8");

		const loaded = loadDistillSettings({}, configPath);
		assert.ok(loaded.parseError);
		assert.ok(loaded.warnings.length > 0);
		assert.equal(loaded.rawJson, "{ broken json");

		assert.throws(
			() => saveDistillSettings({ mode: "structured", config: loaded.config }, {}, configPath),
			DistillConfigValidationError,
		);
		assert.equal(readFileSync(configPath, "utf8"), "{ broken json");

		assert.throws(
			() => saveDistillSettings({ mode: "json", rawJson: "[]" }, {}, configPath),
			DistillConfigValidationError,
		);
		assert.throws(
			() => saveDistillSettings({ mode: "json", rawJson: JSON.stringify({ minChars: -5 }) }, {}, configPath),
			DistillConfigValidationError,
		);
		assert.throws(
			() => saveDistillSettings({ mode: "json", rawJson: JSON.stringify({ tools: { bash: true } }) }, {}, configPath),
			DistillConfigValidationError,
		);

		const repaired = saveDistillSettings(
			{ mode: "json", rawJson: JSON.stringify({ enabled: true, model: null, minChars: 400 }) },
			{},
			configPath,
		);
		assert.equal(repaired.parseError, undefined);
		assert.deepEqual(repaired.warnings, []);
		assert.equal(repaired.config.model, "");
		assert.equal(repaired.config.minChars, 400);
		assert.deepEqual(readdirSync(dir), ["config.json"]);
	});
});
