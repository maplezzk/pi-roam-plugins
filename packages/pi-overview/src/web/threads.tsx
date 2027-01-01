// Shows `ultimate.threads` (/side & /btw side conversations) inside the Overview card, right alongside Subagents.
// Supports right-click context menu for Open, Rename (inline), AI rename, and Close/Reopen.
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
	ArchiveIcon,
	AutoAwesomeIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseSmallIcon,
	createPortal,
	DockToRightIcon,
	EditIcon,
	ExpandMoreIcon,
	ForumIcon,
	OpenInNewIcon,
	plugin,
	SearchIcon,
	UnarchiveIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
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
		autoRename: method(obj({ conversation: ConversationKey }), obj({ title: str() })),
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
		send: { gives: ["start", "startLatest", "rename", "autoRename", "bring"] },
		configure: { gives: ["followModel"] },
		archive: { gives: ["close"] },
	},
});

const ThreadsPane = threadsPlugin.sidePart<ConversationKey | undefined>("pane");
const READ = ["threads"] as const;
const PAGE_SIZE = 10;

type ContextMenuState = {
	readonly thread: Thread;
	readonly x: number;
	readonly y: number;
};

export function SideThreads() {
	const { of } = useCard();
	return of.kind === "session" ? <SessionSideThreads session={of.session} /> : null;
}

