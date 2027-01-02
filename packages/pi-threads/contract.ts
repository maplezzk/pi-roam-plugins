// A session's threads as the page sees them, served on the session's worker. A thread is a fork of the main
// conversation; people read and talk to it through Pi Roam's own `AgentConversation`.
import {
	agentTool,
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	PersonId,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { threadsPlugin } from "./plugin.ts";

const TITLE_MAX = 200;
export const NOTE_MAX = 20_000;

/** What a thread's agent leaves the main conversation a note with. */
export const NOTE_TOOL = agentTool(threadsPlugin.name, "note");

/** An answer is named by its time, all that the page is told of it. */
const AnswerTime = int<EpochMs>({ min: 1 });

export const Thread = obj({
	conversation: ConversationKey,
	/** The main conversation's answer it was started from. */
	answer: AnswerTime,
	/** Empty until its first message names it. */
	title: str(),
	by: obj({ person: PersonId, name: str() }),
	startedAt: EpochMs,
	closed: bool(),
	model: union([ModelChoice, nul()]),
	busy: bool(),
});
export type Thread = Static<typeof Thread>;

export const AnchorImage = obj({
	machine: str(),
	path: str(),
	label: str(),
});
export type AnchorImage = Static<typeof AnchorImage>;

export const AnchorPreview = obj({
	answer: AnswerTime,
	/** Committed EntryId of the main conversation's answer at this fork point (for instant native reveal). */
	entry: opt(int({ min: 0 })),
	/** Closest preceding user prompt (raw Markdown in full, empty if unavailable). */
	question: str(),
	/** The assistant reply at this fork point (raw Markdown in full, empty if unavailable). */
	reply: str(),
	/** Uploaded image mentions attached to the preceding user prompt. */
	images: opt(arr(AnchorImage)),
});
export type AnchorPreview = Static<typeof AnchorPreview>;

export const Threads = threadsPlugin.remote("threads", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		/** Newest first. */
		threads: arr(Thread),
	},
	methods: {
		/** Forks the main conversation after `answer`; the caller's thread from there nobody wrote in yet is given again. */
		start: method(obj({ answer: AnswerTime }), obj({ conversation: ConversationKey })),
		/** Forks the main conversation after its latest finished answer, optionally sending `prompt` or `parts` (with mentions/images) immediately. */
		startLatest: method(
			obj({
				prompt: opt(str({ max: NOTE_MAX })),
				parts: opt(arr(SendPart, { max: 1_000 })),
				requestId: opt(str({ min: 1, max: 100 })),
			}),
			obj({ conversation: ConversationKey }),
		),
		rename: method(obj({ conversation: ConversationKey, title: str({ min: 1, max: TITLE_MAX }) })),
		/** Generates a concise title from this thread's conversation using the thread's or cheapest loaded model. */
		autoRename: method(obj({ conversation: ConversationKey }), obj({ title: str() })),
		/** Gives the thread the main conversation's model. */
		followModel: method(obj({ conversation: ConversationKey })),
		/** Sends the caller's `note`, the thread's `answer` or both to the main agent, as the caller's message. */
		bring: method(
			obj({
				conversation: ConversationKey,
				answer: opt(AnswerTime),
				note: str({ max: NOTE_MAX }),
				requestId: str({ min: 1, max: 100 }),
			}),
		),
		/** Closes the thread and stops what runs in it, or opens it again. */
		close: method(obj({ conversation: ConversationKey, closed: bool() })),
		/** Resolves a conversation key that was replaced by an in-thread message edit. */
		resolve: method(obj({ conversation: ConversationKey }), obj({ conversation: ConversationKey })),
		/** Reads concise user question + assistant reply previews for every fork anchor in this session directly from storage. */
		anchorPreviews: method(obj({}), obj({ previews: arr(AnchorPreview) })),
	},
	// Named as the session's agent thing names its ticks: `admitBySessionAccess` grants what the caller has there.
	ticks: {
		read: { gives: ["threads", "resolve", "anchorPreviews"] },
		send: { gives: ["start", "startLatest", "rename", "autoRename", "bring"] },
		configure: { gives: ["followModel"] },
		archive: { gives: ["close"] },
	},
});

/** Where a thread starts in its own transcript, and what its agent is told about it. */
export const ThreadStart = threadsPlugin.entry<{ readonly by: string }>("start");

export type BroughtData = {
	readonly conversation: ConversationKey;
	readonly title: string;
	readonly note: string;
	/** Empty for a note alone. */
	readonly answer: string;
};
/** What a person sent from a thread, in the main conversation. */
export const Brought = threadsPlugin.entry<BroughtData>("brought");

export type NoteData = { readonly conversation: ConversationKey; readonly title: string; readonly text: string };
/** What a thread's agent left the main conversation: a kind of its own, as it starts no run and asks for nothing (`../crew/asker.ts`). */
export const ThreadNote = threadsPlugin.entry<NoteData>("note");
