// Pi Roam 1.12 worker facet for pi-tool-supervisor: runs configured before/after reviewers on tool calls
// via `ToolTask.beforeTool` / `ToolTask.afterTool`, reading ~/.pi/agent/extensions/pi-tool-supervisor/config.json.
import { readFile } from "node:fs/promises";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { toolSupervisorPlugin } from "./plugin.ts";
import { askCloudflare, type CloudflareModel } from "./src/cloudflare-client.ts";
import { CONDITION_ERROR_STATUS, CONDITION_NOT_MATCHED_STATUS, evaluateToolCondition } from "./src/condition-utils.ts";
import { buildJudgmentFindings, buildJudgmentQuestions, compileJudgments, readJudgmentVerdicts } from "./src/judgment.ts";
import { askOpenAiDecisions } from "./src/openai-decisions-client.ts";
import {
	buildCurrentFileContext,
	buildEditFallbackDiff,
	buildFileEditReviewDiff,
	buildGenericReviewPrompt,
	buildMergedReviewPrompt,
	DEFAULT_TYPESAFE_MODEL,
	type FileEditReviewConfig,
	type FileEditReviewReviewerConfig,
	loadFileEditReviewConfig,
	loadReviewRules,
	parseReviewResponse,
	reviewerAppliesToFile,
	reviewerBackend,
	reviewerMatchesTool,
	reviewerTrigger,
	safeSerialize,
} from "./src/review-utils.ts";
import { askTypeSafe } from "./src/typesafe-client.ts";

const MAX_PAYLOAD_CHARS = 10_000;
const FILE_TOOLS = new Set(["edit", "write"]);

type PendingCall = {
	readonly params: Record<string, unknown>;
	readonly filePath?: string;
	readonly beforeContent?: string;
	readonly fallbackDiff?: string;
	readonly cwd: string;
};

