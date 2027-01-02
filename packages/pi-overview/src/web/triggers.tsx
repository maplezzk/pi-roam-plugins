// Whole-conversation summary of Distill compressions and Tool Supervisor blocks/issues inside the Overview card.

import { type Context, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { matchesSearch, useCard, useSearchQuery } from "./context.ts";
import styles from "./overview.module.css";
import { tokens } from "./session.tsx";

const NO_READ = [] as const;
const PAGE_LIMIT = 100;
const REFRESH_LIMIT = 40;
const MAX_PAGES = 15;
const MAX_RECENT = 12;

const DISTILL_TAIL_RE =
	/\n\n\[pi-distill:\s*(\d+)\s*->\s*(\d+)\s*chars\s*\(~(\d+)\s*tokens saved\)(?:\s*·\s*([^\]\n]+))?\]\s*$/;
const DISTILL_COMPACT_RE =
	/\n\n\[distilled:\s*(\d+(?:\.\d+)?[kM]?)→(\d+(?:\.\d+)?[kM]?)\s*chars(?:\s*·\s*full:\s*([^\]\n]+))?\]\s*$/;

function parseCompactCount(raw: string): number {
	if (raw.endsWith("M")) return Math.round(Number(raw.slice(0, -1)) * 1_000_000);
	if (raw.endsWith("k")) return Math.round(Number(raw.slice(0, -1)) * 1_000);
	return Number(raw);
}
const SUPERVISOR_BLOCKED_RE = /^pi-tool-supervisor rejected tool call:\n([\s\S]+)$/;
const SUPERVISOR_ISSUE_RE = /\n\n\[pi-tool-supervisor 审查发现问题\]\n([\s\S]+)$/;

type EntryLike = {
	readonly id?: number;
	readonly model?: readonly {
		readonly role?: string;
		readonly toolName?: string;
		readonly details?: Record<string, unknown>;
		readonly content?: readonly { readonly type?: string; readonly text?: string }[];
	}[];
};

type TriggerEvent =
	| {
			readonly kind: "distill";
			readonly entryId: number;
			readonly tool: string;
			readonly originalChars: number;
			readonly summaryChars: number;
			readonly savedTokens: number;
			readonly reason?: string;
	  }
	| {
			readonly kind: "blocked" | "issue";
			readonly entryId: number;
			readonly tool: string;
			readonly text: string;
	  };

type TriggerStats = {
	readonly distillCount: number;
	readonly savedTokens: number;
	readonly originalChars: number;
	readonly summaryChars: number;
	readonly blockedCount: number;
	readonly issueCount: number;
	readonly recent: readonly TriggerEvent[];
};

function textFromToolContent(content: unknown): string {
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (part && typeof part === "object" && (part as { type?: unknown }).type === "text") {
			const text = (part as { text?: unknown }).text;
			if (typeof text === "string") parts.push(text);
		}
	}
	return parts.join("");
}

