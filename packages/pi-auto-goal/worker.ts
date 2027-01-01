// Pi Roam 1.12 worker facet for pi-auto-goal: evaluates settled main-conversation answers via
// `GenerationTask.onRunEnd`, reads ~/.pi/agent/extensions/pi-auto-goal/config.json, and submits a
// continuation turn through `SessionHarness.submit` when a premature stop is detected.
import { contribute, defineFacet, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { autoGoalPlugin } from "./plugin.ts";
import { loadConfig } from "./src/config.ts";
import { evaluateStop } from "./src/evaluate.ts";
import { collectTurnSnapshot, readLastAssistantStopReason } from "./src/session-context.ts";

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
							// Only guard the session's main conversation (not subagents).
							const known = settings.value;
							if (!known?.known || key !== known.main) return;
							if (inFlight.has(key)) return;

							let config: ReturnType<typeof loadConfig>;
							try {
								config = loadConfig();
							} catch {
								return;
							}
							if (!config.enabled) return;

							const page = await api.entries({ order: "descending" }, 120, undefined, context).catch(() => undefined);
							if (!page) return;
							const entries = [...page.items].reverse();
							const modelEntries = entries.flatMap((e) => (e.model ? e.model : []));

							// Reset continuation budget whenever a fresh person message arrived.
							const latestPerson = [...entries].reverse().find((e) => inputAuthor(e)?.kind === "person");
							if (latestPerson && lastPersonEntryByConversation.get(key) !== latestPerson.id) {
								lastPersonEntryByConversation.set(key, latestPerson.id);
								usedByConversation.set(key, 0);
							}

							const stopReason = readLastAssistantStopReason(modelEntries as never);
							if (stopReason !== "stop" && stopReason !== "length") return;

							const snapshot = collectTurnSnapshot(modelEntries as never, {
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
								const outcome = await evaluateStop({
									config,
									snapshot,
									used,
									parentSignal: context.abortSignal,
									invokeJudge: async (request) => {
										const [cfgProvider, cfgModel] = config.model.includes("/")
											? config.model.split("/", 2)
											: [undefined, undefined];
										const convAgent = await api.agent(context).catch(() => undefined);
										const model =
											(cfgProvider && cfgModel ? api.models.getModel(cfgProvider, cfgModel) : undefined) ??
											(convAgent?.model ? api.models.getModel(convAgent.model.provider, convAgent.model.modelId) : undefined);
										if (!model) throw new Error("No judge model available in session");
										const answer = await api.models.completeSimple(
											model,
											{
												systemPrompt: request.systemPrompt,
												messages: [{ role: "user", content: [{ type: "text", text: request.userPrompt }], timestamp: Date.now() }],
											},
											{
												maxTokens: Math.max(1, Math.min(model.maxTokens ?? config.judgeMaxTokens, config.judgeMaxTokens)),
												reasoning: "minimal",
												signal: request.signal,
											},
										);
										return {
											text: answer.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""),
											stopReason: answer.stopReason,
											errorMessage: "errorMessage" in answer ? String(answer.errorMessage ?? "") : undefined,
										};
									},
								});
								if (outcome.kind !== "continue") return;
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
							} catch {
								// Judge errors fail open so the session never gets stuck.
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
