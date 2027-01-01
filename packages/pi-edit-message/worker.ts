// The plugin on a session's worker: editing a person's message in the main conversation.
// - prompts indexes the person's messages by timestamp and entry for the page's message rows.
// - edit restores workspace files to that message's checkpoint, forks the conversation just before the message,
//   makes the fork main, and sends the edited words as a fresh person input so work continues from there.
// Needs Configure on the session's agent thing, and makes the new branch the session's main conversation.

import {
	bool,
	ChordError,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	type FacetHost,
	forbidden,
	int,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	ConversationKey as ConversationKeySchema,
	conversationId,
	conversationKey,
	type ExpandedInput,
	type ExpandedMention,
	inputAuthor,
	type SentMention,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type Conversation,
	type Cursor,
	type EntryId,
	type EntryRecord,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CheckpointsStore, checkpointsExtension, restoreFiles, serveCheckpoints } from "./checkpoints.ts";
import { type EditChoice, EditMessage, type EditResult, type PromptRow } from "./contract.ts";
import { messages } from "./messages.ts";
import { editMessagePlugin } from "./plugin.ts";

/** The most person messages the transcript index lists. */
const PROMPTS_MAX = 100;

/** Self-contained mirror of `ultimate.threads`'s worker-local bridge for editing messages inside side threads. */
const ThreadControl = plugin("ultimate.threads").local("thread-control", {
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

/** Serves `EditMessage` on the session's worker. */
export function serveEditMessage(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		EditMessage,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const checkpoints = self.get(CheckpointsStore, {});
			const session = self.registry(WorkerRuntime).value.session;

			/** Resolves whether `conversation` is main or a `ultimate.threads` side thread. */
			const openedTarget = async (
				ctx: Context,
			): Promise<{
				readonly open: OpenHarness;
				readonly isMain: boolean;
				readonly startEntry: number;
			}> => {
				const open = (await until(harness, (value) => value !== undefined, ctx))!;
				if (open.closing) throw ended();
				await open.ready(ctx);
				const known = await until(settings, (value) => value !== undefined && (value === null || value.known), ctx);
				if (known === undefined || known === null || !known.known) throw ended();
				if (known.ended) throw ended();
				if (known.main === conversation) return { open, isMain: true, startEntry: 0 };
				try {
					const tc = await ctx.get(ThreadControl, {});
					const info = await tc.info({ conversation }, ctx);
					if (info.isThread) return { open, isMain: false, startEntry: info.startEntry };
				} catch {
					// `ultimate.threads` is not enabled on this worker.
				}
				throw invalid("args", "syzygy.edit-message: only the main conversation or a side thread can be edited", {
					message: messages.message("mainOnly"),
				});
			};

			/** The target conversation on the open harness. */
			const targetConversation = async (open: OpenHarness, ctx: Context): Promise<Conversation> => {
				const old = await open.durable.conversation(conversationId(conversation), ctx);
				if (old === undefined)
					throw invalid("args", "syzygy.edit-message: no such conversation", {
						message: messages.message("noConversation"),
					});
				return old;
			};

			/** Forks the conversation at `at` (inclusive; `undefined`: empty) and points main or the thread at the fork. */
			const branch = async (
				open: OpenHarness,
				old: Conversation,
				at: EntryId | undefined,
				isMain: boolean,
				ctx: Context,
			): Promise<{ readonly key: ConversationKey; readonly conversation: Conversation }> => {
				const next =
					at === undefined
						? await open.durable.createConversation({ ownership: { kind: "ownerless" } }, ctx)
						: await old.fork(at, { ownership: { kind: "ownerless" } }, ctx);
				const key = conversationKey(next.id);
				if (isMain) {
					const objects = open.objects;
					if (objects === undefined)
						throw new ChordError({ code: "unavailable", message: "syzygy.edit-message: the session is not ready" });
					const agent = withTicks(objects.agent, "configure");
					if (agent === undefined) throw forbidden("syzygy.edit-message: may not change the main conversation");
					await agent.setMain({ conversation: key }, ctx);
				} else {
					const tc = await ctx.get(ThreadControl, {});
					const replaced = await tc.replace({ conversation, next: key }, ctx);
					if (!replaced.replaced)
						throw new ChordError({ code: "unavailable", message: "syzygy.edit-message: thread no longer exists" });
				}
				return { key, conversation: next };
			};

			return {
				prompts: async (_args, ctx): Promise<PromptRow[]> => {
					personOf(ctx);
					const { open, startEntry } = await openedTarget(ctx);
					const old = await targetConversation(open, ctx);
					return listPrompts(old, startEntry, ctx);
				},
				edit: async (choice: EditChoice, ctx): Promise<EditResult> => {
					const principal = personOf(ctx);
					const { open, isMain, startEntry } = await openedTarget(ctx);
					const old = await targetConversation(open, ctx);
					const last = await chosenPersonEntry(old, choice.entry, ctx);
					if (last === undefined || (!isMain && last.id <= startEntry)) throw nothingToEdit();
					await old.abort(ctx);
					await restoreFiles(checkpoints, open, session, last.id, ctx);
					const before = await previousEntry(old, last.id, ctx);
					const { key } = await branch(open, old, before?.id, isMain, ctx);
					const preserved = rebuildMentions(last, choice.text);
					await open.ready(ctx);
					await open.submit(
						key,
						{
							text: preserved?.text ?? choice.text,
							requestId: uuidv7(),
							author: { kind: "person", person: principal.person, name: principal.name },
							whenBusy: "steer",
							...(preserved === undefined ? {} : { mentions: async () => preserved }),
						},
						ctx,
					);
					return { conversation: key };
				},
			};
		},
		{ admit: admitBySessionAccess(EditMessage) },
	);
}