function parseEntryEvents(entry: EntryLike): TriggerEvent[] {
	const model = entry.model;
	if (!Array.isArray(model)) return [];
	const entryId = typeof entry.id === "number" ? entry.id : 0;
	const events: TriggerEvent[] = [];
	for (const msg of model) {
		if (!msg || typeof msg !== "object" || msg.role !== "toolResult") continue;
		const tool = typeof msg.toolName === "string" && msg.toolName.trim() ? msg.toolName.trim() : "tool";
		const fullText = textFromToolContent(msg.content);
		const details = msg.details && typeof msg.details === "object" ? msg.details : undefined;
		const tail = fullText.length > 600 ? fullText.slice(-600) : fullText;
		const dMatch = DISTILL_TAIL_RE.exec(tail);
		const cMatch = dMatch ? null : DISTILL_COMPACT_RE.exec(tail);
		if (details?.outputSummaryStatus === "summarized") {
			const originalChars =
				typeof details.originalOutputChars === "number"
					? details.originalOutputChars
					: dMatch
						? Number(dMatch[1])
						: cMatch
							? parseCompactCount(cMatch[1])
							: 0;
			const summaryChars =
				typeof details.summaryChars === "number"
					? details.summaryChars
					: dMatch
						? Number(dMatch[2])
						: cMatch
							? parseCompactCount(cMatch[2])
							: 0;
			const savedTokens =
				typeof details.estimatedTokensSaved === "number"
					? details.estimatedTokensSaved
					: dMatch
						? Number(dMatch[3])
						: 0;
			const reason =
				typeof details.summaryReason === "string" && details.summaryReason.trim()
					? details.summaryReason.trim()
					: dMatch?.[4]
						? dMatch[4].trim()
						: undefined;
			events.push({
				kind: "distill",
				entryId,
				tool,
				originalChars,
				summaryChars,
				savedTokens,
				...(reason ? { reason } : {}),
			});
		} else if (dMatch) {
			events.push({
				kind: "distill",
				entryId,
				tool,
				originalChars: Number(dMatch[1]),
				summaryChars: Number(dMatch[2]),
				savedTokens: Number(dMatch[3]),
				...(dMatch[4] ? { reason: dMatch[4].trim() } : {}),
			});
		} else if (cMatch) {
			events.push({
				kind: "distill",
				entryId,
				tool,
				originalChars: parseCompactCount(cMatch[1]),
				summaryChars: parseCompactCount(cMatch[2]),
				savedTokens: 0,
			});
		}
		const bMatch = SUPERVISOR_BLOCKED_RE.exec(fullText);
		if (bMatch?.[1]) {
			events.push({ kind: "blocked", entryId, tool, text: bMatch[1].trim() });
		}
		const iMatch = SUPERVISOR_ISSUE_RE.exec(fullText);
		if (iMatch?.[1]) {
			events.push({ kind: "issue", entryId, tool, text: iMatch[1].trim() });
		}
	}
	return events;
}

function summarizeEntries(entries: Map<number, EntryLike>): TriggerStats {
	const sorted = [...entries.values()].sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
	let distillCount = 0;
	let savedTokens = 0;
	let originalChars = 0;
	let summaryChars = 0;
	let blockedCount = 0;
	let issueCount = 0;
	const recent: TriggerEvent[] = [];

	for (const entry of sorted) {
		const events = parseEntryEvents(entry);
		for (const event of events) {
			if (event.kind === "distill") {
				distillCount += 1;
				savedTokens += event.savedTokens;
				originalChars += event.originalChars;
				summaryChars += event.summaryChars;
			} else if (event.kind === "blocked") {
				blockedCount += 1;
			} else {
				issueCount += 1;
			}
			if (recent.length < MAX_RECENT) recent.push(event);
		}
	}

	return {
		distillCount,
		savedTokens,
		originalChars,
		summaryChars,
		blockedCount,
		issueCount,
		recent,
	};
}

