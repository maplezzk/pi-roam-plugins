// Threads on the session's worker. The list is a document in the session's own store, so it lives, is archived and is
// removed with the session. A fork is unknown to the session's agent thing, which is why this plugin keeps its own list,
// says itself which thread is working, and names a thread after its first message.
import {
	bool,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	described,
	epochNow,
	forbidden,
	int,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	str,
	unknown,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	ConversationKey as ConversationKeySchema,
	conversationId,
	conversationKey,
	inputAuthor,
	inputDraft,
	type ModelChoice,
	type PlacedMention,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type { MentionPart } from "@earendil-works/pi-roam/v1/mentions";
import { ChatEntry, type SendPart } from "@earendil-works/pi-roam/v1/sessions";
import {
	AgentDoc,
	admitBySessionAccess,
	type ConversationId,
	configure,
	type DocumentReader,
	defineDoc,
	defineExtension,
	defineTask,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	LiveDoc,
	section,
	ToolTask,
	type Tx,
	WorkerRuntime,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { leave } from "./shared/leave.ts";
import { isRewritten } from "./shared/rewritten.ts";
import {
	type AnchorImage,
	type AnchorPreview,
	Brought,
	type BroughtData,
	NOTE_TOOL,
	type NoteData,
	type Thread,
	ThreadNote,
	ThreadStart,
	Threads,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { threadsPlugin } from "./plugin.ts";
import { refusal } from "./reports.ts";
import { broughtText, noteText, startText, threadSection, titleOf } from "./words.ts";

/** A thread as stored, with the entry its own part starts with. */
type Row = Omit<Thread, "busy"> & { startEntry: number };

const ThreadsDoc = defineDoc<{ threads: Row[]; replaced?: Record<string, ConversationKey> }>({
	kind: threadsPlugin.id("threads"),
	version: 1,
	scope: "session",
	initial: () => ({ threads: [] }),
	checkpointWhen: () => true,
});

/** Worker-local bridge so plugins such as `pi-edit-message` can inspect and replace a thread conversation atomically. */
const ThreadControl = threadsPlugin.local("thread-control", {
	version: 1,
	params: {},
	members: {
		info: method(
			obj({ conversation: ConversationKeySchema }),
			obj({ isThread: bool(), startEntry: int({ min: 0 }) }),
		),
		replace: method(
			obj({ conversation: ConversationKeySchema, next: ConversationKeySchema }),
			obj({ replaced: bool() }),
		),
	},
});

function resolveChain(
	replaced: Readonly<Record<string, ConversationKey>> | undefined,
	conversation: ConversationKey,
): ConversationKey {
	let current = conversation;
	for (let step = 0; step < 50 && replaced !== undefined; step++) {
		const next = replaced[current];
		if (next === undefined || next === current) break;
		current = next;
	}
	return current;
}

/** The threads, followed once for everybody who reads them. */
const Followed = threadsPlugin.local("followed", { version: 1, params: {}, members: { threads: unknown() } });

type ThreadModels = {
	getModels(): readonly ThreadModel[];
	getAvailable(provider?: string, options?: { signal?: AbortSignal }): Promise<readonly ThreadModel[]>;
	completeSimple(
		model: ThreadModel,
		context: {
			messages: readonly { role: "user"; content: string; timestamp: number }[];
		},
		options: { maxTokens: number; signal?: AbortSignal },
	): Promise<{
		stopReason: string;
		errorMessage?: string;
		content: readonly { type: string; text?: string }[];
	}>;
};
type ThreadModel = {
	readonly provider: string;
	readonly id: string;
	readonly contextWindow?: number;
	readonly cost?: { readonly input: number; readonly output: number };
};

export default defineFacet((host) => {
	let readModels: (() => ThreadModels | undefined) | undefined;
	const captureModelsTask = defineTask<null, { phase: "read" }, null>({
		name: threadsPlugin.id("capture-models"),
		version: 1,
		initial: () => ({ phase: "read" }),
		phases: {
			read: (_task, runtime, context) => {
				const snapshot = runtime.models as unknown as ThreadModels;
				readModels = () => snapshot;
				return runtime.commit(
					() => ({ status: "terminal", outcome: { status: "completed", result: null } }),
					context,
				);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	contribute(host, threadsPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		const { session } = part.registry(WorkerRuntime).value;
		/** The conversation that started `id`; none for a top-level one. */
		const ownerOf = async (id: ConversationId, ctx: Context) =>
			(await harness.value?.durable.commit((tx) => tx.conversation(id), ctx))?.owner?.conversationId;
		/** Behind code mode and in no namespace, so no prompt names it but a thread's own words: another chat's stays as it is. */
		const note = defineTool({
			name: NOTE_TOOL,
			description:
				"For a thread's agent alone: leaves the main chat a note. It wakes nobody: it is read there with the next request, " +
				"by everyone who reads that chat. Answers `{ left: true }`.",
			parameters: obj({
				text: described(
					str({ min: 1, max: 2_000 }),
					"One to three sentences that say enough for somebody who has not seen the thread. A person's own words in quotes, with their name.",
				),
			}),
			structuredOutputSchema: obj({ left: bool() }),
			scope: "main",
			// The call names the note, so it is left once.
			replay: "safe",
			// What a script's settled call keeps for its card.
			subject: ({ text }) => ({ text }),
			execute: async ({ text: given }, api, context) => {
				const row = await rowIn(api, api.conversationId, context);
				if (row === undefined)
					throw forbidden(
						"threads: only a thread leaves the main chat a note, and this conversation is none: say it in your answer here",
					);
				const text = given.trim();
				if (text === "") throw invalid("args", "threads: the note is empty");
				const known = settings.value;
				if (!known?.known) throw invalid("args", "threads: the main chat isn't known yet; try again");
				const { conversation, title, by } = row;
				const data: NoteData = { conversation, title, text };
				const author = { kind: "plugin", plugin: threadsPlugin.name, name: "Threads" } as const;
				const { content, entry } = inputDraft(author, noteText(data, by.name), [], { kind: ThreadNote.kind, data });
				const requestId = `${threadsPlugin.name}:note:${api.taskId}`;
				await leave(
					harness,
					{ conversation: known.main, requestId, kind: entry.kind, data: entry.data!, content },
					context,
				);
				return answered({ left: true });
			},
		});
		part.contribute(HarnessPlugins, [
			defineExtension({ name: threadsPlugin.id("note"), tools: [note] }),
			defineExtension({
				name: threadsPlugin.id("agent"),
				tasks: [captureModelsTask],
				sections: [
					// Once a summary took the place of the thread's start: everything is sent anew then anyway.
					section("thread", async ({ read, conversationId, shown }, ctx) => {
						const row = await rowIn(read, conversationId, ctx);
						if (row === undefined) return undefined;
						const had = shownText(shown, "thread");
						if (had !== undefined) return had;
						const view = await (await harness.value?.durable.conversation(conversationId, ctx))?.context(ctx);
						return view !== undefined && isRewritten(view) ? threadSection(row.by.name) : undefined;
					}),
				],
				// Pi Roam gives this section to the main conversation alone. A thread that lost it would send the whole
				// prompt anew instead of reading it from the provider's cache.
				wraps: [
					wrapSection("a2a", (base) => ({
						...base,
						render: async (input, ctx) =>
							(await isThread(input.read, input.conversationId, ctx))
								? shownText(input.shown, "a2a")
								: base.render(input, ctx),
					})),
				],
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (_request, api) => {
							if (!readModels?.()) {
								const snapshot = api.models as unknown as ThreadModels;
								readModels = () => snapshot;
							}
							return undefined;
						},
						onRunEnd: (_end, api, context) => {
							readModels = () =>
								context.abortSignal?.aborted ? undefined : (api.models as unknown as ThreadModels);
						},
					}),
					hook(ToolTask, {
						beforeTool: async ({ name, arguments: args }, api, ctx) => {
							const here = api.conversationId;
							const inThread = await isThread(api, here, ctx);
							const owner = inThread ? undefined : await ownerOf(here, ctx);
							if (!inThread && (owner === undefined || !(await isThread(api, owner, ctx)))) return undefined;
							const owns = async (subagent: string) => {
								const known = settings.value;
								if (!known?.known) return false;
								const named = [...known.conversations].filter(([, own]) => own.name === subagent);
								// As Pi Roam finds it: the one in use, else an archived one, which a send restores.
								const [key] = named.find(([, own]) => own.archived !== true) ?? named.at(-1) ?? [];
								return key !== undefined && (await ownerOf(conversationId(key), ctx)) === (owner ?? here);
							};
							const why = await refusal(inThread ? "thread" : "subagent", name, args, session, owns);
							return why === undefined ? undefined : { block: why };
						},
					}),
				],
			}),
		]);
	});

	host.serve(Followed, (_params, self) => {
		const harness = self.registry(SessionHarness);
		self.retryOn(harness);
		const kept = self.follow(harness, async (open: OpenHarness, failing, ctx) => {
			// Durable ends an observer as failed also when it is closed because the session was archived or removed.
			const observer: typeof failing = {
				advance: (call, context) => failing.advance(call, context),
				end: (end) => failing.end(end.kind === "failed" && open.closing ? { kind: "ended" } : end),
			};
			const observed = await open.durable.observeDoc(ThreadsDoc, observer, ctx);
			if (observed !== undefined) return observed;
			// Durable observes only a document that is there.
			await open.durable.commit(async (tx) => void (await tx.doc(ThreadsDoc)), ctx);
			return (await open.durable.observeDoc(ThreadsDoc, observer, ctx))!;
		});
		const working = self.writable<readonly ConversationKey[]>([]);
		self.onLive(async (ctx) => {
			let detach = () => {};
			const attach = () => {
				detach();
				detach = harness.value === undefined ? () => {} : followWork(harness.value, working, ctx);
			};
			const watch = await harness.watch(ctx);
			try {
				watch.start(async () => attach());
				attach();
				await watch.closed;
			} finally {
				detach();
			}
		});
		return {
			threads: self.derive([kept, working], ([value, busy]) =>
				// Cast: a followed document is `unknown` on a local contract.
				(value as { readonly threads: readonly Row[] }).threads
					.map(({ startEntry: _, ...row }) => ({ ...row, busy: busy.includes(row.conversation) }))
					.reverse(),
			),
		};
	});

	host.serve(ThreadControl, (_params, self) => {
		const harness = self.registry(SessionHarness);
		const open = async (ctx: Context) => {
			const opened = (await until(harness, (value) => value !== undefined, ctx))!;
			await opened.ready(ctx);
			return opened;
		};
		return {
			info: async ({ conversation }, ctx) => {
				const opened = await open(ctx);
				const doc = await opened.durable.snapshot(ThreadsDoc, ctx);
				const row = doc?.threads.find((each) => each.conversation === conversation);
				return row === undefined ? { isThread: false, startEntry: 0 } : { isThread: true, startEntry: row.startEntry };
			},
			replace: async ({ conversation, next }, ctx) => {
				const opened = await open(ctx);
				return opened.durable.commit(async (tx) => {
					const doc = await tx.doc(ThreadsDoc);
					const row = doc.threads.find((each) => each.conversation === conversation);
					if (row === undefined) return { replaced: false };
					row.conversation = next;
					doc.replaced ??= {};
					doc.replaced[conversation] = next;
					return { replaced: true };
				}, ctx);
			},
		};
	});

	host.serve(
		Threads,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			/** The harness once it takes work. */
			const open = async (ctx: Context) => {
				const opened = (await until(harness, (value) => value !== undefined, ctx))!;
				await opened.ready(ctx);
				if (opened.closing) throw forbidden("threads: this session's work ended");
				return opened;
			};
			const mainOf = async (ctx: Context) => {
				const known = await until(settings, (value) => value !== undefined, ctx);
				if (!known?.known) throw invalid("args", "threads: no session here");
				return known.main;
			};
			return {
				threads: () => self.derive([self.get(Followed, {}).threads], ([threads]) => threads as Thread[]),
				start: async ({ answer }, ctx) => {
					const by = caller(ctx);
					const opened = await open(ctx);
					const main = conversationId(await mainOf(ctx));
					return opened.durable.commit(async (tx) => {
						const { threads } = await tx.doc(ThreadsDoc);
						for (const row of threads) {
							if (row.answer !== answer || row.by.person !== by.person) continue;
							if ((await tx.latestEntryId(conversationId(row.conversation))) !== row.startEntry) continue;
							row.closed = false;
							return { conversation: row.conversation };
						}
						const from = await answerAt(tx, main, answer);
						const fork = await tx.forkConversation(main, from.id, { ownership: { kind: "ownerless" } });
						// After the inherited entries, so that the prompt cache still holds for them.
						const start = await tx.appendEntry(ThreadStart, fork.id, {
							data: { by: by.name },
							model: [{ role: "user", content: startText(by.name), timestamp: epochNow() }],
						});
						const { model, thinkingLevel } = await tx.doc(AgentDoc, fork.id);
						const conversation = conversationKey(fork.id);
						threads.push({
							conversation,
							answer,
							title: "",
							by,
							startedAt: epochNow(),
							closed: false,
							model: choiceOf(model, thinkingLevel),
							startEntry: start.id,
						});
						return { conversation };
					}, ctx);
				},
				startLatest: async ({ prompt, parts, requestId }, ctx) => {
					const by = caller(ctx);
					const opened = await open(ctx);
					const main = conversationId(await mainOf(ctx));
					const parsed =
						parts !== undefined && parts.length > 0
							? buildSaidFromParts(parts)
							: { text: (prompt ?? "").trim(), mentions: [] as PlacedMention[] };
					const said = parsed.text;
					const hasInput = said.trim() !== "" || parsed.mentions.length > 0;
					const started = await opened.durable.commit(async (tx) => {
						const { threads } = await tx.doc(ThreadsDoc);
						const from = await latestAnswer(tx, main);
						if (!hasInput) {
							for (const row of threads) {
								if (row.answer !== from.timestamp || row.by.person !== by.person) continue;
								if ((await tx.latestEntryId(conversationId(row.conversation))) !== row.startEntry) continue;
								row.closed = false;
								return { conversation: row.conversation };
							}
						}
						const fork = await tx.forkConversation(main, from.id, { ownership: { kind: "ownerless" } });
						const start = await tx.appendEntry(ThreadStart, fork.id, {
							data: { by: by.name },
							model: [{ role: "user", content: startText(by.name), timestamp: epochNow() }],
						});
						const { model, thinkingLevel } = await tx.doc(AgentDoc, fork.id);
						const conversation = conversationKey(fork.id);
						threads.push({
							conversation,
							answer: from.timestamp,
							title: hasInput ? titleOf(said) : "",
							by,
							startedAt: epochNow(),
							closed: false,
							model: choiceOf(model, thinkingLevel),
							startEntry: start.id,
						});
						return { conversation };
					}, ctx);
					if (hasInput) {
						const expansion = parsed.mentions.length === 0 ? undefined : await ctx.get(Expansion, {});
						await opened.submit(
							started.conversation,
							{
								text: said,
								requestId: `${threadsPlugin.name}:slash:${by.person}:${requestId ?? Date.now()}`,
								author: { kind: "person", ...by },
								...(expansion === undefined
									? {}
									: {
											mentions: (deadline, context) =>
												expansion.expand(
													{ conversation: started.conversation, text: said, mentions: parsed.mentions, deadline },
													context,
												),
										}),
							},
							ctx,
						);
					}
					return started;
				},
				rename: async ({ conversation, title }, ctx) => {
					const { durable } = await open(ctx);
					await durable.commit(async (tx) => {
						const row = await rowOf(tx, conversation);
						// A thread without a name is in no list.
						row.title = title.trim() || row.title;
					}, ctx);
					return null;
				},
				autoRename: async ({ conversation }, ctx) => {
					const opened = await open(ctx);
					const id = conversationId(conversation);
					const snapshot = await opened.durable.commit(async (tx) => {
						const row = await rowOf(tx, conversation);
						const own = await tx.scanEntries(
							{ conversationId: id, minEntryId: row.startEntry as EntryId, order: "ascending" },
							80,
						);
						const lines: string[] = [];
						for (const entry of own.items) {
							const text = extractDigestLine(entry);
							if (text !== undefined) lines.push(text);
							if (lines.length >= 16) break;
						}
						if (lines.length === 0) {
							const recent = await tx.scanEntries({ conversationId: id, order: "descending" }, 40);
							for (const entry of [...recent.items].reverse()) {
								const text = extractDigestLine(entry);
								if (text !== undefined) lines.push(text);
								if (lines.length >= 8) break;
							}
						}
						const rowModel =
							row.model === null
								? null
								: { provider: row.model.provider, model: row.model.model, thinking: row.model.thinking };
						return { rowTitle: row.title, rowModel, lines };
					}, ctx);
					if (snapshot.lines.length === 0) {
						throw invalid("args", "threads: no messages to name", {
							message: messages.message("aiRenameEmpty"),
						});
					}
					if (!readModels?.()) {
						const taskId = await opened.durable.commit(
							(tx) =>
								tx.createTask(captureModelsTask, null, {
									ownership: { kind: "conversation" },
									conversationId: id,
									background: true,
								}),
							ctx,
						);
						await opened.durable.waitForTask(taskId, ctx);
					}
					const models = readModels?.();
					if (!models) {
						throw invalid("args", "threads: models unavailable", {
							message: messages.message("aiRenameFailed"),
						});
					}
					const timeout = AbortSignal.timeout(25_000);
					const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, timeout]) : timeout;
					const model = await pickThreadTitleModel(models, snapshot.rowModel, signal);
					if (!model) {
						throw invalid("args", "threads: no model available", {
							message: messages.message("aiRenameFailed"),
						});
					}
					const digest = snapshot.lines.join("\n").slice(0, 4_000);
					const prompt =
						"Generate a short, concise title (at most 24 characters for Chinese, or 6 words for English) describing this side conversation. " +
						"Use the SAME language as the user's messages. Output ONLY the plain title, with no quotes, markdown, or trailing punctuation.\n\n" +
						(snapshot.rowTitle ? `Current title: ${snapshot.rowTitle}\n\n` : "") +
						`Conversation excerpts:\n${digest}`;
					const answer = await models.completeSimple(
						model,
						{ messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
						{ maxTokens: 128, signal },
					);
					if (answer.stopReason === "error" || answer.stopReason === "aborted") {
						throw invalid("args", answer.errorMessage || "threads: model call failed", {
							message: messages.message("aiRenameFailed"),
						});
					}
					const raw = answer.content.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
					const title = cleanAiTitle(raw);
					if (title === "") {
						throw invalid("args", "threads: empty title returned", {
							message: messages.message("aiRenameFailed"),
						});
					}
					await opened.durable.commit(async (tx) => {
						const row = await rowOf(tx, conversation);
						row.title = title;
					}, ctx);
					return { title };
				},
				followModel: async ({ conversation }, ctx) => {
					const { durable } = await open(ctx);
					const main = conversationId(await mainOf(ctx));
					await durable.commit(async (tx) => {
						const row = await rowOf(tx, conversation);
						const { model, thinkingLevel } = await tx.doc(AgentDoc, main);
						if (model === undefined) return;
						await configure(tx, conversationId(conversation), {
							model: { provider: model.provider, modelId: model.modelId },
							thinkingLevel: thinkingLevel ?? null,
						});
						row.model = choiceOf(model, thinkingLevel);
					}, ctx);
					return null;
				},
				bring: async ({ conversation, answer, note, requestId }, ctx) => {
					const by = caller(ctx);
					const opened = await open(ctx);
					const data = await opened.durable.commit(async (tx): Promise<BroughtData> => {
						const { title } = await rowOf(tx, conversation);
						const found =
							answer === undefined ? undefined : await answerAt(tx, conversationId(conversation), answer);
						return { conversation, title, note: note.trim(), answer: found?.text ?? "" };
					}, ctx);
					if (data.note === "" && data.answer === "")
						throw invalid("args", "threads: nothing to send", { message: messages.message("nothingToSend") });
					await opened.submit(
						await mainOf(ctx),
						{
							text: broughtText(data),
							requestId: `${threadsPlugin.name}:${by.person}:${requestId}`,
							author: { kind: "person", ...by },
							entry: { kind: Brought.kind, data },
						},
						ctx,
					);
					return null;
				},
				close: async ({ conversation, closed }, ctx) => {
					const opened = await open(ctx);
					await opened.durable.commit(async (tx) => {
						(await rowOf(tx, conversation)).closed = closed;
					}, ctx);
					if (closed) await stopConversation(opened, conversation, ctx);
					return null;
				},
				resolve: async ({ conversation }, ctx) => {
					const opened = await open(ctx);
					const doc = await opened.durable.snapshot(ThreadsDoc, ctx);
					return { conversation: resolveChain(doc?.replaced, conversation) };
				},
				anchorPreviews: async (_args, ctx) => {
					const opened = await open(ctx);
					const doc = await opened.durable.snapshot(ThreadsDoc, ctx);
					const rows = doc?.threads ?? [];
					if (rows.length === 0) return { previews: [] };
					// Pick one representative fork row per distinct answer timestamp.
					const byAnswer = new Map<number, Row>();
					for (const row of rows) {
						if (!byAnswer.has(row.answer)) byAnswer.set(row.answer, row);
					}
					const previews: AnchorPreview[] = await opened.durable.commit(async (tx) => {
						const out: AnchorPreview[] = [];
						for (const [answer, row] of byAnswer) {
							const id = conversationId(row.conversation);
							const maxEntryId = row.startEntry > 0 ? ((row.startEntry - 1) as EntryId) : undefined;
							const { items } = await tx.scanEntries(
								{
									conversationId: id,
									...(maxEntryId === undefined ? {} : { maxEntryId }),
									order: "descending",
								},
								60,
							);
							let reply = "";
							let question = "";
							let answerEntryId: number | undefined;
							let images: AnchorImage[] = [];
							let passedAnswer = false;
							for (const entry of items) {
								if (!Array.isArray(entry.model)) continue;
								for (let i = entry.model.length - 1; i >= 0; i -= 1) {
									const msg = entry.model[i] as {
										readonly role?: string;
										readonly timestamp?: number;
										readonly content?: readonly { readonly type?: string; readonly text?: string }[] | string;
									};
									if (!msg || typeof msg !== "object") continue;
									if (msg.role === "assistant" && reply === "") {
										const text = trimMarkdownKeepStructure(textOfMessage(msg.content), 12_000);
										if (text !== "") {
											if (msg.timestamp === answer || passedAnswer || items.length > 0) {
												reply = text;
												answerEntryId = typeof entry.id === "number" ? entry.id : undefined;
												passedAnswer = true;
											}
										}
									} else if (msg.role === "user" && passedAnswer && question === "") {
										const rawUser = saidIn(entry) ?? textOfMessage(msg.content);
										const text = trimMarkdownKeepStructure(rawUser, 4_000);
										images = extractImageMentions(entry);
										if (text !== "" || images.length > 0) {
											question = text;
											break;
										}
									}
								}
								if (reply !== "" && (question !== "" || images.length > 0)) break;
							}
							out.push({
								answer,
								...(answerEntryId !== undefined ? { entry: answerEntryId } : {}),
								question,
								reply,
								...(images.length > 0 ? { images } : {}),
							});
						}
						return out;
					}, ctx);
					return { previews };
				},
			};
		},
		{ admit: admitBySessionAccess(Threads) },
	);
});

/** The thread that conversation `id` is, if it is one. */
async function rowIn(read: DocumentReader, id: ConversationId, ctx: Context): Promise<Row | undefined> {
	const threads = (await read.snapshot(ThreadsDoc, ctx))?.threads ?? [];
	return threads.find(({ conversation }) => conversation === conversationKey(id));
}

const isThread = async (read: DocumentReader, id: ConversationId, ctx: Context) =>
	(await rowIn(read, id, ctx)) !== undefined;

/** Keeps in `working` which conversations have a run, and names an untitled thread after its first message. */
function followWork(
	open: OpenHarness,
	working: { readonly value: readonly ConversationKey[]; set(value: readonly ConversationKey[]): void },
	ctx: Context,
): () => void {
	const { durable } = open;
	let over = false;
	const failed = (error: unknown) => {
		// A read refused once the session's work ended is expected.
		if (!over && !open.closing) reportError("threads: following the session's threads", error, ctx);
	};
	// Those a commit told of: newer than what is read below.
	const told = new Set<ConversationId>();
	const mark = (id: ConversationId, busy: boolean) => {
		const key = conversationKey(id);
		if (over || working.value.includes(key) === busy) return;
		working.set(busy ? [...working.value, key] : working.value.filter((each) => each !== key));
	};
	working.set([]);
	const observation = durable.observeCommits({
		advance: ({ changes }) => {
			for (const change of changes) {
				if (change.type === "entry" && saidIn(change.value) !== undefined)
					nameThread(durable, change.value.conversationId, ctx).catch(failed);
				if (change.type !== "document" || change.kind !== "change") continue;
				if (change.record.kind !== LiveDoc.definition.kind || change.conversationId === undefined) continue;
				told.add(change.conversationId);
				mark(change.conversationId, change.value.run !== undefined);
			}
		},
		end: () => {},
	});
	const readRest = async () => {
		for (const { conversation } of (await durable.snapshot(ThreadsDoc, ctx))?.threads ?? []) {
			const id = conversationId(conversation);
			await nameThread(durable, id, ctx);
			const live = await durable.snapshot(LiveDoc, id, ctx);
			if (!told.has(id)) mark(id, live?.run !== undefined);
		}
	};
	readRest().catch(failed);
	return () => {
		over = true;
		observation.detach();
	};
}

/** Names an untitled thread after the first thing said in it. */
async function nameThread(durable: OpenHarness["durable"], id: ConversationId, ctx: Context): Promise<void> {
	const untitled = (row: Row) => row.conversation === conversationKey(id) && row.title === "";
	if (!(await durable.snapshot(ThreadsDoc, ctx))?.threads.some(untitled)) return;
	await durable.commit(async (tx) => {
		const row = (await tx.doc(ThreadsDoc)).threads.find(untitled);
		if (row === undefined) return;
		const query = { conversationId: id, minEntryId: row.startEntry as EntryId, order: "ascending" } as const;
		const { items } = await tx.scanEntries(query, 20);
		row.title = items.map((entry) => titleOf(saidIn(entry) ?? "")).find((title) => title !== "") ?? "";
	}, ctx);
}

/** Extracts plain text from a Durable model message's content field. */
function textOfMessage(content: readonly { readonly type?: string; readonly text?: string }[] | string | undefined): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.flatMap((part) => (part && typeof part === "object" && part.type === "text" && typeof part.text === "string" ? [part.text] : []))
		.join(" ");
}

