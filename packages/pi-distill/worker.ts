// Pi Roam 1.12 worker facet for pi-distill: compresses oversized text tool outputs via `ToolTask.afterTool`
// using ~/.pi/agent/extensions/pi-distill/config.json and `api.models.completeSimple`.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { distillPlugin } from "./plugin.ts";
import { getTextContent, hasNonTextContent, limitReturnedToolResult } from "./src/output-limit.ts";
import {
	buildSummarySystemPrompt,
	buildSummaryUserPrompt,
	isDistillToolEnabled,
	isRawSummary,
	loadDistillConfig,
	shouldFallbackToOriginal,
} from "./src/summary-utils.ts";
import { estimateHeuristicTokens } from "./src/token-estimator.ts";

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
								const reply = await api.models.completeSimple(
									model,
									{ messages: [{ role: "user", content: [{ type: "text", text: `${systemPrompt}\n\n${userPrompt}` }], timestamp: Date.now() }] },
									{ maxTokens: Math.max(256, Math.min(model.maxTokens ?? 4096, Math.ceil(config.maxChars / 2))), signal },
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
								const note = `\n\n[pi-distill: ${rawText.length} -> ${parsed.summary.length} chars (~${savedTokens} tokens saved)${parsed.reason ? ` · ${parsed.reason}` : ""}]`;
								const limited = await limitReturnedToolResult(
									{ content: [{ type: "text", text: parsed.summary + note }], details: typeof result.details === "object" && result.details ? (result.details as Record<string, unknown>) : undefined },
									config.maxOutputChars,
								);
								return {
									...result,
									output: limited.content as typeof result.output,
									details: {
										...(typeof result.details === "object" && result.details ? result.details : {}),
										...(typeof limited.details === "object" && limited.details ? limited.details : {}),
										outputSummaryStatus: "summarized",
										originalOutputChars: rawText.length,
										summaryChars: parsed.summary.length,
										estimatedTokensSaved: savedTokens,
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