async function runReviewer(
	reviewer: FileEditReviewReviewerConfig,
	config: FileEditReviewConfig,
	params: {
		toolName: string;
		trigger: "before" | "after";
		cwd: string;
		diff?: string;
		filePath?: string;
		fileContext?: string;
		payload?: string;
		modelComplete: (prompt: string, modelRef?: string, timeoutSec?: number, thinkingLevel?: "off" | ReviewerReasoningLevel) => Promise<string>;
		signal: AbortSignal;
	},
): Promise<{ status: "passed" | "rejected" | "failed"; summary: string }> {
	const loadedRules = loadReviewRules(reviewer, params.cwd, config.maxRuleLines);
	const applicableRules = loadedRules.rules.filter((rule) => {
		if (rule.reviewer.enabled === false) return false;
		if (params.filePath !== undefined && !reviewerAppliesToFile(rule.reviewer, params.filePath)) return false;
		return true;
	});
	if (loadedRules.errors.length > 0 && applicableRules.length === 0) {
		return { status: "failed", summary: loadedRules.errors.map((e) => e.error ?? e.rulesFile ?? "rule load error").join("; ") };
	}
	if (applicableRules.length === 0) {
		return { status: "passed", summary: "" };
	}
	const rules = applicableRules;
	const backend = reviewerBackend(reviewer);
	const timeoutSec = config.timeoutSeconds ?? 30;
	const timeoutMs = Math.max(1000, timeoutSec * 1000);
	const signal = AbortSignal.any([params.signal, AbortSignal.timeout(timeoutMs)]);

	try {
		if (backend === "model") {
			const prompt =
				params.diff !== undefined && params.filePath !== undefined
					? buildMergedReviewPrompt({
							filePath: params.filePath,
							diff: params.diff,
							rules,
							currentFileContext: params.fileContext
								? { content: params.fileContext, truncated: false, totalLines: params.fileContext.split("\n").length }
								: undefined,
							trigger: params.trigger,
						})
					: buildGenericReviewPrompt({
							toolName: params.toolName,
							payload: params.payload ?? "",
							rules,
							trigger: params.trigger,
						});
			const thinkingLevel = parseReviewerThinkingLevel((reviewer as { thinkingLevel?: unknown }).thinkingLevel);
			const reply = await params.modelComplete(prompt, reviewer.model, timeoutSec, thinkingLevel);
			const parsed = parseReviewResponse(reply);
			if (parsed.passed) return { status: "passed", summary: parsed.summary };
			const details = parsed.findings.map((f) => `- ${f.message}`).join("\n");
			return { status: "rejected", summary: details ? `${parsed.summary}\n${details}` : parsed.summary };
		}

		// Structured judgment backends (typesafe / cloudflare / openai-decisions) via plain fetch.
		const compiled = compileJudgments(rules);
		if (compiled.errors.length > 0 && compiled.judgments.length === 0) {
			return { status: "failed", summary: compiled.errors.map((e) => `${e.rulesFile}: ${e.message}`).join("; ") };
		}
		if (compiled.judgments.length === 0) return { status: "passed", summary: "" };
		const questions = buildJudgmentQuestions(compiled.judgments);
		const state = {
			tool: params.toolName,
			trigger: params.trigger,
			diff: params.diff ?? params.payload ?? "",
			...(params.filePath ? { file: params.filePath } : {}),
			...(params.fileContext ? { current_file: params.fileContext } : {}),
		};
		const resp =
			backend === "typesafe"
				? await askTypeSafe({
						state,
						questions,
						model: reviewer.typesafeModel || reviewer.model || DEFAULT_TYPESAFE_MODEL,
						timeoutMs,
						apiKey: config.typesafe?.apiKey,
						endpoint: config.typesafe?.endpoint,
						signal,
					})
				: backend === "cloudflare"
					? await askCloudflare({
							...(config.cloudflare ?? {}),
							state,
							questions,
							model: (reviewer.cloudflareModel || reviewer.model || "clef-flash") as CloudflareModel,
							timeoutMs,
							signal,
						})
					: await askOpenAiDecisions({
							...(config.openaiDecisions ?? {}),
							state,
							questions,
							model: reviewer.openaiDecisionsModel || reviewer.model || "gpt-6-luna",
							timeoutMs,
							signal,
						});
		const read = readJudgmentVerdicts(
			compiled.judgments,
			resp.answers as Record<string, { type?: string; noul?: number }>,
		);
		const findings = buildJudgmentFindings(read.verdicts, new Map());
		if (findings.length > 0) {
			return {
				status: "rejected",
				summary: findings.map((f) => `- [${f.ruleGroup}] ${f.message}`).join("\n"),
			};
		}
		const failureParts: string[] = [
			...loadedRules.errors.map((e) => e.error ?? e.rulesFile ?? "rule load error"),
			...compiled.errors.map((e) => `${e.rulesFile}: ${e.message}`),
			...(read.unanswered.length > 0
				? [`未返回有效判断：${read.unanswered.map((j) => `${j.ruleName} (${j.id})`).join(", ")}`]
				: []),
		];
		if (failureParts.length > 0) {
			return { status: "failed", summary: failureParts.join("; ") };
		}
		return { status: "passed", summary: "" };
	} catch (err) {
		return { status: "failed", summary: err instanceof Error ? err.message : String(err) };
	}
}

type ReviewerReasoningLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
const VALID_REVIEWER_REASONING = new Set<string>(["minimal", "low", "medium", "high", "xhigh", "max"]);

function parseReviewerThinkingLevel(value: unknown): "off" | ReviewerReasoningLevel | undefined {
	if (value === "off") return "off";
	if (typeof value === "string" && VALID_REVIEWER_REASONING.has(value)) return value as ReviewerReasoningLevel;
	return undefined;
}

function splitModelRef(modelRef?: string): readonly [string | undefined, string | undefined] {
	if (!modelRef) return [undefined, undefined];
	const slash = modelRef.indexOf("/");
	if (slash <= 0 || slash >= modelRef.length - 1) return [undefined, undefined];
	return [modelRef.slice(0, slash), modelRef.slice(slash + 1)];
}