function SessionSideThreads({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const hold = useHeld(ThreadsRemote, { session }, READ);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [showClosed, setShowClosed] = useState(false);
	const [menu, setMenu] = useState<ContextMenuState>();
	const [editing, setEditing] = useState<ConversationKey>();
	const [draft, setDraft] = useState("");
	const [aiNaming, setAiNaming] = useState<ConversationKey>();
	const [error, setError] = useState<string>();
	const [openConversation, setOpenConversation] = useState<string>();
	const [query, setQuery] = useState("");
	const [searchOpen, setSearchOpen] = useState(false);
	const [page, setPage] = useState(0);
	const [closedPage, setClosedPage] = useState(0);
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const selector = `[data-threads-thread][data-transcript-session="${CSS.escape(session)}"]`;
		let raf: number | undefined;
		const read = () => {
			raf = undefined;
			const nodes = document.querySelectorAll<HTMLElement>(selector);
			let found: string | undefined;
			for (const node of nodes) {
				if (node.getClientRects().length > 0 && node.closest('[aria-hidden="true"], [hidden]') === null) {
					found = node.dataset.threadsThread;
					break;
				}
			}
			setOpenConversation((prev) => (prev === found ? prev : found));
		};
		const schedule = () => {
			if (raf === undefined) raf = requestAnimationFrame(read);
		};
		read();
		const observer = new MutationObserver(schedule);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["hidden", "style", "aria-hidden", "data-active", "data-selected", "data-threads-thread"],
		});
		window.addEventListener("resize", schedule);
		return () => {
			if (raf !== undefined) cancelAnimationFrame(raf);
			observer.disconnect();
			window.removeEventListener("resize", schedule);
		};
	}, [session]);

	useEffect(() => {
		if (menu === undefined) return;
		const close = (event: Event) => {
			if (
				event instanceof KeyboardEvent
					? event.key !== "Escape"
					: (event.target as Element).closest("[data-overview-thread-menu]")
			)
				return;
			setMenu(undefined);
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, [menu]);

	if (hold.kind !== "ready") return null;
	const all = hold.held.data.threads;
	if (all.length === 0) return null;

	const { send, archive } = hold.held.can;
	const open = all.filter((thread) => !thread.closed);
	const closed = all.filter((thread) => thread.closed);
	const busyCount = open.filter((thread) => thread.busy).length;
	const normalizedQuery = query.trim().toLowerCase();
	const matchesQuery = (thread: Thread) => {
		if (normalizedQuery === "") return true;
		const title = (thread.title.trim() || t("sideThreadUntitled")).toLowerCase();
		return title.includes(normalizedQuery);
	};
	const filteredOpen = open.filter(matchesQuery);
	const filteredClosed = closed.filter(matchesQuery);
	const openTotalPages = Math.max(1, Math.ceil(filteredOpen.length / PAGE_SIZE));
	const safePage = Math.min(page, openTotalPages - 1);
	const visibleOpen = filteredOpen.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
	const closedTotalPages = Math.max(1, Math.ceil(filteredClosed.length / PAGE_SIZE));
	const safeClosedPage = Math.min(closedPage, closedTotalPages - 1);
	const visibleClosed = filteredClosed.slice(safeClosedPage * PAGE_SIZE, (safeClosedPage + 1) * PAGE_SIZE);
	const showSearchBar = open.length > PAGE_SIZE || closed.length > PAGE_SIZE || searchOpen || query.length > 0;
	const closedExpanded = showClosed || (normalizedQuery !== "" && filteredClosed.length > 0);

	const startRename = (thread: Thread) => {
		setMenu(undefined);
		setError(undefined);
		setDraft(thread.title);
		setEditing(thread.conversation);
	};

	const commitRename = async (conversation: ConversationKey) => {
		const next = draft.trim();
		setEditing(undefined);
		if (next === "" || send === undefined) return;
		setError(undefined);
		const result = await action.run((ctx) => send.rename({ conversation, title: next }, ctx));
		if (result.kind === "failed") setError(result.error || t("sideThreadRenameFailed"));
	};

	const runAiRename = async (thread: Thread) => {
		setMenu(undefined);
		if (send === undefined || aiNaming !== undefined) return;
		setError(undefined);
		setAiNaming(thread.conversation);
		const result = await action.run((ctx) => send.autoRename({ conversation: thread.conversation }, ctx));
		setAiNaming(undefined);
		if (result.kind === "failed") setError(result.error || t("sideThreadRenameFailed"));
	};

	const toggleClosed = async (thread: Thread) => {
		setMenu(undefined);
		if (archive === undefined) return;
		setError(undefined);
		const result = await action.run((ctx) =>
			archive.close({ conversation: thread.conversation, closed: !thread.closed }, ctx),
		);
		if (result.kind === "failed") setError(result.error);
	};

	const row = (thread: Thread) => {
		const isEditing = editing === thread.conversation;
		const isNaming = aiNaming === thread.conversation;
		if (isEditing) {
			return (
				<InlineRenameRow
					draft={draft}
					key={thread.conversation}
					onCancel={() => setEditing(undefined)}
					onChange={setDraft}
					onCommit={() => void commitRename(thread.conversation)}
					placeholder={t("sideThreadRenamePlaceholder")}
				/>
			);
		}
		const active = isNaming || thread.busy;
		const isSelected = openConversation === thread.conversation;
		const statusLabel = isNaming ? t("sideThreadAiRenaming") : thread.busy ? t("sideThreadReplying") : undefined;
		return (
			<div
				className={styles.threadItem}
				data-active={isSelected ? "" : undefined}
				key={thread.conversation}
				onContextMenu={(event) => {
					event.preventDefault();
					event.stopPropagation();
					setMenu({ thread, x: event.clientX, y: event.clientY });
				}}
			>
				<Row
					onPress={
						side === undefined
							? undefined
							: () => {
									setOpenConversation(thread.conversation);
									side.open(ThreadsPane, thread.conversation);
								}
					}
					trailing={
						active ? (
							<span
								aria-label={statusLabel}
								className={styles.agySpinner}
								data-session-mark="working"
								role="img"
								title={statusLabel}
							>
								<span />
								<span />
								<span />
								<span />
							</span>
						) : thread.closed ? (
							<span className={styles.hint}>{t("sideThreadClosed")}</span>
						) : null
					}
				>
					{thread.title.trim() || t("sideThreadUntitled")}
				</Row>
			</div>
		);
	};

	return (
		<>
			<div className={styles.heading}>
				<span>
					{busyCount > 0 ? t("sideThreadsRunning", busyCount) : t("sideThreadsCount", open.length)}
				</span>
				<span className={styles.headingActions}>
					{open.length <= PAGE_SIZE && closed.length <= PAGE_SIZE ? (
						<button
							aria-label={t("sideThreadSearchToggle")}
							aria-pressed={showSearchBar}
							className={styles.small}
							data-overview-thread-search-toggle=""
							onClick={() => {
								if (showSearchBar && query === "") {
									setSearchOpen(false);
									return;
								}
								setSearchOpen(true);
								requestAnimationFrame(() => searchInputRef.current?.focus());
							}}
							title={t("sideThreadSearchToggle")}
							type="button"
						>
							<SearchIcon />
						</button>
					) : null}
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
				</span>
			</div>
			{showSearchBar ? (
				<div className={styles.threadSearch} data-overview-thread-search="">
					<span aria-hidden="true" className={styles.threadSearchIcon}>
						<SearchIcon />
					</span>
					<input
						aria-label={t("sideThreadSearchPlaceholder")}
						className={styles.threadSearchInput}
						data-overview-thread-search-input=""
						onChange={(event) => {
							setQuery(event.target.value);
							setPage(0);
							setClosedPage(0);
						}}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								if (query !== "") {
									event.preventDefault();
									setQuery("");
									setPage(0);
									setClosedPage(0);
								} else if (open.length <= PAGE_SIZE && closed.length <= PAGE_SIZE) {
									setSearchOpen(false);
								}
							}
						}}
						placeholder={t("sideThreadSearchPlaceholder")}
						ref={searchInputRef}
						type="search"
						value={query}
					/>
					{query === "" ? null : (
						<button
							aria-label={t("sideThreadSearchClear")}
							className={styles.threadSearchClear}
							data-overview-thread-search-clear=""
							onClick={() => {
								setQuery("");
								setPage(0);
								setClosedPage(0);
								searchInputRef.current?.focus();
							}}
							title={t("sideThreadSearchClear")}
							type="button"
						>
							<CloseSmallIcon />
						</button>
					)}
				</div>
			) : null}
			{error === undefined ? null : <p className={styles.threadError}>{error}</p>}
			{visibleOpen.length > 0 ? (
				visibleOpen.map(row)
			) : normalizedQuery !== "" ? (
				<p className={styles.threadEmpty} data-overview-thread-empty="">
					{t("sideThreadNoMatches")}
				</p>
			) : null}
			{openTotalPages > 1 ? (
				<ThreadPager
					kind="open"
					onPage={setPage}
					page={safePage}
					totalPages={openTotalPages}
				/>
			) : null}
			{filteredClosed.length === 0 ? null : (
				<Row
					icon={<ForumIcon />}
					onPress={() => setShowClosed(!closedExpanded)}
					trailing={
						<span className={styles.count}>
							{filteredClosed.length}
							{closedExpanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
						</span>
					}
				>
					{t("sideThreadsClosed")}
				</Row>
			)}
			{closedExpanded && filteredClosed.length > 0 ? (
				<div className={styles.list}>
					{visibleClosed.map(row)}
					{closedTotalPages > 1 ? (
						<ThreadPager
							kind="closed"
							onPage={setClosedPage}
							page={safeClosedPage}
							totalPages={closedTotalPages}
						/>
					) : null}
				</div>
			) : null}
			{menu === undefined
				? null
				: createPortal(
						<div
							className={styles.contextMenu}
							data-overview-thread-menu=""
							role="menu"
							style={{
								insetBlockStart: Math.max(8, Math.min(menu.y, window.innerHeight - 190)),
								insetInlineStart: Math.max(8, Math.min(menu.x, window.innerWidth - 210)),
							}}
						>
							{side === undefined ? null : (
								<button
									className={styles.contextMenuItem}
									onClick={() => {
										const target = menu.thread.conversation;
										setMenu(undefined);
										side.open(ThreadsPane, target);
									}}
									role="menuitem"
									type="button"
								>
									<OpenInNewIcon />
									<span>{t("sideThreadOpen")}</span>
								</button>
							)}
							{send === undefined ? null : (
								<>
									<button
										className={styles.contextMenuItem}
										onClick={() => startRename(menu.thread)}
										role="menuitem"
										type="button"
									>
										<EditIcon />
										<span>{t("sideThreadRename")}</span>
									</button>
									<button
										className={styles.contextMenuItem}
										disabled={aiNaming !== undefined}
										onClick={() => void runAiRename(menu.thread)}
										role="menuitem"
										type="button"
									>
										<AutoAwesomeIcon />
										<span>{t("sideThreadAiRename")}</span>
									</button>
								</>
							)}
							{archive === undefined ? null : (
								<button
									className={styles.contextMenuItem}
									onClick={() => void toggleClosed(menu.thread)}
									role="menuitem"
									type="button"
								>
									{menu.thread.closed ? <UnarchiveIcon /> : <ArchiveIcon />}
									<span>{menu.thread.closed ? t("sideThreadReopen") : t("sideThreadClose")}</span>
								</button>
							)}
						</div>,
						document.body,
					)}
		</>
	);
}

