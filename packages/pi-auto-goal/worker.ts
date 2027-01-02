// Pi Roam 1.12 worker facet for pi-auto-goal: evaluates settled main-conversation answers via
// `GenerationTask.onRunEnd`, reads ~/.pi/agent/extensions/pi-auto-goal/config.json, and submits a
// continuation turn through `SessionHarness.submit` when a premature stop is detected.
import { contribute, defineFacet, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentDoc, defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { autoGoalPlugin } from "./plugin.ts";
import { loadConfig } from "./src/config.ts";
import { loadRoamSettings } from "./src/roam-settings.ts";
import { evaluateStop } from "./src/evaluate.ts";
import { collectTurnSnapshot, readLastAssistantStopReason } from "./src/session-context.ts";
import { buildJudgeSystemPrompt, buildJudgeUserPrompt, createStopVerdictRequester } from "./src/verdict.ts";

export default defineFacet((host) => {
	const usedByConversation = new Map<string, number>();
	const lastPersonEntryByConversation = new Map<string, number>();
	const inFlight = new Set<string>();

	contribute(host, autoGoalPlugin.id("hook"), (part) => {
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: autoGoalPlugin.id("auto-goal"),
				hooks: [
					hook(GenerationTask, {
						onRunEnd: async (end, api, context) => {
							if (end.kind !== "answered" || end.cut !== undefined) return;
							const key = conversationKey(api.conversationId);
							// Only guard the session's main conversation (not subagents or side threads).
							const known = settings.value;
							if (!known?.known || key !== known.main) return;
							if (inFlight.has(key)) return;

							let config: ReturnType<typeof loadConfig>;
							try {
								config = loadConfig();
							} catch (err) {
								console.error("[pi-auto-goal] config load failed:", err);
								return;
							}
							if (!config.enabled) return;

							const page = await api.entries({ order: "descending" }, 120, undefined, context).catch(() => undefined);
							if (!page) return;
							const entries = [...page.items].reverse();

							// Wrap Durable's `model` messages as `{ type: "message", message }` entries for `session-context.ts`,
							// excluding plugin-injected continuation messages so our own nudge never replaces the person's goal.
							const wrappedEntries = entries.flatMap((e) => {
								if (inputAuthor(e)?.kind === "plugin") return [];
								return Array.isArray(e.model)
									? e.model.map((message) => ({ type: "message" as const, message }))
									: [];
							});

							// Reset continuation budget whenever a fresh person message arrived.
							const latestPerson = [...entries].reverse().find((e) => inputAuthor(e)?.kind === "person");
							if (latestPerson && lastPersonEntryByConversation.get(key) !== latestPerson.id) {
								lastPersonEntryByConversation.set(key, latestPerson.id);
								usedByConversation.set(key, 0);
							}

							const stopReason = readLastAssistantStopReason(wrappedEntries);
							if (stopReason !== "stop" && stopReason !== "length") return;

							const snapshot = collectTurnSnapshot(wrappedEntries, {
								includeToolTrace: config.includeToolTrace,
								maxUserRequestChars: config.maxUserRequestChars,
								maxFinalOutputChars: config.maxFinalOutputChars,
								maxToolTraceEntries: config.maxToolTraceEntries,
								maxUserAnswerChars: config.maxUserAnswerChars,
							});
							if (!snapshot) return;

							const used = usedByConversation.get(key) ?? 0;
							const open = harness.value;
							if (!open || open.closing) return;

							inFlight.add(key);
							try {
								const judge = createStopVerdictRequester(async (request) => {
									const slash = config.model.indexOf("/");
									const cfgProvider = slash > 0 ? config.model.slice(0, slash) : undefined;
									const cfgModel = slash > 0 && slash < config.model.length - 1 ? config.model.slice(slash + 1) : undefined;
									const convAgent = await api.snapshot(AgentDoc, api.conversationId, context).catch(() => undefined);
									const model =
										(cfgProvider && cfgModel ? api.models.getModel(cfgProvider, cfgModel) : undefined) ??
										(convAgent?.model ? api.models.getModel(convAgent.model.provider, convAgent.model.modelId) : undefined);
									if (!model) throw new Error("No judge model available in session");
									const roam = loadRoamSettings();
									const reasoningOpt =
										roam.thinkingLevel === "off"
											? {}
											: roam.thinkingLevel
												? { reasoning: roam.thinkingLevel }
												: model.reasoning
													? { reasoning: "minimal" as const }
													: {};
									const answer = await api.models.completeSimple(
										model,
										{
											systemPrompt: buildJudgeSystemPrompt(),
											messages: [
												{
													role: "user",
													content: [{ type: "text", text: buildJudgeUserPrompt(request.snapshot) }],
													timestamp: Date.now(),
												},
											],
										},
										{
											maxTokens: Math.max(1, Math.min(model.maxTokens ?? config.judgeMaxTokens, config.judgeMaxTokens)),
											...reasoningOpt,
											signal: request.signal,
										},
									);
									const partTypes = answer.content.map((p) => {
										if (p.type === "text") return `text:${p.text.length}`;
										if (p.type === "thinking") return `thinking:${p.thinking.length}`;
										return p.type;
									});
									return {
										text: answer.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""),
										stopReason: answer.stopReason,
										errorMessage: "errorMessage" in answer ? String(answer.errorMessage ?? "") : undefined,
										partTypes,
									};
								});

								const outcome = await evaluateStop({
									config,
									snapshot,
									used,
									signal: context.abortSignal,
									judge,
								});
								if (outcome.kind === "continue") {
									console.info(
										`[pi-auto-goal] ${key} continue (${outcome.budget}, conf=${outcome.confidence}): ${outcome.reason}`,
									);
									await open.submit(
										key,
										{
											text: outcome.message,
											author: { kind: "plugin", plugin: autoGoalPlugin.name, name: "Auto Goal" },
											requestId: `auto-goal:${uuidv7()}`,
											whenBusy: "followUp",
										},
										context,
									);
									usedByConversation.set(key, used + 1);
								} else if (outcome.kind === "stop") {
									console.info(`[pi-auto-goal] ${key} stop (conf=${outcome.confidence}): ${outcome.reason}`);
								} else if (outcome.kind === "failed") {
									console.error(`[pi-auto-goal] ${key} judge failed: ${outcome.error}`);
								}
							} catch (err) {
								console.error(`[pi-auto-goal] ${key} unexpected error:`, err);
							} finally {
								inFlight.delete(key);
							}
						},
					}),
				],
			}),
		]);
	});
});