function useTriggerStats(session: SessionId, conversation: ConversationKey): TriggerStats | undefined {
	const hold = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const overlap = useEffectEvent(action.overlap);
	const [stats, setStats] = useState<{ conversation: ConversationKey; value: TriggerStats }>();
	const cacheRef = useRef<Map<number, EntryLike>>(new Map());
	const lastRefreshRef = useRef(0);

	useEffect(() => {
		if (reader === undefined) return;
		cacheRef.current = new Map();
		const abort = new AbortController();
		let stop: (() => unknown) | undefined;
		let refreshTimer: ReturnType<typeof setTimeout> | undefined;
		let loading = false;

		const publish = () => {
			if (abort.signal.aborted) return;
			setStats({ conversation, value: summarizeEntries(cacheRef.current) });
		};

		const fetchPage = async (
			maxEntry: number | undefined,
			limit: number,
		): Promise<readonly EntryLike[] | undefined> => {
			type MaxEntryArg = NonNullable<Parameters<typeof reader.entries>[0]["maxEntry"]>;
			const res = await overlap(async (ctx: Context) =>
				reader.entries(
					{
						...(maxEntry === undefined ? {} : { maxEntry: maxEntry as MaxEntryArg }),
						order: "descending",
						limit,
					},
					withAbortSignal(abort.signal, ctx),
				),
			);
			if (res.kind !== "done") return undefined;
			return res.value.items as readonly EntryLike[];
		};

		const loadInitial = async () => {
			let maxEntry: number | undefined;
			for (let page = 0; page < MAX_PAGES; page += 1) {
				if (abort.signal.aborted) return;
				const items = await fetchPage(maxEntry, PAGE_LIMIT);
				if (!items || items.length === 0) break;
				let lowest = Number.POSITIVE_INFINITY;
				for (const item of items) {
					if (typeof item.id === "number") {
						cacheRef.current.set(item.id, item);
						if (item.id < lowest) lowest = item.id;
					}
				}
				publish();
				if (items.length < PAGE_LIMIT || !Number.isFinite(lowest) || lowest <= 1) break;
				maxEntry = lowest - 1;
			}
		};

		const refreshLatest = async () => {
			if (loading || abort.signal.aborted) return;
			loading = true;
			lastRefreshRef.current = Date.now();
			try {
				const items = await fetchPage(undefined, REFRESH_LIMIT);
				if (!items || abort.signal.aborted) return;
				let changed = false;
				for (const item of items) {
					if (typeof item.id === "number" && !cacheRef.current.has(item.id)) {
						cacheRef.current.set(item.id, item);
						changed = true;
					}
				}
				if (changed) publish();
			} finally {
				loading = false;
			}
		};

		const scheduleRefresh = () => {
			if (abort.signal.aborted || refreshTimer !== undefined) return;
			const wait = Math.max(250, 1200 - (Date.now() - lastRefreshRef.current));
			refreshTimer = setTimeout(() => {
				refreshTimer = undefined;
				void refreshLatest();
			}, wait);
		};

		void loadInitial();

		const view = reader.view;
		if (view !== undefined) {
			void overlap(async (ctx: Context) => view.watch(withAbortSignal(abort.signal, ctx))).then((watched) => {
				if (watched.kind === "failed") return;
				const handle = watched.value;
				if (abort.signal.aborted) return void handle.stop();
				stop = () => handle.stop();
				handle.start(async (call) => {
					if (call.kind === "value") scheduleRefresh();
				});
			});
		}

		return () => {
			abort.abort();
			if (refreshTimer !== undefined) clearTimeout(refreshTimer);
			void stop?.();
		};
	}, [reader, conversation]);

	return stats?.conversation === conversation ? stats.value : undefined;
}

export function TriggerSummary() {
	const { of } = useCard();
	return of.kind === "session" ? <SessionTriggerSummary conversation={of.conversation} session={of.session} /> : null;
}

