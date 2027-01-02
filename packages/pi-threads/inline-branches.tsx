// Direction 3: Inline Branch Strip rendered right below main-chat answers that have forked side threads.
// Zero full-screen mode switch: scan titles + lazy live 2-line reply previews right in chat, click any card to
// open that exact side thread immediately in the native right pane (with active card highlight synced live).
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSessionSide, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Thread } from "./contract.ts";
import styles from "./inline-branches.module.css";
import { messages } from "./messages.ts";
import { ActiveThread } from "./own.web.ts";
import { useOffered } from "./shared/model-names.ts";

const VIEW_READ = ["view"] as const;
const INITIAL_VISIBLE_CAP = 4;
const IMAGE_TOKEN_RE = /@\S+\.(?:png|jpe?g|gif|webp|bmp)\b/gi;

// Module-level preview cache so scrolling up/down a long main chat never refetches snippets.
const snippetCache = new Map<string, string>();

type EntryLike = {
	readonly model?: readonly {
		readonly role?: string;
		readonly content?: readonly { readonly type?: string; readonly text?: string }[];
	}[];
};

function cleanSnippet(raw: string): string {
	return raw
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/<br\s*\/?>/gi, " ")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/[#>*_`~|]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 150);
}

function extractLatestReply(items: readonly EntryLike[]): string {
	for (const entry of items) {
		if (!Array.isArray(entry.model)) continue;
		for (let i = entry.model.length - 1; i >= 0; i -= 1) {
			const msg = entry.model[i];
			if (!msg || typeof msg !== "object" || (msg.role !== "assistant" && msg.role !== "user")) continue;
			const raw = Array.isArray(msg.content)
				? msg.content
						.filter((p) => p?.type === "text" && typeof p.text === "string")
						.map((p) => p.text ?? "")
						.join(" ")
				: "";
			const cleaned = cleanSnippet(raw);
			if (cleaned) return cleaned;
		}
	}
	return "";
}

function formatThreadTitle(raw: string, imageFallback: string): { readonly hasImage: boolean; readonly text: string } {
	const trimmed = raw.trim();
	const hasImage = IMAGE_TOKEN_RE.test(trimmed);
	IMAGE_TOKEN_RE.lastIndex = 0;
	if (!hasImage) return { hasImage: false, text: trimmed };
	const cleaned = trimmed.replace(IMAGE_TOKEN_RE, "").replace(/\s{2,}/g, " ").replace(/^[,，、\s]+/, "").trim();
	return { hasImage: true, text: cleaned || imageFallback };
}

const InlineBranchCard = memo(function InlineBranchCard({
	session,
	thread,
	active,
	modelName,
	onOpen,
}: {
	readonly session: SessionId;
	readonly thread: Thread;
	readonly active: boolean;
	readonly modelName: string | undefined;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	const cacheKey = `${session}:${thread.conversation}`;
	const [inView, setInView] = useState(() => snippetCache.has(cacheKey));
	const [snippet, setSnippet] = useState<string>(() => snippetCache.get(cacheKey) ?? "");
	const [done, setDone] = useState<boolean>(() => snippetCache.has(cacheKey));
	const cardRef = useRef<HTMLButtonElement>(null);
	const fetchedForRef = useRef(snippetCache.has(cacheKey) ? cacheKey : "");

	// Lazily load latest reply only once card approaches the viewport (zero off-screen RPCs).
	useEffect(() => {
		if (inView) return;
		const el = cardRef.current;
		if (!el || typeof IntersectionObserver === "undefined") {
			setInView(true);
			return;
		}
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					setInView(true);
					io.disconnect();
				}
			},
			{ rootMargin: "240px" },
		);
		io.observe(el);
		return () => io.disconnect();
	}, [inView]);

	// Keep the hold alive until the read completes, then release it cleanly once cached.
	const wantHold = inView && !done;
	const hold = useHeld(
		AgentConversation,
		wantHold ? { session, conversation: thread.conversation } : undefined,
		VIEW_READ,
	);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const action = useAction(reader);

	useEffect(() => {
		if (!wantHold || !reader || fetchedForRef.current === cacheKey) return;
		fetchedForRef.current = cacheKey;
		let cancelled = false;
		void action.overlap((ctx) => reader.entries({ order: "descending", limit: 16 }, ctx)).then((res) => {
			if (cancelled) return;
			if (res.kind === "done") {
				const found = extractLatestReply(res.value.items as readonly EntryLike[]);
				snippetCache.set(cacheKey, found);
				if (found) setSnippet(found);
			}
			setDone(true);
		});
		return () => {
			cancelled = true;
		};
	}, [wantHold, reader, action.overlap, cacheKey]);

	const { hasImage, text: displayTitle } = formatThreadTitle(thread.title || t("untitled"), t("inlineImageTitle"));
	const dotClass = thread.busy ? styles.dotBusy : thread.closed ? styles.dotClosed : styles.dotOpen;

	return (
		<button
			aria-current={active ? "true" : undefined}
			className={`${styles.card} ${active ? styles.cardActive : ""} ${thread.closed ? styles.cardClosed : ""}`}
			data-threads-inline-card={thread.conversation}
			onClick={onOpen}
			ref={cardRef}
			title={thread.title}
			type="button"
		>
			<div className={styles.cardTop}>
				<span aria-hidden="true" className={`${styles.dot} ${dotClass}`} />
				{hasImage ? <span className={styles.imgTag}>{t("inlineImageBadge")}</span> : null}
				<span className={styles.cardTitle}>{displayTitle}</span>
			</div>
			<div className={`${styles.cardPreview} ${snippet ? "" : styles.cardPreviewMuted}`}>
				{thread.busy && !snippet ? t("replying") : snippet || t("startedBy", thread.by.name)}
			</div>
			<div className={styles.cardFoot}>
				<span className={styles.footMeta}>
					{thread.busy ? t("replying") : thread.closed ? t("closedOnes") : (modelName ?? thread.by.name)}
				</span>
				<TimeAgo at={thread.startedAt} />
				{active ? (
					<span className={styles.viewingTag}>{t("inlineViewing")}</span>
				) : (
					<span aria-hidden="true" className={styles.openCue}>
						{t("inlineOpenCue")}
					</span>
				)}
			</div>
		</button>
	);
});

