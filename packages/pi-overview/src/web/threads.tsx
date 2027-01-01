// Shows `ultimate.threads` (/side & /btw side conversations) inside the Overview card, right alongside Subagents.
// Self-contained contract mirror so `pi-overview` keeps working gracefully when `ultimate.threads` is turned off.

import {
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
import {
	ChevronRightIcon,
	DockToRightIcon,
	ExpandMoreIcon,
	ForumIcon,
	plugin,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { messages } from "../messages.ts";
import { useCard } from "./context.ts";
import styles from "./overview.module.css";
import { Row } from "./ui.tsx";

const threadsPlugin = plugin("ultimate.threads");
const AnswerTime = int<EpochMs>({ min: 1 });
const NOTE_MAX = 20_000;
const TITLE_MAX = 200;

const ThreadSchema = obj({
	conversation: ConversationKey,
	answer: AnswerTime,
	title: str(),
	by: obj({ person: PersonId, name: str() }),
	startedAt: EpochMs,
	closed: bool(),
	model: union([ModelChoice, nul()]),
	busy: bool(),
});
type Thread = Static<typeof ThreadSchema>;

const ThreadsRemote = threadsPlugin.remote("threads", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		threads: arr(ThreadSchema),
	},
	methods: {
		start: method(obj({ answer: AnswerTime }), obj({ conversation: ConversationKey })),
		startLatest: method(
			obj({
				prompt: opt(str({ max: NOTE_MAX })),
				parts: opt(arr(SendPart, { max: 1_000 })),
				requestId: opt(str({ min: 1, max: 100 })),
			}),
			obj({ conversation: ConversationKey }),
		),
		rename: method(obj({ conversation: ConversationKey, title: str({ min: 1, max: TITLE_MAX }) })),
		followModel: method(obj({ conversation: ConversationKey })),
		bring: method(
			obj({
				conversation: ConversationKey,
				answer: opt(AnswerTime),
				note: str({ max: NOTE_MAX }),
				requestId: str({ min: 1, max: 100 }),
			}),
		),
		close: method(obj({ conversation: ConversationKey, closed: bool() })),
		resolve: method(obj({ conversation: ConversationKey }), obj({ conversation: ConversationKey })),
	},
	ticks: {
		read: { gives: ["threads", "resolve"] },
		send: { gives: ["start", "startLatest", "rename", "bring"] },
		configure: { gives: ["followModel"] },
		archive: { gives: ["close"] },
	},
});

const ThreadsPane = threadsPlugin.sidePart<ConversationKey | undefined>("pane");
const READ = ["threads"] as const;

export function SideThreads() {
	const { of } = useCard();
	return of.kind === "session" ? <SessionSideThreads session={of.session} /> : null;
}

function SessionSideThreads({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const hold = useHeld(ThreadsRemote, { session }, READ);
	const [showClosed, setShowClosed] = useState(false);

	if (hold.kind !== "ready") return null;
	const all = hold.held.data.threads;
	if (all.length === 0) return null;

	const open = all.filter((thread) => !thread.closed);
	const closed = all.filter((thread) => thread.closed);
	const busyCount = open.filter((thread) => thread.busy).length;

	const row = (thread: Thread) => (
		<Row
			icon={<span className={styles.dot} data-state={thread.busy ? "running" : thread.closed ? "idle" : "ok"} />}
			key={thread.conversation}
			onPress={side === undefined ? undefined : () => side.open(ThreadsPane, thread.conversation)}
			trailing={
				<span className={styles.hint}>
					{thread.busy ? t("sideThreadReplying") : thread.closed ? t("sideThreadClosed") : null}
				</span>
			}
		>
			{thread.title.trim() || t("sideThreadUntitled")}
		</Row>
	);

	return (
		<>
			<div className={styles.heading}>
				<span>
					{busyCount > 0 ? t("sideThreadsRunning", busyCount) : t("sideThreadsCount", open.length)}
				</span>
				{side === undefined ? null : (
					<button
						aria-label={t("openPanel")}
						className={styles.small}
						onClick={() => side.open(ThreadsPane, undefined)}
						title={t("openPanel")}
						type="button"
					>
						<DockToRightIcon />
					</button>
				)}
			</div>
			{open.map(row)}
			{closed.length === 0 ? null : (
				<Row
					icon={<ForumIcon />}
					onPress={() => setShowClosed(!showClosed)}
					trailing={
						<span className={styles.count}>
							{closed.length}
							{showClosed ? <ExpandMoreIcon /> : <ChevronRightIcon />}
						</span>
					}
				>
					{t("sideThreadsClosed")}
				</Row>
			)}
			{showClosed ? <div className={styles.list}>{closed.map(row)}</div> : null}
		</>
	);
}