export default defineFacet((host) => {
	const pending = new Map<string, PendingCall>();
	contribute(host, toolSupervisorPlugin.id("hook"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: toolSupervisorPlugin.id("supervisor"),
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							const loaded = loadFileEditReviewConfig();
							if (!loaded.config?.enabled) return undefined;
							const params = (call.arguments ?? {}) as Record<string, unknown>;
							const env = await api.env(context).catch(() => undefined);
							const cwd = env?.cwd ?? process.cwd();
							const rawPath = FILE_TOOLS.has(call.name)
								? String(params.file_path ?? params.path ?? "")
								: undefined;
							const matching = loaded.config.reviewers.filter((r) => {
								if (r.enabled === false) return false;
								if (!reviewerMatchesTool(r, call.name)) return false;
								if (rawPath !== undefined && !reviewerAppliesToFile(r, rawPath)) return false;
								return true;
							});
							if (matching.length === 0) return undefined;

							let beforeContent: string | undefined;
							let fallbackDiff: string | undefined;
							if (rawPath) {
								beforeContent = await readFile(rawPath, "utf-8").catch(() => undefined);
								if (call.name === "edit") fallbackDiff = buildEditFallbackDiff(params);
							}
							pending.set(call.id, { params, filePath: rawPath, beforeContent, fallbackDiff, cwd });

							const beforeReviewers = matching.filter((r) => reviewerTrigger(r) === "before");
							if (beforeReviewers.length === 0) return undefined;

							const payload = safeSerialize(params, MAX_PAYLOAD_CHARS).text ?? "";
							const modelComplete = async (
								prompt: string,
								modelRef?: string,
								timeoutSec = 30,
								thinkingLevel?: "off" | ReviewerReasoningLevel,
							) => {
								const [provider, modelId] = splitModelRef(modelRef);
								const agent = await api.agent(context).catch(() => undefined);
								const model =
									(provider && modelId ? api.models.getModel(provider, modelId) : undefined) ??
									(agent?.model ? api.models.getModel(agent.model.provider, agent.model.modelId) : undefined);
								if (!model) throw new Error("No review model available in session");
								const sig = context.abortSignal
									? AbortSignal.any([context.abortSignal, AbortSignal.timeout(timeoutSec * 1000)])
									: AbortSignal.timeout(timeoutSec * 1000);
								const answer = await api.models.completeSimple(
									model,
									{ messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
									{
										maxTokens: Math.min(2048, model.maxTokens ?? 2048),
										...(thinkingLevel && thinkingLevel !== "off" ? { reasoning: thinkingLevel } : {}),
										signal: sig,
									},
								);
								return answer.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
							};

							const rejected: string[] = [];
							for (const reviewer of beforeReviewers) {
								const cond = await evaluateToolCondition({
									conditionPath: reviewer.condition,
									cwd,
									event: { toolName: call.name, toolCallId: call.id, input: params },
									ctx: { cwd, signal: context.abortSignal },
									timeoutMs: Math.max(1000, loaded.config.timeoutSeconds * 1000),
								});
								if (cond.status === CONDITION_ERROR_STATUS) {
									rejected.push(`[${reviewer.name}] condition error: ${cond.error ?? "unknown"}`);
									continue;
								}
								if (cond.status === CONDITION_NOT_MATCHED_STATUS) continue;
								const diff = rawPath
									? call.name === "write"
										? String(params.content ?? "")
										: fallbackDiff
									: undefined;
								const res = await runReviewer(reviewer, loaded.config, {
									toolName: call.name,
									trigger: "before",
									cwd,
									diff,
									filePath: rawPath,
									payload,
									modelComplete,
									signal: context.abortSignal ?? AbortSignal.timeout(30_000),
								});
								if (res.status === "rejected") {
									rejected.push(`[${reviewer.name}]\n${res.summary}`);
								} else if (res.status === "failed") {
									console.warn(`[pi-tool-supervisor] before reviewer ${reviewer.name} failed: ${res.summary}`);
								}
							}
							if (rejected.length > 0) {
								pending.delete(call.id);
								return { block: `pi-tool-supervisor rejected tool call:\n${rejected.join("\n\n")}` };
							}
							return undefined;
						},
						afterTool: async (call, result, api, context) => {
							const saved = pending.get(call.id);
							pending.delete(call.id);
							if (!saved || result.isError) return undefined;
							const loaded = loadFileEditReviewConfig();
							if (!loaded.config?.enabled) return undefined;
							const afterReviewers = loaded.config.reviewers.filter((r) => {
								if (r.enabled === false || reviewerTrigger(r) !== "after") return false;
								if (!reviewerMatchesTool(r, call.name)) return false;
								if (saved.filePath !== undefined && !reviewerAppliesToFile(r, saved.filePath)) return false;
								return true;
							});
							if (afterReviewers.length === 0) return undefined;

							let diff: string | undefined;
							let fileContext: string | undefined;
							if (saved.filePath) {
								const afterContent =
									(await readFile(saved.filePath, "utf-8").catch(() => undefined)) ??
									(call.name === "write" ? String(saved.params.content ?? "") : undefined);
								if (afterContent !== undefined) {
									diff = buildFileEditReviewDiff(saved.filePath, saved.beforeContent ?? "", afterContent);
									if (!diff.trim()) return undefined;
									fileContext = buildCurrentFileContext(saved.filePath, afterContent, loaded.config.maxFileContextChars).content;
								}
							}
							const outputItems = Array.isArray(result.output) ? result.output : [];
							const payload =
								diff === undefined
									? (safeSerialize({ input: saved.params, result: { output: outputItems, isError: result.isError } }, MAX_PAYLOAD_CHARS).text ?? "")
									: undefined;

							const modelComplete = async (
								prompt: string,
								modelRef?: string,
								timeoutSec = 30,
								thinkingLevel?: "off" | ReviewerReasoningLevel,
							) => {
								const [provider, modelId] = splitModelRef(modelRef);
								const agent = await api.agent(context).catch(() => undefined);
								const model =
									(provider && modelId ? api.models.getModel(provider, modelId) : undefined) ??
									(agent?.model ? api.models.getModel(agent.model.provider, agent.model.modelId) : undefined);
								if (!model) throw new Error("No review model available in session");
								const sig = context.abortSignal
									? AbortSignal.any([context.abortSignal, AbortSignal.timeout(timeoutSec * 1000)])
									: AbortSignal.timeout(timeoutSec * 1000);
								const answer = await api.models.completeSimple(
									model,
									{ messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
									{
										maxTokens: Math.min(2048, model.maxTokens ?? 2048),
										...(thinkingLevel && thinkingLevel !== "off" ? { reasoning: thinkingLevel } : {}),
										signal: sig,
									},
								);
								return answer.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
							};

							const notes: string[] = [];
							const failures: string[] = [];
							for (const reviewer of afterReviewers) {
								const res = await runReviewer(reviewer, loaded.config, {
									toolName: call.name,
									trigger: "after",
									cwd: saved.cwd,
									diff,
									filePath: saved.filePath,
									fileContext,
									payload,
									modelComplete,
									signal: context.abortSignal ?? AbortSignal.timeout(30_000),
								});
								if (res.status === "rejected") {
									notes.push(`[${reviewer.name}]\n${res.summary}`);
								} else if (res.status === "failed") {
									failures.push(`[${reviewer.name}] ${res.summary}`);
								}
							}
							const sections: string[] = [];
							if (notes.length > 0) sections.push(`[pi-tool-supervisor 审查发现问题]\n${notes.join("\n\n")}`);
							if (failures.length > 0) sections.push(`[pi-tool-supervisor 审查失败]\n${failures.join("\n")}`);
							if (sections.length === 0) return undefined;
							return {
								...result,
								output: [
									...outputItems,
									{ type: "text", text: `\n\n${sections.join("\n\n")}` },
								],
							};
						},
					}),
				],
			}),
		]);
	});
});
