// Server facet for My Swarm: serves `SwarmKind` backed by `SwarmStore`, runs @mention wake routing
// through `SessionControl.send`, and enforces monotonic workflow metadata merges.

import { type Ctx, defineFacet, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ServerRuntime, ServerRuntime as ServerRuntimeReg, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { assertValidName, clip, parseMentions, resolveWakeTargets } from "./board.ts";
import {
	type SwarmChannel,
	type SwarmId,
	SwarmKind,
	type SwarmMember,
	type SwarmMessage,
	type SwarmStateDoc,
} from "./contract.ts";
import { mySwarmPlugin } from "./plugin.ts";
import { emptySwarmDoc, parseSwarmDoc, SwarmStore, serveStore } from "./store.ts";
import { BUILTIN_PRESETS, buildPresetInitialWorkflow, mergeWorkflowMeta, SWARM_LIMITS } from "./workflow.ts";

/** Per-swarm promise chain so concurrent read-modify-write mutations never clobber one another. */
const locks = new Map<SwarmId, Promise<unknown>>();

function withSwarmLock<T>(swarm: SwarmId, fn: () => Promise<T>): Promise<T> {
	const prev = locks.get(swarm) ?? Promise.resolve();
	const next = prev.catch(() => undefined).then(fn);
	locks.set(swarm, next);
	next.finally(() => {
		if (locks.get(swarm) === next) locks.delete(swarm);
	});
	return next;
}

function appendMessage(
	doc: SwarmStateDoc,
	input: { author: string; channel: string; text: string; now: number },
): { message: SwarmMessage; wakeTargets: string[] } {
	const channel = doc.channels.some((c) => c.name === input.channel) ? input.channel : "main";
	const memberNames = new Set(doc.members.map((m) => m.name));
	const groupNames = new Set(doc.members.map((m) => m.group).filter((g): g is string => Boolean(g)));
	const channelNames = new Set(doc.channels.map((c) => c.name));
	const mentions = parseMentions(input.text, memberNames, groupNames, channelNames);
	const seq = doc.head + 1;
	const message: SwarmMessage = {
		seq,
		timestamp: input.now,
		author: input.author,
		channel,
		text: clip(input.text, SWARM_LIMITS.maxMessageChars),
		mentions,
	};
	doc.head = seq;
	doc.messages = [...doc.messages, message].slice(-SWARM_LIMITS.maxMessages);
	doc.updatedAt = input.now;

	const authorMember = doc.members.find((m) => m.name === input.author);
	if (authorMember) {
		authorMember.lastPostSeq = seq;
		authorMember.lastPostTime = input.now;
		authorMember.lastReadSeq = Math.max(authorMember.lastReadSeq, seq);
	}

	let wakeTargets = doc.active ? resolveWakeTargets(input.author, channel, mentions, doc.members) : [];
	// On an active board, a plain message from the person with no @mention wakes @coordinator by default.
	if (doc.active && input.author === "user" && wakeTargets.length === 0) {
		wakeTargets = ["coordinator"];
	}
	return { message, wakeTargets };
}

async function wakeTargetsOnSession(
	runtime: ServerRuntime,
	swarm: SwarmId,
	sessionId: string,
	targets: readonly string[],
	members: readonly SwarmMember[],
	message: SwarmMessage,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ woken: string[]; wakeErrors: Array<{ target: string; error: string }> }> {
	const woken: string[] = [];
	const wakeErrors: Array<{ target: string; error: string }> = [];
	if (!sessionId || targets.length === 0) return { woken, wakeErrors };

	const preview = clip(message.text.replace(/\s+/g, " ").trim(), SWARM_LIMITS.maxWakePreviewChars);
	const wakeText =
		`[My Swarm ${swarm} #${message.seq} #${message.channel}] ${message.author}: ${preview}\n` +
		`Use zzk__my_swarm__swarm__read({ swarm: "${swarm}", since: ${Math.max(0, message.seq - 1)} }) if you need the full post.`;

	for (const target of targets) {
		const isCoordinator = target === "coordinator";
		const member = isCoordinator ? undefined : members.find((m) => m.name === target);
		if (!isCoordinator && !member?.conversation) {
			wakeErrors.push({ target, error: "Member has no bound subagent conversation yet." });
			continue;
		}
		try {
			await runtime.host.root(async (root) => {
				const control = await root.get(SessionControl, { session: sessionId as SessionId });
				await control.send(
					{
						...(member?.conversation ? { conversation: member.conversation as ConversationKey } : {}),
						text: wakeText,
						author: { kind: "plugin", plugin: mySwarmPlugin.name, name: "My Swarm" },
						requestId: `${swarm}:msg:${message.seq}:${target}`,
						whenBusy: "steer",
					},
					root,
				);
			}, ctx);
			woken.push(target);
		} catch (err) {
			wakeErrors.push({ target, error: err instanceof Error ? err.message : String(err) });
		}
	}
	return { woken, wakeErrors };
}

export default defineFacet((host) => {
	serveStore(host);

	thingServer(host, SwarmKind, {
		implement: ({ thing, self: objSelf }) => {
			const runtime = objSelf.registry(ServerRuntimeReg);
			const store = objSelf.get(SwarmStore, {});
			const rowQuery = objSelf.liveQuery(store.rows.one, { swarm: thing }, { first: 1 });
			const docWatch = objSelf.derive([rowQuery], ([{ rows }]) => parseSwarmDoc(rows[0]?.doc));

			const mutate = async <R>(
				ctx: Ctx<PiRoamPrincipal>,
				fn: (doc: SwarmStateDoc, now: number) => R | Promise<R>,
			): Promise<R> =>
				withSwarmLock(thing, async () => {
					const raw = await store.read({ swarm: thing }, ctx);
					const doc = parseSwarmDoc(raw);
					const now = Date.now();
					const result = await fn(doc, now);
					doc.updatedAt = Math.max(doc.updatedAt, now);
					await store.put({ swarm: thing, doc: JSON.stringify(doc), updatedAt: doc.updatedAt }, ctx);
					return result;
				});

			const field = <K extends keyof SwarmStateDoc>(key: K) =>
				objSelf.derive([docWatch], ([doc]) => doc[key]);

			return {
				title: () => field("title"),
				active: () => field("active"),
				head: () => field("head"),
				cwd: () => field("cwd"),
				sessionId: () => field("sessionId"),
				channels: () => field("channels"),
				plan: () => field("plan"),
				members: () => field("members"),
				messages: () => field("messages"),
				workflow: () => field("workflow"),
				summary: () => field("summary"),
				updatedAt: () => field("updatedAt"),

				configure: async (input, ctx) => {
					await mutate(ctx, (doc, now) => {
						if (input.title !== undefined && input.title.trim()) doc.title = input.title.trim();
						if (input.cwd !== undefined) doc.cwd = input.cwd.trim();
						if (input.sessionId !== undefined) doc.sessionId = input.sessionId.trim();
						if (input.workflow !== undefined) {
							doc.workflow = mergeWorkflowMeta(doc.workflow, input.workflow, now);
						}
					});
					return null;
				},

				setTitle: async ({ title }, ctx) => {
					await mutate(ctx, (doc) => {
						doc.title = title.trim();
					});
					return null;
				},

				setPlan: async (plan, ctx) => {
					await mutate(ctx, (doc) => {
						doc.plan = plan;
					});
					return null;
				},

				channelOp: async (input, ctx) =>
					mutate(ctx, (doc) => {
						const op = input.op;
						if (op === "list") return doc.channels;
						const chName = assertValidName(input.channel ?? "", "channel");
						const existing = doc.channels.find((c) => c.name === chName);
						if (op === "create") {
							if (!existing) {
								const created: SwarmChannel = {
									name: chName,
									topic: input.topic?.trim() ?? "",
									archived: false,
								};
								doc.channels = [...doc.channels, created];
							} else if (input.topic !== undefined) {
								existing.topic = input.topic.trim();
								existing.archived = false;
							}
							return doc.channels;
						}
						if (!existing) throw new Error(`Channel "#${chName}" does not exist.`);
						if (op === "archive") {
							existing.archived = true;
							return doc.channels;
						}
						const memberName = assertValidName(input.name ?? "", "member");
						const member = doc.members.find((m) => m.name === memberName);
						if (!member) throw new Error(`Member "${memberName}" does not exist.`);
						if (op === "subscribe") {
							if (!member.channels.includes(chName)) member.channels = [...member.channels, chName];
						} else if (op === "unsubscribe") {
							if (member.channels.length > 1) member.channels = member.channels.filter((c) => c !== chName);
						}
						return doc.channels;
					}),

				addMember: async (input, ctx) =>
					mutate(ctx, (doc, now) => {
						const name = assertValidName(input.name, "member");
						const requestedChannels = (input.channels ?? ["main"])
							.map((c) => assertValidName(c, "channel"))
							.filter((c) => doc.channels.some((ch) => ch.name === c));
						const channels = requestedChannels.length > 0 ? requestedChannels : ["main"];
						const primaryChannel = channels[0]!;
						const existing = doc.members.find((m) => m.name === name);
						let member: SwarmMember;
						if (existing) {
							existing.group = input.group ?? existing.group;
							existing.role = input.role ?? existing.role;
							existing.model = input.model ?? existing.model;
							existing.workspaceMode = input.workspaceMode;
							existing.workspacePath = input.workspacePath;
							existing.workspaceBranch = input.workspaceBranch;
							existing.dirtyWarning = input.dirtyWarning;
							existing.channels = channels;
							existing.state = input.conversation ? "working" : "planned";
							if (input.conversation) existing.conversation = input.conversation;
							member = existing;
						} else {
							member = {
								name,
								...(input.group ? { group: input.group } : {}),
								...(input.role ? { role: input.role } : {}),
								...(input.model ? { model: input.model } : {}),
								workspaceMode: input.workspaceMode,
								workspacePath: input.workspacePath,
								...(input.workspaceBranch ? { workspaceBranch: input.workspaceBranch } : {}),
								...(input.dirtyWarning ? { dirtyWarning: input.dirtyWarning } : {}),
								channels,
								state: input.conversation ? "working" : "planned",
								...(input.conversation ? { conversation: input.conversation } : {}),
								lastReadSeq: doc.head,
								addedAt: now,
							};
							doc.members = [...doc.members, member];
						}
						const { message } = appendMessage(doc, {
							author: "coordinator",
							channel: primaryChannel,
							text: `@${name} [brief] ${input.brief}`,
							now,
						});
						return { member: { ...member }, briefSeq: message.seq };
					}),

				bindMember: async (input, ctx) =>
					mutate(ctx, (doc) => {
						const member = doc.members.find((m) => m.name === input.name);
						if (!member) return null;
						if (input.conversation !== undefined) member.conversation = input.conversation;
						if (input.model !== undefined) member.model = input.model;
						if (input.state !== undefined) member.state = input.state;
						return { ...member };
					}),

				syncMembers: async ({ entries }, ctx) =>
					mutate(ctx, (doc) => {
						let changed = 0;
						for (const entry of entries) {
							const member = doc.members.find((m) => m.name === entry.name);
							if (!member) continue;
							let dirty = false;
							if (entry.conversation && member.conversation !== entry.conversation) {
								member.conversation = entry.conversation;
								if (member.state === "planned") member.state = "working";
								dirty = true;
							}
							if (entry.model && member.model !== entry.model) {
								member.model = entry.model;
								dirty = true;
							}
							if (entry.archived && member.state !== "killed" && member.state !== "done") {
								member.state = "done";
								dirty = true;
							}
							if (dirty) changed += 1;
						}
						return changed;
					}),

				killMember: async ({ name }, ctx) =>
					mutate(ctx, (doc) => {
						const member = doc.members.find((m) => m.name === name);
						if (!member) return null;
						member.state = "killed";
						return { ...member };
					}),

				post: async (input, ctx) => {
					const posted = await mutate(ctx, (doc, now) => {
						const ch = input.channel?.trim() || "main";
						const { message, wakeTargets } = appendMessage(doc, {
							author: input.author.trim(),
							channel: ch,
							text: input.text,
							now,
						});
						return {
							message,
							wakeTargets,
							sessionId: doc.sessionId,
							members: doc.members.map((m) => ({ ...m })),
						};
					});
					if (input.noWake || posted.wakeTargets.length === 0) {
						return {
							message: posted.message,
							wakeTargets: posted.wakeTargets,
							woken: [],
							wakeErrors: [],
						};
					}
					const { woken, wakeErrors } = await wakeTargetsOnSession(
						runtime.value,
						thing,
						posted.sessionId,
						posted.wakeTargets,
						posted.members,
						posted.message,
						ctx,
					);
					return {
						message: posted.message,
						wakeTargets: posted.wakeTargets,
						woken,
						wakeErrors,
					};
				},

				readBoard: async (input, ctx) =>
					mutate(ctx, (doc) => {
						const since = input.since ?? 0;
						const limit = input.limit ?? 50;
						const channelFilter = input.channel?.trim();
						let list = doc.messages.filter((m) => m.seq > since);
						if (channelFilter && channelFilter !== "*") {
							list = list.filter((m) => m.channel === channelFilter);
						}
						if (input.alertsOnly) {
							list = list.filter((m) => /\[(?:done|stopped)\]|error|failed|blocked|超时|失败|阻塞|告警/i.test(m.text));
						}
						const messages = list.slice(-limit);
						if (input.viewer) {
							const member = doc.members.find((m) => m.name === input.viewer);
							if (member && doc.head > member.lastReadSeq) member.lastReadSeq = doc.head;
						}
						return { head: doc.head, messages };
					}),

				updateMeta: async (patch, ctx) =>
					mutate(ctx, (doc, now) => {
						doc.workflow = mergeWorkflowMeta(doc.workflow, patch, now);
						return doc.workflow;
					}),

				finish: async (input, ctx) =>
					mutate(ctx, (doc, now) => {
						const reason = input.reason ?? "done";
						const summary = input.summary?.trim() || null;
						doc.active = false;
						doc.summary = summary ?? doc.summary;
						for (const m of doc.members) {
							if (m.state !== "killed") m.state = reason === "stopped" ? "killed" : "done";
						}
						appendMessage(doc, {
							author: "coordinator",
							channel: "main",
							text: summary ? `[${reason}] ${summary}` : `[${reason}]`,
							now,
						});
						return {
							active: doc.active,
							summary: doc.summary,
							members: doc.members.map((m) => ({ ...m })),
						};
					}),
			};
		},

		making: async ({ thing, input }, ctx) => {
			const presetDef = input.preset ? BUILTIN_PRESETS[input.preset] : undefined;
			const workflow = presetDef ? buildPresetInitialWorkflow(presetDef) : null;
			const doc = emptySwarmDoc({
				title: input.title ?? presetDef?.label,
				cwd: input.cwd,
				sessionId: input.sessionId,
				workflow,
			});
			await (await ctx.get(SwarmStore, {})).put({ swarm: thing, doc: JSON.stringify(doc), updatedAt: doc.updatedAt }, ctx);
		},

		deleted: async (thing, ctx) => {
			await (await ctx.get(SwarmStore, {})).clear({ swarm: thing }, ctx);
		},
	});
});