function ThreadPager({
	kind,
	page,
	totalPages,
	onPage,
}: {
	readonly kind: "open" | "closed";
	readonly page: number;
	readonly totalPages: number;
	readonly onPage: (next: number) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.threadPager} data-overview-thread-pager={kind}>
			<button
				aria-label={t("sideThreadPrevPage")}
				className={styles.threadPagerBtn}
				data-overview-thread-page-prev=""
				disabled={page <= 0}
				onClick={() => onPage(Math.max(0, page - 1))}
				title={t("sideThreadPrevPage")}
				type="button"
			>
				<ChevronLeftIcon />
			</button>
			<span className={styles.threadPagerText} data-overview-thread-page-text="">
				{page + 1} / {totalPages}
			</span>
			<button
				aria-label={t("sideThreadNextPage")}
				className={styles.threadPagerBtn}
				data-overview-thread-page-next=""
				disabled={page >= totalPages - 1}
				onClick={() => onPage(Math.min(totalPages - 1, page + 1))}
				title={t("sideThreadNextPage")}
				type="button"
			>
				<ChevronRightIcon />
			</button>
		</div>
	);
}

function InlineRenameRow({
	draft,
	placeholder,
	onChange,
	onCommit,
	onCancel,
}: {
	readonly draft: string;
	readonly placeholder: string;
	readonly onChange: (value: string) => void;
	readonly onCommit: () => void;
	readonly onCancel: () => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const el = inputRef.current;
		if (!el) return;
		el.focus();
		el.select();
	}, []);
	return (
		<div className={styles.inlineRenameWrap}>
			<input
				className={styles.inlineRename}
				onBlur={onCancel}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					if (event.isComposing || event.keyCode === 229) return;
					if (event.key === "Enter") {
						event.preventDefault();
						onCommit();
					} else if (event.key === "Escape") {
						event.preventDefault();
						onCancel();
					}
				}}
				placeholder={placeholder}
				ref={inputRef}
				type="text"
				value={draft}
			/>
		</div>
	);
}
