// Worker facet for My Swarm: registers agent tools under `zzk__my_swarm__swarm`,
// auto-syncs Pi Roam subagent conversation keys from `SessionSettings`, prepares git worktrees,
// and injects a concise coordination reminder while an active swarm exists in the session.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	arr,
	bool,
	contribute,
	defineFacet,
	int,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, GenerationTask, hook, section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	type KnownSettings,
	makeAsAgents,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	ArtifactKindSchema,
	GateStatusSchema,
	SwarmId,
	SwarmKind,
	SwarmPlanSchema,
	SwarmWorkflowPatchSchema,
	WorkspaceModeSchema,
} from "./contract.ts";
import { mySwarmPlugin } from "./plugin.ts";
import { applySwarmSlashToMessages } from "./slash-command.ts";
import { BUILTIN_PRESETS, buildPresetInitialWorkflow, parsePresetDocument, type SwarmPreset } from "./workflow.ts";
import { inspectWorkspace, removeWorkspaceIfClean, setupWorkspace } from "./workspace.ts";

/** Resolve presets from Bridge user config, repo `.bridge/`, explicit env var, plus built-ins. */
function loadPreset(name: string, cwd?: string): SwarmPreset | undefined {
	const merged: Record<string, SwarmPreset> = { ...BUILTIN_PRESETS };
	const home = homedir();
	const candidates: string[] = [
		join(home, ".config", "feishu-codex-bridge", "swarm-presets.json"),
		join(home, ".feishu-codex-bridge", "swarm-presets.json"),
	];
	if (cwd) candidates.push(join(cwd, ".bridge", "swarm-presets.json"));
	const explicit = process.env.BRIDGE_SWARM_PRESETS_PATH?.trim();
	if (explicit) candidates.push(explicit);

	for (const filePath of candidates) {
		if (!existsSync(filePath)) continue;
		try {
			Object.assign(merged, parsePresetDocument(JSON.parse(readFileSync(filePath, "utf8"))));
		} catch {
			// Ignore malformed optional preset files.
		}
	}
	return merged[name];
}

function collectSyncEntries(now: KnownSettings | undefined) {
	if (!now) return [];
	return [...now.conversations.entries()]
		.filter(([, meta]) => typeof meta.name === "string" && meta.name.length > 0)
		.map(([conv, meta]) => ({
			name: meta.name!,
			conversation: conv,
			...(meta.model ? { model: `${meta.model.provider}/${meta.model.model}` } : {}),
			...(meta.archived ? { archived: true } : {}),
		}));
}

function needsMemberSync(
	members: readonly { name: string; conversation?: string; model?: string; state: string }[],
	entries: ReturnType<typeof collectSyncEntries>,
): boolean {
	return entries.some((e) => {
		const m = members.find((row) => row.name === e.name);
		return (
			m !== undefined &&
			(m.conversation !== e.conversation ||
				(e.model !== undefined && m.model !== e.model) ||
				(e.archived === true && m.state !== "done" && m.state !== "killed"))
		);
	});
}

function callerName(settings: KnownSettings | undefined, convId: string): string {
	if (!settings) return "coordinator";
	const key = conversationKey(convId);
	if (key === settings.main) return "coordinator";
	return settings.conversations.get(key)?.name || "coordinator";
}

function coordinatorGuide(swarms: readonly { swarm: string; title: string; phase?: string }[]): string {
	const list = swarms.map((s) => `- ${s.swarm}: "${s.title}"${s.phase ? ` [${s.phase}]` : ""}`).join("\n");
	return [
		"Active My Swarm board(s) in this session:",
		list,
		"My Swarm tool contract (`zzk__my_swarm__swarm__*`):",
		"- `add` creates the worker record, prepares optional `share` git worktree / `branch` clone, posts the brief, and returns `spawnArgs` ready for `tools.pi__subagents__tools__spawn(w.spawnArgs)`.",
		"- NEVER run `git checkout -B` or switch branches inside a `share` worktree — it is already on its isolated `swarm/<id>/<name>` branch.",
		"- `post` automatically wakes `@name` / `@group` / `@all` / `@#channel` recipients via `SessionControl` once their subagent conversation is synced (auto-synced by matching subagent `name`).",
		"- Gate `code-review`: NEVER collapse code review into a single `code-verifier`/`code-reviewer` worker or mark changed code `skipped`/`not_applicable`. Follow Skill `code-reviewer` (`prepare` -> spawn 1 fresh read-only `review-<group>` subagent per group, up to 8 incl. up to 3 adversarial -> `finalize`) per modified git repo.",
		"- Update `meta` (`phase`, `gates`, `artifacts`) at each stage transition and whenever a Plan/MR/E2E report URL or path is produced.",
		"- Call `finish` when complete; it marks the board ended, posts `[done]`, inspects worktrees without force-deleting dirty/unmerged work, and returns `stopMembers` for `pi__subagents__tools__stop`.",
	].join("\n");
}