/** Trims leading/trailing blank lines while preserving full Markdown structure for rich previews. */
function trimMarkdownKeepStructure(raw: string, maxLen: number): string {
	const normalized = raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
	return normalized.length <= maxLen ? normalized : `${normalized.slice(0, maxLen)}…`;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

/** Pulls uploaded image file mentions from a user entry (`ChatEntry` or `pi.harness.input`). */
function extractImageMentions(entry: EntryRecord): AnchorImage[] {
	const data = entry.data as { readonly mentions?: readonly unknown[] } | undefined;
	const list = data?.mentions;
	if (!Array.isArray(list)) return [];
	const out: AnchorImage[] = [];
	for (const raw of list) {
		if (!raw || typeof raw !== "object") continue;
		const m = raw as {
			readonly label?: unknown;
			readonly subject?: { readonly machine?: unknown; readonly path?: unknown } | null;
		};
		const label = typeof m.label === "string" ? m.label : "";
		const machine = typeof m.subject?.machine === "string" ? m.subject.machine : "";
		const path = typeof m.subject?.path === "string" ? m.subject.path : "";
		if (!machine || !path || (!IMAGE_EXT_RE.test(label) && !IMAGE_EXT_RE.test(path))) continue;
		out.push({ machine, path, label: label || path.split("/").pop() || "image" });
	}
	return out;
}

/** The words of an input, or of a message to the people here (chat mode); `undefined` for any other entry. */
function saidIn(entry: EntryRecord): string | undefined {
	if (ChatEntry.is(entry)) return entry.data.said;
	const message = entry.model?.[0];
	if (inputAuthor(entry) === undefined || message?.role !== "user" || typeof message.content === "string")
		return undefined;
	const parts = saidParts(message.content, entry);
	return parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
}

/** One short line for AI title generation (user inputs and assistant text only; no tool output or thinking). */
function extractDigestLine(entry: EntryRecord): string | undefined {
	const said = saidIn(entry);
	if (said !== undefined) {
		const trimmed = said.replace(/\s+/g, " ").trim();
		return trimmed === "" ? undefined : `User: ${trimmed.slice(0, 400)}`;
	}
	const message = entry.model?.[0];
	if (entry.kind === "pi.assistant" && message?.role === "assistant" && Array.isArray(message.content)) {
		const text = message.content
			.flatMap((part) => (part.type === "text" ? [part.text] : []))
			.join(" ")
			.replace(/\s+/g, " ")
			.trim();
		return text === "" ? undefined : `Assistant: ${text.slice(0, 300)}`;
	}
	return undefined;
}

async function pickThreadTitleModel(
	models: ThreadModels,
	preferred: ModelChoice | null,
	signal: AbortSignal,
): Promise<ThreadModel | undefined> {
	const load = async (provider?: string) => {
		try {
			return await models.getAvailable(provider, { signal });
		} catch {
			return undefined;
		}
	};
	let candidates = preferred ? await load(preferred.provider) : await load();
	if (!candidates || candidates.length === 0) candidates = await load();
	if (!candidates || candidates.length === 0) {
		const loaded = models.getModels();
		if (loaded.length === 0) return undefined;
		candidates = loaded;
	}
	if (preferred) {
		const own = candidates.find((m) => m.provider === preferred.provider && m.id === preferred.model);
		if (own) return own;
	}
	const roomy = candidates.filter((m) => (m.contextWindow ?? 32_000) >= 16_000);
	const pool = roomy.length > 0 ? roomy : candidates;
	let best: ThreadModel | undefined;
	let bestCost = Number.POSITIVE_INFINITY;
	for (const model of pool) {
		const cost = model.cost ? model.cost.input + model.cost.output : Number.POSITIVE_INFINITY;
		if (best === undefined || cost < bestCost) {
			best = model;
			bestCost = cost;
		}
	}
	return best;
}

function cleanAiTitle(raw: string): string {
	const first =
		raw
			.split(/\r?\n/)
			.map((line) => line.trim())
			.find((line) => line !== "") ?? "";
	return first
		.replace(/^#{1,6}\s+/, "")
		.replace(/^(?:title|标题)\s*[:：]\s*/i, "")
		.replace(/^[`"“”'「『《]+|[`"“”'」』》.。!！]+$/g, "")
		.trim()
		.slice(0, 60);
}

function caller(ctx: Ctx<PiRoamPrincipal>): Thread["by"] {
	if (ctx.principal?.kind !== "person")
		throw forbidden("threads: people only", { message: messages.message("peopleOnly") });
	return { person: ctx.principal.person, name: ctx.principal.name };
}

async function rowOf(tx: Tx, conversation: ConversationKey): Promise<Row> {
	const row = (await tx.doc(ThreadsDoc)).threads.find((each) => each.conversation === conversation);
	if (row === undefined) throw invalid("args", "threads: no such thread", { message: messages.message("noThread") });
	return row;
}

/** Builds message text and mention offsets from `SendPart[]` (matches `sessions/agent-conversation.ts`). */
function buildSaidFromParts(parts: readonly SendPart[]): { text: string; mentions: PlacedMention[] } {
	let text = "";
	const mentions: PlacedMention[] = [];
	for (const part of parts) {
		if (typeof part === "string") text += part;
		else {
			const mention = part as MentionPart;
			const words = `@${mention.label}`;
			mentions.push({
				type: mention.type,
				subject: mention.subject,
				label: mention.label,
				at: text.length,
				end: text.length + words.length,
			});
			text += words;
		}
	}
	return { text, mentions };
}

/** The latest finished assistant answer in `conversation`, ignoring turns whose tool calls follow. */
async function latestAnswer(tx: Tx, conversation: ConversationId) {
	const query = { conversationId: conversation, order: "descending" } as const;
	let page = await tx.scanEntries(query, 200);
	for (;;) {
		for (const { id, kind, model } of page.items) {
			const message = model?.[0];
			if (kind !== "pi.assistant" || message?.role !== "assistant") continue;
			if (message.content.some((part) => part.type === "toolCall")) continue;
			return { id, timestamp: message.timestamp as EpochMs };
		}
		if (page.next === undefined)
			throw invalid("args", "threads: no finished answer yet", { message: messages.message("noAnswerYet") });
		page = await tx.scanEntries(query, 200, page.next);
	}
}

/** The answer of `conversation` given at `time`: a message that ended its turn, never one whose calls follow. */
async function answerAt(tx: Tx, conversation: ConversationId, time: number) {
	const query = { conversationId: conversation, order: "descending" } as const;
	let page = await tx.scanEntries(query, 200);
	for (;;) {
		for (const { id, kind, model } of page.items) {
			const message = model?.[0];
			if (kind !== "pi.assistant" || message?.role !== "assistant" || message.timestamp !== time) continue;
			if (message.content.some((part) => part.type === "toolCall")) continue;
			return { id, text: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") };
		}
		if (page.next === undefined)
			throw invalid("args", "threads: no such answer", { message: messages.message("noAnswer") });
		page = await tx.scanEntries(query, 200, page.next);
	}
}

function choiceOf(
	model: { readonly provider: string; readonly modelId: string } | undefined,
	thinking: string | undefined,
): ModelChoice | null {
	if (model === undefined) return null;
	// The harness configures a model by its provider's and its own id (`plugins/harness/settings.ts`), so they read back.
	return { provider: model.provider, model: model.modelId, thinking: thinking ?? "off" } as ModelChoice;
}