/**
 * Rebuilds `ExpandedInput` from the original person entry so attached images and mentions
 * survive message editing with their original expansion blocks intact.
 */
function rebuildMentions(entry: EntryRecord, editedText: string): ExpandedInput | undefined {
	const data = entry.data as { readonly mentions?: readonly SentMention[] } | undefined;
	const stored = Array.isArray(data?.mentions) ? data.mentions : [];
	if (stored.length === 0) return undefined;
	const message = entry.model?.[0] as { readonly content?: readonly unknown[] } | undefined;
	const parts = Array.isArray(message?.content) ? message.content : [];
	const totalBlocks = stored.reduce((sum, item) => sum + (item.blocks ?? 0), 0);
	const tail = totalBlocks > 0 && parts.length >= totalBlocks ? parts.slice(parts.length - totalBlocks) : [];

	let text = editedText;
	let cursor = 0;
	let offset = 0;
	const mentions: ExpandedMention[] = [];
	for (const item of stored) {
		const count = item.blocks ?? 0;
		const content = tail.slice(offset, offset + count) as ExpandedMention["content"];
		offset += count;
		const needle = item.label ? `@${item.label}` : "";
		let at = -1;
		let end = -1;
		if (needle !== "") {
			const found = text.indexOf(needle, cursor);
			if (found !== -1) {
				at = found;
				end = found + needle.length;
				cursor = end;
			}
		}
		if (at === -1) {
			const prefix = needle !== "" ? `${needle} ` : "";
			if (prefix !== "") {
				const shift = prefix.length;
				for (let i = 0; i < mentions.length; i++) {
					const prev = mentions[i]!;
					mentions[i] = { ...prev, mention: { ...prev.mention, at: prev.mention.at + shift, end: prev.mention.end + shift } };
				}
				text = `${prefix}${text}`;
				at = 0;
				end = needle.length;
				cursor += shift;
			} else {
				at = 0;
				end = 0;
			}
		}
		mentions.push({
			mention: {
				type: item.type,
				subject: item.subject,
				label: item.label,
				at,
				end,
				outcome: item.outcome,
			},
			content,
		});
	}
	return { text, mentions };
}

/** The chosen person's input entry `entry`. */
async function chosenPersonEntry(old: Conversation, entry: number, ctx: Context): Promise<EntryRecord | undefined> {
	const page = await old.entries({ minEntryId: entry as EntryId, maxEntryId: entry as EntryId }, 1, undefined, ctx);
	const found = page.items[0];
	return found !== undefined && inputAuthor(found)?.kind === "person" ? found : undefined;
}

/** The person's messages in the conversation, newest first, indexed by timestamp and entry. */
async function listPrompts(old: Conversation, minExclusiveEntry: number, ctx: Context): Promise<PromptRow[]> {
	const rows: PromptRow[] = [];
	let cursor: Cursor | undefined;
	while (rows.length < PROMPTS_MAX) {
		const page = await old.entries({ order: "descending" }, 100, cursor, ctx);
		for (const entry of page.items) {
			if (entry.id <= minExclusiveEntry) return rows;
			if (inputAuthor(entry)?.kind !== "person") continue;
			const at = timestampOf(entry);
			rows.push({ entry: entry.id, ...(at === undefined ? {} : { at }) });
			if (rows.length >= PROMPTS_MAX) break;
		}
		if (page.next === undefined) break;
		cursor = page.next;
	}
	return rows;
}

/** The entry's model message time in milliseconds, when it has one. */
function timestampOf(entry: EntryRecord): number | undefined {
	const message = entry.model?.[0] as { readonly timestamp?: unknown } | undefined;
	return typeof message?.timestamp === "number" && Number.isFinite(message.timestamp) && message.timestamp >= 0
		? Math.round(message.timestamp)
		: undefined;
}

/** The visible entry just before `id`, if any. */
async function previousEntry(old: Conversation, id: EntryId, ctx: Context): Promise<EntryRecord | undefined> {
	if (id <= 1) return undefined;
	return (await old.entries({ maxEntryId: (id - 1) as EntryId, order: "descending" }, 1, undefined, ctx)).items[0];
}

/** The calling person, refused for anyone else: editing is a person's action. */
function personOf(ctx: Ctx<PiRoamPrincipal>): Extract<PiRoamPrincipal, { readonly kind: "person" }> {
	const principal = ctx.principal;
	if (principal?.kind !== "person") throw forbidden("syzygy.edit-message: only a signed-in person may edit");
	return principal;
}

/** The session's work ended (archived or removed). */
function ended(): ChordError {
	return new ChordError({
		code: "unavailable",
		message: "syzygy.edit-message: the session has ended",
		details: { message: messages.message("ended") },
	});
}

/** No message by a person with that entry. */
function nothingToEdit(): ChordError {
	return invalid("args", "syzygy.edit-message: nothing to edit", {
		message: messages.message("nothingToEdit"),
	});
}

export default defineFacet((host) => {
	serveCheckpoints(host);
	serveEditMessage(host);
	contribute(host, editMessagePlugin.id("checkpoint-hook"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		const store = part.get(CheckpointsStore, {});
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		part.contribute(HarnessPlugins, [
			checkpointsExtension({ store, harness, settings, session: runtime.value.session }),
		]);
	});
});