export default defineFacet((host) => {
	contribute(host, mySwarmPlugin.id("agents"), (self) => {
		const settings = self.registry(SessionSettings);
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);

		const getKnown = (): KnownSettings | undefined => {
			const now = settings.value;
			return now?.known === true ? now : undefined;
		};

		thingTools(self, SwarmKind, {
			description:
				"My Swarm: shared coordination board, @mention wakes, git worktrees (inherit/share/branch), presets (dev-e2e), and monotonic gates/artifacts.",
			instructions:
				"Call start to create a board (pass preset: \"dev-e2e\" for the 6-gate delivery flow). Use add to register workers & create git worktrees, then pass each returned spawnArgs to tools.pi__subagents__tools__spawn. Use post/read for @mention coordination, meta for gates/artifacts, and finish to close out.",
			tools: ({ here }) => [
				defineTool({
					name: "start",
					description:
						'Creates a new My Swarm board in this session, optionally seeded with a preset (e.g. "dev-e2e" from built-in or ~/.config/feishu-codex-bridge/swarm-presets.json). Answers `{ swarm, title, cwd, sessionId, gates }`.',
					parameters: obj({
						title: str({ min: 1, max: 120 }),
						cwd: opt(str()),
						preset: opt(str({ max: 48 })),
						name: opt(str({ max: 200 })),
					}),
					structuredOutputSchema: obj({
						swarm: SwarmId,
						title: str(),
						cwd: str(),
						sessionId: str(),
						preset: union([str(), nul()]),
						gates: arr(str()),
					}),
					execute: async ({ title, cwd, preset, name }, api, context) => {
						const loc = await harness.value?.location(conversationKey(api.conversationId), context);
						const resolvedCwd = cwd?.trim() || loc?.folder || "";
						const sessionId = runtime.value.session;
						const presetDef = preset ? loadPreset(preset, resolvedCwd) : undefined;
						const workflow = presetDef ? buildPresetInitialWorkflow(presetDef) : undefined;

						const swarm = await chord(async (ctx) => {
							const id = await makeAsAgents(
								here,
								undefined,
								SwarmKind,
								{
									name: name?.trim() || title.trim(),
									input: {
										title: title.trim(),
										cwd: resolvedCwd,
										sessionId,
										...(preset ? { preset } : {}),
									},
								},
								ctx,
							);
							if (workflow) {
								const edit = await getThingWith(SwarmKind, id, "edit", ctx);
								await edit.configure(
									{
										title: title.trim(),
										cwd: resolvedCwd,
										sessionId,
										workflow: {
											workflow: workflow.workflow,
											preset: workflow.preset,
											gates: workflow.gates,
											artifacts: workflow.artifacts,
										},
									},
									ctx,
								);
							}
							return id;
						}, context);

						return answered({
							swarm,
							title: title.trim(),
							cwd: resolvedCwd,
							sessionId,
							preset: presetDef?.id ?? null,
							gates: workflow?.gates.map((g) => g.id) ?? [],
						});
					},
				}),

				defineTool({
					name: "status",
					description: "Reads the full status snapshot of a My Swarm board.",
					parameters: obj({ swarm: SwarmId }),
					structuredOutputSchema: obj({
						swarm: SwarmId,
						title: str(),
						active: bool(),
						head: int(),
						cwd: str(),
						members: arr(
							obj({
								name: str(),
								state: str(),
								workspaceMode: str(),
								workspacePath: str(),
								workspaceBranch: opt(str()),
								conversation: opt(str()),
								channels: arr(str()),
							}),
						),
						workflow: union([SwarmWorkflowPatchSchema, nul()]),
						summary: union([str(), nul()]),
					}),
					execute: async ({ swarm }, _api, context) => {
						const entries = collectSyncEntries(getKnown());
						const snap = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "read", ctx);
							if (entries.length > 0 && needsMemberSync(ref.members.value, entries)) {
								const write = await getThingWith(SwarmKind, swarm, "write", ctx);
								await write.syncMembers({ entries }, ctx);
							}
							return {
								swarm,
								title: ref.title.value,
								active: ref.active.value,
								head: ref.head.value,
								cwd: ref.cwd.value,
								members: ref.members.value.map((m) => ({
									name: m.name,
									state: m.state,
									workspaceMode: m.workspaceMode,
									workspacePath: m.workspacePath,
									...(m.workspaceBranch ? { workspaceBranch: m.workspaceBranch } : {}),
									...(m.conversation ? { conversation: m.conversation } : {}),
									channels: m.channels,
								})),
								workflow: ref.workflow.value,
								summary: ref.summary.value,
							};
						}, context);
						return answered(snap);
					},
				}),

				defineTool({
					name: "title",
					description: "Sets the display title of a My Swarm board.",
					parameters: obj({ swarm: SwarmId, title: str({ min: 1, max: 120 }) }),
					structuredOutputSchema: obj({ title: str() }),
					execute: async ({ swarm, title }, _api, context) => {
						await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "edit", ctx);
							await ref.setTitle({ title }, ctx);
						}, context);
						return answered({ title });
					},
				}),

				defineTool({
					name: "plan",
					description: "Updates the swarm goal, per-worker task assignments, and outcome threads.",
					parameters: obj({ swarm: SwarmId, plan: SwarmPlanSchema }),
					structuredOutputSchema: obj({ threads: int(), tasks: int() }),
					execute: async ({ swarm, plan }, _api, context) => {
						await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "edit", ctx);
							await ref.setPlan(plan, ctx);
						}, context);
						return answered({ threads: plan.threads.length, tasks: plan.tasks.length });
					},
				}),

				defineTool({
					name: "channel",
					description: "Manages swarm channels (`create`, `list`, `subscribe`, `unsubscribe`, `archive`).",
					parameters: obj({
						swarm: SwarmId,
						op: oneOf("create", "list", "subscribe", "unsubscribe", "archive"),
						channel: opt(str()),
						topic: opt(str()),
						name: opt(str()),
					}),
					structuredOutputSchema: obj({
						channels: arr(obj({ name: str(), topic: str(), archived: bool() })),
					}),
					execute: async ({ swarm, ...args }, _api, context) => {
						const channels = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "edit", ctx);
							return ref.channelOp(args, ctx);
						}, context);
						return answered({ channels });
					},
				}),

				defineTool({
					name: "add",
					description:
						"Registers a worker on the board, creates its isolated git workspace on This device when mode is `share` (worktree) or `branch` (local clone), posts its brief, and returns `spawnArgs` ready for `tools.pi__subagents__tools__spawn(w.spawnArgs)`. Do NOT run `git checkout -B` inside a `share` worktree.",
					parameters: obj({
						swarm: SwarmId,
						name: str({ min: 1, max: 48 }),
						brief: str({ min: 1 }),
						workspace: opt(WorkspaceModeSchema),
						group: opt(str()),
						role: opt(str()),
						model: opt(str()),
						channels: opt(arr(str())),
						cwd: opt(str()),
						worktreeRoot: opt(str()),
						tools: opt(arr(str())),
						context: opt(oneOf("fresh", "fork")),
					}),
					structuredOutputSchema: obj({
						name: str(),
						workspaceMode: WorkspaceModeSchema,
						workspacePath: str(),
						workspaceBranch: opt(str()),
						dirtyWarning: opt(str()),
						briefSeq: int(),
						spawnArgs: obj({
							name: str(),
							task: str(),
							context: opt(oneOf("fresh", "fork")),
							location: obj({ folder: str() }),
							tools: opt(arr(str())),
						}),
					}),
					execute: async (input, api, context) => {
						const mode = input.workspace ?? "inherit";
						const loc = await harness.value?.location(conversationKey(api.conversationId), context);
						const hostCwd = input.cwd?.trim() || loc?.folder || "";
						if (!hostCwd) throw new Error("Cannot determine host folder; pass `cwd` explicitly.");

						const ws = await setupWorkspace({
							mode,
							hostCwd,
							swarmId: input.swarm,
							workerName: input.name,
							worktreeRoot: input.worktreeRoot,
						});

						const known = getKnown();
						const existingConv = known
							? [...known.conversations.entries()].find(([, c]) => c.name === input.name && !c.archived)?.[0]
							: undefined;

						const added = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, input.swarm, "edit", ctx);
							return ref.addMember(
								{
									name: input.name,
									brief: input.brief,
									group: input.group,
									role: input.role,
									model: input.model,
									workspaceMode: ws.mode,
									workspacePath: ws.workspacePath,
									workspaceBranch: ws.workspaceBranch,
									dirtyWarning: ws.dirtyWarning,
									channels: input.channels,
									conversation: existingConv,
								},
								ctx,
							);
						}, context);

						const branchNote = ws.workspaceBranch
							? `You are on isolated git worktree branch "${ws.workspaceBranch}" at "${ws.workspacePath}". Do NOT run git checkout -B or switch branches; commit directly on this branch.`
							: `Your working folder is "${ws.workspacePath}".`;
						const task =
							`[My Swarm ${input.swarm}] You are worker "${input.name}".\n` +
							`${branchNote}\n` +
							`Use zzk__my_swarm__swarm__post({ swarm: "${input.swarm}", text: "@coordinator ..." }) to report progress/results.\n\n` +
							`Brief:\n${input.brief}`;

						return answered({
							name: added.member.name,
							workspaceMode: ws.mode,
							workspacePath: ws.workspacePath,
							...(ws.workspaceBranch ? { workspaceBranch: ws.workspaceBranch } : {}),
							...(ws.dirtyWarning ? { dirtyWarning: ws.dirtyWarning } : {}),
							briefSeq: added.briefSeq,
							spawnArgs: {
								name: input.name,
								task,
								...(input.context ? { context: input.context } : {}),
								location: { folder: ws.workspacePath },
								...(input.tools ? { tools: input.tools } : {}),
							},
						});
					},
				}),

				defineTool({
					name: "kill",
					description:
						"Marks a member killed. If `cleanWorkspace: true`, removes its worktree/clone ONLY when clean and merged (never force-deletes dirty/unmerged work).",
					parameters: obj({
						swarm: SwarmId,
						name: str({ min: 1, max: 48 }),
						cleanWorkspace: opt(bool()),
					}),
					structuredOutputSchema: obj({
						killed: bool(),
						workspaceStatus: str(),
						workspaceDetail: opt(str()),
					}),
					execute: async ({ swarm, name, cleanWorkspace }, _api, context) => {
						const res = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "edit", ctx);
							const member = await ref.killMember({ name }, ctx);
							return { member, hostCwd: ref.cwd.value };
						}, context);
						if (!res.member) return answered({ killed: false, workspaceStatus: "missing" });
						const wsCheck = cleanWorkspace
							? await removeWorkspaceIfClean(
									res.member.workspaceMode,
									res.member.workspacePath,
									res.hostCwd,
									res.member.workspaceBranch,
								)
							: await inspectWorkspace(
									res.member.workspaceMode,
									res.member.workspacePath,
									res.hostCwd,
									res.member.workspaceBranch,
								);
						return answered({
							killed: true,
							workspaceStatus: wsCheck.status,
							...(wsCheck.detail ? { workspaceDetail: wsCheck.detail } : {}),
						});
					},
				}),

				defineTool({
					name: "post",
					description:
						"Posts a message to the Swarm board and wakes `@name`, `@group`, `@all`, or `@#channel` recipients via SessionControl (unless `noWake: true`).",
					parameters: obj({
						swarm: SwarmId,
						text: str({ min: 1, max: 8000 }),
						channel: opt(str()),
						author: opt(str()),
						noWake: opt(bool()),
					}),
					structuredOutputSchema: obj({
						seq: int(),
						channel: str(),
						wakeTargets: arr(str()),
						woken: arr(str()),
						wakeErrors: arr(obj({ target: str(), error: str() })),
					}),
					execute: async ({ swarm, text, channel, author, noWake }, api, context) => {
						const known = getKnown();
						const who = author?.trim() || callerName(known, api.conversationId);
						const entries = collectSyncEntries(known);
						const out = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "write", ctx);
							if (entries.length > 0 && needsMemberSync(ref.members.value, entries)) {
								await ref.syncMembers({ entries }, ctx);
							}
							return ref.post({ author: who, channel, text, noWake }, ctx);
						}, context);
						return answered({
							seq: out.message.seq,
							channel: out.message.channel,
							wakeTargets: out.wakeTargets,
							woken: out.woken,
							wakeErrors: out.wakeErrors,
						});
					},
				}),

				defineTool({
					name: "read",
					description: "Reads messages from the Swarm board after `since` (updates caller read cursor).",
					parameters: obj({
						swarm: SwarmId,
						since: opt(int({ min: 0 })),
						limit: opt(int({ min: 1, max: 500 })),
						channel: opt(str()),
						alertsOnly: opt(bool()),
						viewer: opt(str()),
					}),
					structuredOutputSchema: obj({
						head: int(),
						messages: arr(
							obj({
								seq: int(),
								timestamp: int(),
								author: str(),
								channel: str(),
								text: str(),
							}),
						),
					}),
					execute: async ({ swarm, since, limit, channel, alertsOnly, viewer }, api, context) => {
						const who = viewer?.trim() || callerName(getKnown(), api.conversationId);
						const out = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "write", ctx);
							return ref.readBoard({ since, limit, channel, alertsOnly, viewer: who }, ctx);
						}, context);
						return answered({
							head: out.head,
							messages: out.messages.map((m) => ({
								seq: m.seq,
								timestamp: Math.floor(m.timestamp),
								author: m.author,
								channel: m.channel,
								text: m.text,
							})),
						});
					},
				}),

				defineTool({
					name: "meta",
					description:
						"Upserts workflow phase, gate statuses, and deliverable links/paths on the Swarm board (monotonic by updatedAt; mirrors Bridge `swarm_meta`).",
					parameters: obj({
						swarm: SwarmId,
						workflow: opt(str({ max: 48 })),
						phase: opt(str({ max: 48 })),
						preset: opt(str({ max: 48 })),
						gates: opt(
							arr(
								obj({
									id: str({ min: 1, max: 48 }),
									label: opt(str({ max: 48 })),
									status: GateStatusSchema,
									summary: opt(str({ max: 120 })),
									owner: opt(str({ max: 48 })),
								}),
							),
						),
						artifacts: opt(
							arr(
								obj({
									id: str({ min: 1, max: 48 }),
									label: opt(str({ max: 48 })),
									url: opt(str({ max: 500 })),
									path: opt(str({ max: 240 })),
									kind: opt(ArtifactKindSchema),
								}),
							),
						),
					}),
					structuredOutputSchema: obj({
						gates: int(),
						artifacts: int(),
						phase: union([str(), nul()]),
					}),
					execute: async ({ swarm, ...patch }, _api, context) => {
						const updated = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "write", ctx);
							return ref.updateMeta(patch, ctx);
						}, context);
						return answered({
							gates: updated?.gates.length ?? 0,
							artifacts: updated?.artifacts.length ?? 0,
							phase: updated?.phase ?? null,
						});
					},
				}),

				defineTool({
					name: "finish",
					description:
						"Closes out a My Swarm board: posts `[done]`/`[stopped]`, marks members finished, inspects each worktree without force-deleting dirty/unmerged work, and returns `stopMembers` for `pi__subagents__tools__stop`.",
					parameters: obj({
						swarm: SwarmId,
						summary: opt(str({ max: 2000 })),
						reason: opt(oneOf("done", "stopped")),
					}),
					structuredOutputSchema: obj({
						active: bool(),
						stopMembers: arr(str()),
						worktrees: arr(
							obj({
								name: str(),
								workspaceMode: str(),
								workspacePath: str(),
								workspaceBranch: opt(str()),
								status: str(),
								detail: opt(str()),
							}),
						),
					}),
					execute: async ({ swarm, summary, reason }, _api, context) => {
						const res = await chord(async (ctx) => {
							const ref = await getThingWith(SwarmKind, swarm, "edit", ctx);
							const hostCwd = ref.cwd.value;
							const finished = await ref.finish({ summary, reason }, ctx);
							return { finished, hostCwd };
						}, context);

						const worktrees = await Promise.all(
							res.finished.members.map(async (m) => {
								const check = await inspectWorkspace(m.workspaceMode, m.workspacePath, res.hostCwd, m.workspaceBranch);
								return {
									name: m.name,
									workspaceMode: m.workspaceMode,
									workspacePath: m.workspacePath,
									...(m.workspaceBranch ? { workspaceBranch: m.workspaceBranch } : {}),
									status: check.status,
									...(check.detail ? { detail: check.detail } : {}),
								};
							}),
						);

						return answered({
							active: res.finished.active,
							stopMembers: res.finished.members.map((m) => m.name),
							worktrees,
						});
					},
				}),
			],
		});

		// Auto-sync subagent conversation keys once per settings change using the real Chord context.
		let activeSwarms: Array<{
			thing: string;
			read: { members: { value: readonly { name: string; conversation?: string; model?: string; state: string }[] } };
			write: { syncMembers: (arg: { entries: ReturnType<typeof collectSyncEntries> }, ctx: Parameters<Parameters<typeof self.on>[1]>[1]) => Promise<number> };
		}> = [];

		// Trigger `/swarm` directly inside the plugin even when no external skill matches.
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: mySwarmPlugin.id("slash-command"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: ({ messages }, api) => {
							const now = getKnown();
							if (!now || conversationKey(api.conversationId) !== now.main) return undefined;
							const updated = applySwarmSlashToMessages(
								messages,
								activeSwarms.map((item) => item.thing),
							);
							return updated ? { messages: updated } : undefined;
						},
					}),
				],
			}),
		]);

		const syncFromSettings = async (
			now: KnownSettings | undefined,
			ctx: Parameters<Parameters<typeof self.on>[1]>[1],
		) => {
			if (!now || activeSwarms.length === 0) return;
			const entries = collectSyncEntries(now);
			if (entries.length === 0) return;
			for (const item of activeSwarms) {
				if (!needsMemberSync(item.read.members.value, entries)) continue;
				try {
					await item.write.syncMembers({ entries }, ctx);
				} catch (err) {
					console.error("[zzk.my-swarm] syncMembers failed:", err);
				}
			}
		};

		self.on(settings, ({ value }, ctx) => {
			if (value?.known === true) return syncFromSettings(value, ctx);
		});

		thingHarness(self, SwarmKind, (things) => {
			const readable = things.flatMap(({ thing, ref }) => {
				const read = withTicks(ref, "read");
				return read ? [{ thing, read, write: withTicks(ref, "write") }] : [];
			});
			const active = readable.filter(({ read }) => read.active.value);
			activeSwarms = active.flatMap(({ thing, read, write }) => (write ? [{ thing, read, write }] : []));

			return {
				effect: async (ctx) => {
					await syncFromSettings(getKnown(), ctx);
				},
				prompt: [
					section("my-swarm", ({ conversationId }) => {
						const now = getKnown();
						if (!now || conversationKey(conversationId) !== now.main || active.length === 0) return undefined;
						return coordinatorGuide(
							active.map(({ thing, read }) => ({
								swarm: thing,
								title: read.title.value,
								phase: read.workflow.value?.phase,
							})),
						);
					}),
				],
				again: againAll(...readable.map(({ read }) => againWhen([read.active], (on) => on))),
			};
		});
	});
});
