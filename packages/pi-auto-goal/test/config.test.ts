import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	DEFAULT_AUTO_GOAL_CONFIG,
	loadConfig,
	loadConfigDocument,
	parseConfig,
	parseConfigJson,
	saveConfig,
} from "../src/config.ts";

test("missing config returns defaults with exists: false and no warning", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-auto-goal-test-"));
	try {
		const path = join(dir, "config.json");
		const doc = loadConfigDocument(path);
		assert.equal(doc.configPath, path);
		assert.equal(doc.exists, false);
		assert.equal(doc.warning, undefined);
		assert.deepEqual(doc.config, DEFAULT_AUTO_GOAL_CONFIG);
		assert.deepEqual(JSON.parse(doc.rawJson), DEFAULT_AUTO_GOAL_CONFIG);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("saveConfig validates and writes atomically with no leftover temp files", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-auto-goal-test-"));
	try {
		const path = join(dir, "nested", "config.json");
		const payload = {
			...DEFAULT_AUTO_GOAL_CONFIG,
			enabled: false,
			model: "openai/gpt-4.1-mini",
			forcedDecision: "stop" as const,
			maxAutoContinues: 0,
			confidenceThreshold: 0.75,
			timeoutSeconds: 45,
			judgeMaxTokens: 4000,
			includeToolTrace: true,
			showVerdictNotice: false,
			notifyOnStopDecision: true,
			maxUserRequestChars: 3000,
			maxFinalOutputChars: 6000,
			maxToolTraceEntries: 10,
			maxUserAnswerChars: 1500,
			continueMessageTemplate: "Finish: {reason}",
		};
		saveConfig(payload, path);

		const files = readdirSync(join(dir, "nested"));
		assert.deepEqual(files, ["config.json"]);
		assert.deepEqual(loadConfig(path), payload);

		const doc = loadConfigDocument(path);
		assert.equal(doc.exists, true);
		assert.equal(doc.warning, undefined);
		assert.deepEqual(doc.config, payload);
		assert.deepEqual(JSON.parse(doc.rawJson), payload);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("parseConfig rejects invalid values and saveConfig preserves existing file", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-auto-goal-test-"));
	try {
		const path = join(dir, "config.json");
		saveConfig(DEFAULT_AUTO_GOAL_CONFIG, path);
		const before = readFileSync(path, "utf8");

		const badInputs: unknown[] = [
			null,
			[],
			{ unknownKey: 1 },
			{ model: "not-a-provider-model" },
			{ forcedDecision: "maybe" },
			{ confidenceThreshold: 1.5 },
			{ confidenceThreshold: -0.1 },
			{ timeoutSeconds: 0 },
			{ timeoutSeconds: 601 },
			{ judgeMaxTokens: 15 },
			{ judgeMaxTokens: 64001 },
			{ maxAutoContinues: -1 },
			{ maxUserRequestChars: 0 },
			{ maxFinalOutputChars: 0 },
			{ maxToolTraceEntries: 1.5 },
			{ maxUserAnswerChars: 0 },
			{ enabled: "true" },
		];
		for (const input of badInputs) {
			assert.throws(() => parseConfig(input));
		}

		assert.throws(() => saveConfig({ ...DEFAULT_AUTO_GOAL_CONFIG, model: "bad model" }, path));
		assert.equal(readFileSync(path, "utf8"), before);
		assert.deepEqual(readdirSync(dir), ["config.json"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("parseConfig maps legacy showStatusLine without mutating caller object", () => {
	const input: Record<string, unknown> = { showStatusLine: false };
	const parsed = parseConfig(input);
	assert.equal(parsed.showVerdictNotice, false);
	assert.equal("showStatusLine" in input, true);
	assert.equal(input.showStatusLine, false);
});

test("corrupted config file returns exists: true, rawJson, defaults, and warning", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-auto-goal-test-"));
	try {
		const path = join(dir, "config.json");
		const broken = "{ invalid json";
		writeFileSync(path, broken, "utf8");

		const doc = loadConfigDocument(path);
		assert.equal(doc.exists, true);
		assert.equal(doc.rawJson, broken);
		assert.deepEqual(doc.config, DEFAULT_AUTO_GOAL_CONFIG);
		assert.ok(doc.warning && doc.warning.length > 0);
		assert.throws(() => parseConfigJson(broken));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