export function InlineBranchStrip({
	session,
	threads,
	canSend,
	starting,
	onOpen,
	onStart,
	onCollapse,
}: {
	readonly session: SessionId;
	readonly threads: readonly Thread[];
	readonly canSend: boolean;
	readonly starting: boolean;
	readonly onOpen: (conversation: ConversationKey) => void;
	readonly onStart: () => void;
	readonly onCollapse: () => void;
}) {
	const { t } = useMessages(messages);
	const area = useSessionSide()?.area ?? "";
	const [activeThread] = usePageSlot(ActiveThread, area);
	const { infoOf } = useOffered(session);
	const [hideClosed, setHideClosed] = useState(false);
	const [showAll, setShowAll] = useState(false);

	const ordered = useMemo(() => {
		// Open & busy threads first, newest first; closed at the end.
		return [...threads].sort((a, b) => {
			if (a.busy !== b.busy) return a.busy ? -1 : 1;
			if (a.closed !== b.closed) return a.closed ? 1 : -1;
			return b.startedAt - a.startedAt;
		});
	}, [threads]);

	const closedCount = ordered.filter((th) => th.closed).length;
	const openCount = ordered.length - closedCount;
	const busyCount = ordered.filter((th) => th.busy).length;
	const filtered = hideClosed && openCount > 0 ? ordered.filter((th) => !th.closed) : ordered;
	const visible = showAll || filtered.length <= INITIAL_VISIBLE_CAP ? filtered : filtered.slice(0, INITIAL_VISIBLE_CAP);
	const hiddenCount = filtered.length - visible.length;

	const gridClass =
		visible.length === 1 ? styles.gridOne : visible.length === 2 ? styles.gridTwo : styles.gridMany;

	return (
		<section aria-label={t("threads")} className={styles.strip} data-threads-inline-strip="">
			<div className={styles.header}>
				<span aria-hidden="true" className={styles.stem}>
					↳
				</span>
				<span className={styles.summary}>{t("count", ordered.length)}</span>
				{busyCount > 0 ? (
					<span className={styles.busyBadge}>
						<WorkingMark working />
						<span>{t("inlineBusyCount", busyCount)}</span>
					</span>
				) : null}
				<span className={styles.spacer} />
				{closedCount > 0 && openCount > 0 ? (
					<button
						className={styles.headBtn}
						onClick={() => setHideClosed((v) => !v)}
						type="button"
					>
						{hideClosed ? t("inlineShowClosed", closedCount) : t("inlineHideClosed", closedCount)}
					</button>
				) : null}
				{canSend ? (
					<button
						className={`${styles.headBtn} ${styles.headBtnPrimary}`}
						data-threads-inline-add=""
						disabled={starting}
						onClick={onStart}
						type="button"
					>
						+ {t("inlineAddOne")}
					</button>
				) : null}
				<button
					aria-label={t("inlineFold")}
					className={styles.headBtn}
					data-threads-inline-fold=""
					onClick={onCollapse}
					title={t("inlineFold")}
					type="button"
				>
					▴
				</button>
			</div>

			<div className={`${styles.grid} ${gridClass}`}>
				{visible.map((thread) => {
					const modelName = thread.model
						? (infoOf(thread.model.provider, thread.model.model)?.name ?? thread.model.model)
						: undefined;
					return (
						<InlineBranchCard
							active={activeThread === thread.conversation}
							key={thread.conversation}
							modelName={modelName}
							onOpen={() => onOpen(thread.conversation)}
							session={session}
							thread={thread}
						/>
					);
				})}
			</div>

			{hiddenCount > 0 ? (
				<button
					className={styles.moreBtn}
					data-threads-inline-more=""
					onClick={() => setShowAll(true)}
					type="button"
				>
					{t("inlineShowMore", hiddenCount)}
				</button>
			) : null}
		</section>
	);
}