function SessionTriggerSummary({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const query = useSearchQuery();
	const stats = useTriggerStats(session, conversation);
	const [expanded, setExpanded] = useState(false);

	const visible = useMemo(() => {
		if (!stats) return false;
		const total = stats.distillCount + stats.blockedCount + stats.issueCount;
		if (total === 0) return false;
		return matchesSearch(
			query,
			t("itemTriggers"),
			"distill",
			"supervisor",
			"提炼",
			"压缩",
			"审查",
			"拦截",
			"trigger",
			"扩展",
			...stats.recent.map((item) => item.tool),
		);
	}, [stats, query, t]);

	if (!stats || !visible) return null;

	const ratioPct =
		stats.originalChars > 0
			? Math.max(0, Math.round((1 - stats.summaryChars / stats.originalChars) * 100))
			: undefined;
	const savedText = stats.savedTokens > 0 ? tokens(stats.savedTokens) : "";

	return (
		<div className={styles.triggerBlock} data-overview-triggers="">
			<button
				aria-expanded={expanded}
				className={styles.triggerToggle}
				onClick={() => setExpanded((now) => !now)}
				title={
					stats.distillCount > 0
						? t(
								"triggerDistillSummary",
								stats.distillCount,
								ratioPct !== undefined ? `${ratioPct}%` : "—",
								savedText || "0",
							)
						: t("itemTriggers")
				}
				type="button"
			>
				<span className={styles.triggerLabel}>{t("itemTriggers")}</span>
				<span className={styles.triggerChips}>
					{stats.distillCount > 0 ? (
						<span className={styles.triggerChip}>
							<span aria-hidden="true" className={`${styles.triggerDot} ${styles.triggerDotDistill}`} />
							{savedText
								? t("triggerDistillChip", stats.distillCount, savedText)
								: t("triggerDistillChipNoTok", stats.distillCount)}
						</span>
					) : null}
					{stats.blockedCount > 0 ? (
						<span className={`${styles.triggerChip} ${styles.triggerChipBlocked}`}>
							<span aria-hidden="true" className={`${styles.triggerDot} ${styles.triggerDotBlocked}`} />
							{t("triggerBlockedChip", stats.blockedCount)}
						</span>
					) : null}
					{stats.issueCount > 0 ? (
						<span className={`${styles.triggerChip} ${styles.triggerChipIssue}`}>
							<span aria-hidden="true" className={`${styles.triggerDot} ${styles.triggerDotIssue}`} />
							{t("triggerIssueChip", stats.issueCount)}
						</span>
					) : null}
				</span>
			</button>
			{expanded ? (
				<div className={styles.triggerDrawer} data-overview-triggers-drawer="">
					{stats.distillCount > 0 ? (
						<p className={styles.triggerSummaryLine}>
							{t(
								"triggerDistillSummary",
								stats.distillCount,
								ratioPct !== undefined ? `${ratioPct}%` : "—",
								savedText || "0",
							)}
						</p>
					) : null}
					<ul className={styles.triggerList}>
						{stats.recent.map((item, idx) => {
							if (item.kind === "distill") {
								const pct =
									item.originalChars > 0
										? `${Math.max(0, Math.round((1 - item.summaryChars / item.originalChars) * 100))}%`
										: "0%";
								return (
									<li className={styles.triggerItem} key={`${item.entryId}-d-${idx}`}>
										<span className={styles.triggerItemHead}>
											<span
												aria-hidden="true"
												className={`${styles.triggerDot} ${styles.triggerDotDistill}`}
											/>
											<span className={styles.triggerItemTool}>{item.tool}</span>
											<span className={styles.triggerItemMeta}>
												{tokens(item.originalChars)} → {tokens(item.summaryChars)} (-{pct})
											</span>
										</span>
										{item.savedTokens > 0 || item.reason ? (
											<span className={styles.triggerItemSub}>
												{item.savedTokens > 0 ? t("triggerSavedLine", tokens(item.savedTokens)) : ""}
												{item.savedTokens > 0 && item.reason ? " · " : ""}
												{item.reason ?? ""}
											</span>
										) : null}
									</li>
								);
							}
							const isBlocked = item.kind === "blocked";
							return (
								<li className={styles.triggerItem} key={`${item.entryId}-${item.kind}-${idx}`}>
									<span className={styles.triggerItemHead}>
										<span
											aria-hidden="true"
											className={`${styles.triggerDot} ${isBlocked ? styles.triggerDotBlocked : styles.triggerDotIssue}`}
										/>
										<span className={styles.triggerItemTool}>{item.tool}</span>
										<span className={styles.triggerItemMeta}>
											{isBlocked ? t("triggerBlockedLabel") : t("triggerIssueLabel")}
										</span>
									</span>
									<span className={styles.triggerItemSub}>{item.text}</span>
								</li>
							);
						})}
					</ul>
				</div>
			) : null}
		</div>
	);
}
