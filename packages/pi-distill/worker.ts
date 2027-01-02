// Pi Roam 1.12 worker facet for pi-distill: compresses oversized text tool outputs via `ToolTask.afterTool`
// using ~/.pi/agent/extensions/pi-distill/config.json and `api.models.completeSimple`.
import { existsSync, readFileSync } from "node:fs";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { distillPlugin } from "./plugin.ts";
import { getTextContent, hasNonTextContent, limitReturnedToolResult } from "./src/output-limit.ts";
import {
	buildSummarySystemPrompt,
	buildSummaryUserPrompt,
	getDistillConfigPath,
	isDistillToolEnabled,
	isRawSummary,
	loadDistillConfig,
	shouldFallbackToOriginal,
} from "./src/summary-utils.ts";
import { estimateHeuristicTokens } from "./src/token-estimator.ts";

type ReasoningLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
const VALID_REASONING_LEVELS = new Set<string>(["minimal", "low", "medium", "high", "xhigh", "max"]);

function readDistillThinkingLevel(): "off" | ReasoningLevel | undefined {
	try {
		const path = getDistillConfigPath();
		if (!existsSync(path)) return undefined;
		const parsed = JSON.parse(readFileSync(path, "utf8")) as { thinkingLevel?: unknown };
		if (parsed.thinkingLevel === "off") return "off";
		if (typeof parsed.thinkingLevel === "string" && VALID_REASONING_LEVELS.has(parsed.thinkingLevel)) {
			return parsed.thinkingLevel as ReasoningLevel;
		}
		return undefined;
	} catch {
		return undefined;
	}
}

function formatCompactChars(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 10_000) return `${Math.round(n / 1000)}k`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
	return String(Math.round(n));
}

function parseJsonSummary(raw: string): { mode: "RAW" | "SUMMARY"; summary: string; reason: string } | undefined {
	const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
	const start = cleaned.indexOf("{");
	const end = cleaned.lastIndexOf("}");
	if (start === -1 || end <= start) return undefined;
	try {
		const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
			decision?: { mode?: string; reason?: string };
			summary?: string;
		};
		const mode = parsed.decision?.mode === "RAW" ? "RAW" : "SUMMARY";
		const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
		const reason = typeof parsed.decision?.reason === "string" ? parsed.decision.reason.trim() : "";
		return { mode, summary, reason };
	} catch {
		return undefined;
	}
}

export default defineFacet((host) => {
	contribute(host, distillPlugin.id("hook"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: distillPlugin.id("distill"),
				hooks: [
					hook(ToolTask, {
						afterTool: async (call, result, api, context) => {
							if (call.name === "codemode") return undefined;
							const { config, enabled } = loadDistillConfig();
							if (!enabled || !config) return undefined;
							if (!isDistillToolEnabled(config, call.name)) return undefined;
							if (result.isError && !config.summarizeErrors) return undefined;
							if (!Array.isArray(result.output) || result.output.length === 0) return undefined;
							const outputItems = result.output as Array<{ type?: string; text?: string }>;
							if (hasNonTextContent({ content: outputItems })) return undefined;

							const rawText = getTextContent({ content: outputItems });
							if (rawText.length < config.minChars) return undefined;

							const agent = await api.agent(context).catch(() => undefined);
							const fallbackRef = agent?.model;
							const preferred =
								config.modelProvider && config.modelId
									? api.models.getModel(config.modelProvider, config.modelId)
									: undefined;
							const model =
								preferred ?? (fallbackRef ? api.models.getModel(fallbackRef.provider, fallbackRef.modelId) : undefined);
							if (!model) {
								const limited = await limitReturnedToolResult(
									{ content: outputItems, details: typeof result.details === "object" && result.details ? (result.details as Record<string, unknown>) : undefined },
									config.maxOutputChars,
								);
								return { ...result, output: limited.content as typeof result.output, details: limited.details as typeof result.details };
							}

							const systemPrompt = buildSummarySystemPrompt();
							const userPrompt = buildSummaryUserPrompt(`Summarize output from tool "${call.name}".`, rawText);
							const timeout = AbortSignal.timeout(Math.max(5, config.timeoutSeconds) * 1000);
							const signal = context.abortSignal ? AbortSignal.any([context.abortSignal, timeout]) : timeout;

							try {
								const thinkingLevel = readDistillThinkingLevel();
								const reply = await api.models.completeSimple(
									model,
									{ messages: [{ role: "user", content: [{ type: "text", text: `${systemPrompt}\n\n${userPrompt}` }], timestamp: Date.now() }] },
									{
										maxTokens: Math.max(256, Math.min(model.maxTokens ?? 4096, Math.ceil(config.maxChars / 2))),
										...(thinkingLevel && thinkingLevel !== "off" ? { reasoning: thinkingLevel } : {}),
										signal,
									},
								);
								const text = reply.content
									.flatMap((part) => (part.type === "text" ? [part.text] : []))
									.join("")
									.trim();
								const parsed = parseJsonSummary(text);
								if (
									!parsed ||
									parsed.mode === "RAW" ||
									!parsed.summary ||
									isRawSummary(parsed.summary) ||
									shouldFallbackToOriginal(rawText.length, parsed.summary.length)
								) {
									const limited = await limitReturnedToolResult(
										{ content: outputItems, details: typeof result.details === "object" && result.details ? (result.details as Record<string, unknown>) : undefined },
										config.maxOutputChars,
									);
									return { ...result, output: limited.content as typeof result.output, details: limited.details as typeof result.details };
								}
								const savedTokens = Math.max(0, estimateHeuristicTokens(rawText) - estimateHeuristicTokens(parsed.summary));
								const baseDetails = typeof result.details === "object" && result.details ? (result.details as Record<string, unknown>) : undefined;
								const limited = await limitReturnedToolResult(
									{ content: [{ type: "text", text: parsed.summary }], details: baseDetails },
									config.maxOutputChars,
								);
								const limitedDetails = typeof limited.details === "object" && limited.details ? (limited.details as Record<string, unknown>) : undefined;
								const fullPath = typeof limitedDetails?.fullOutputPath === "string" ? limitedDetails.fullOutputPath : undefined;
								const note = `\n\n[distilled: ${formatCompactChars(rawText.length)}→${formatCompactChars(parsed.summary.length)} chars${fullPath ? ` · full: ${fullPath}` : ""}]`;
								const outputWithNote = limited.content.map((part, idx) =>
									idx === limited.content.length - 1 && part.type === "text" && typeof part.text === "string"
										? { ...part, text: part.text + note }
										: part,
								);
								return {
									...result,
									output: outputWithNote as typeof result.output,
									details: {
										...(baseDetails ?? {}),
										...(limitedDetails ?? {}),
										outputSummaryStatus: "summarized",
										originalOutputChars: rawText.length,
										summaryChars: parsed.summary.length,
										estimatedTokensSaved: savedTokens,
										...(parsed.reason ? { summaryReason: parsed.reason } : {}),
									},
								};
							} catch {
								const limited = await limitReturnedToolResult(
									{ content: outputItems, details: typeof result.details === "object" && result.details ? (result.details as Record<string, unknown>) : undefined },
									config.maxOutputChars,
								);
								return { ...result, output: limited.content as typeof result.output, details: limited.details as typeof result.details };
							}
						},
					}),
				],
			}),
		]);
	});
});
