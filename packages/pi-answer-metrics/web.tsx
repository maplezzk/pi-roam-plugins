import {
	type ConversationKey,
	defineFacet,
	type EntryId,
	type SessionId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type AssistantMessage,
	Components,
	componentOf,
	plugin,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type AnswerFootProps, StepsPane, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import styles from "./metrics.module.css";

type AnswerPlace = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly entry: number;
};

type LayerProps = Omit<AnswerFootProps, "BuiltIn"> & {
	readonly place: AnswerPlace | undefined;
	readonly BuiltIn: ComponentType<LayerProps>;
};

const AnswerMetricsToken = plugin("zzk.answer-metrics").component<LayerProps>("answer-layer");
const VIEW_READ = ["view"] as const;
const TTFT_STORAGE_KEY = "zzk.answer-metrics.ttft.v1";
const TTFT_MAX = 400;
const MAX_PAGES = 5;
const PAGE_LIMIT = 100;

type DistillEvent = {
	readonly tool: string;
	readonly toolCallId?: string;
	readonly originalChars: number;
	readonly summaryChars: number;
	readonly savedTokens: number;
	readonly reason?: string;
	readonly fullOutputPath?: string;
};

type SupervisorEvent = {
	readonly kind: "blocked" | "issue";
	readonly tool: string;
	readonly toolCallId?: string;
	readonly text: string;
};

type TurnMetrics = {
	readonly entryId: number;
	readonly timestamp: number;
	readonly calls: number;
	readonly turnInput: number;
	readonly turnCacheRead: number;
	readonly turnCacheWrite: number;
	readonly turnOutput: number;
	readonly turnReasoning: number;
	readonly turnCost: number;
	readonly finalOutput: number;
	readonly finalDurationMs: number | undefined;
	readonly cacheRate: number | undefined;
	readonly tps: number | undefined;
	readonly distills: readonly DistillEvent[];
	readonly supervisorBlocked: readonly SupervisorEvent[];
	readonly supervisorIssues: readonly SupervisorEvent[];
};

type EntryLike = {
	readonly id?: number;
	readonly model?: readonly {
		readonly role?: string;
		readonly toolName?: string;
		readonly toolCallId?: string;
		readonly timestamp?: number;
		readonly durationMs?: number;
		readonly details?: Record<string, unknown>;
		readonly usage?: Partial<AssistantMessage["usage"]> & {
			readonly cost?: { readonly total?: number };
		};
		readonly content?: readonly { readonly type?: string; readonly text?: string; readonly thinking?: string }[];
	}[];
};

type ConvState = {
	entries: Map<number, EntryLike>;
	byEntry: Map<number, TurnMetrics>;
	byTime: Map<number, TurnMetrics>;
	highestSeen: number;
	lowestFetched: number;
	moreBefore: boolean;
	inflight: Promise<void> | null;
	dirty: boolean;
	lastLiveRef: unknown;
	seenStart: Map<number, number>;
	listeners: Set<() => void>;
};

const convMap = new Map<string, ConvState>();
const ttftMap = loadTtftMap();

function loadTtftMap(): Map<string, number> {
	const out = new Map<string, number>();
	try {
		const raw = localStorage.getItem(TTFT_STORAGE_KEY);
		if (!raw) return out;
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return out;
		for (const item of parsed) {
			if (
				Array.isArray(item) &&
				item.length === 2 &&
				typeof item[0] === "string" &&
				typeof item[1] === "number" &&
				item[1] >= 0 &&
				item[1] <= 300_000
			) {
				out.set(item[0], item[1]);
			}
		}
	} catch {
		// Storage unavailable or corrupt — start fresh without throwing.
	}
	return out;
}

function saveTtft(key: string, ms: number): void {
	if (ttftMap.has(key)) return;
	ttftMap.set(key, ms);
	if (ttftMap.size > TTFT_MAX) {
		const oldest = ttftMap.keys().next().value;
		if (oldest !== undefined) ttftMap.delete(oldest);
	}
	try {
		localStorage.setItem(TTFT_STORAGE_KEY, JSON.stringify([...ttftMap.entries()]));
	} catch {
		// Ignore quota errors.
	}
}

function getConvState(convKey: string): ConvState {
	let s = convMap.get(convKey);
	if (s === undefined) {
		s = {
			entries: new Map(),
			byEntry: new Map(),
			byTime: new Map(),
			highestSeen: 0,
			lowestFetched: Number.POSITIVE_INFINITY,
			moreBefore: true,
			inflight: null,
			dirty: false,
			lastLiveRef: undefined,
			seenStart: new Map(),
			listeners: new Set(),
		};
		convMap.set(convKey, s);
	}
	return s;
}

function notify(s: ConvState): void {
	for (const fn of s.listeners) fn();
}

const DISTILL_TAIL_RE =
	/\n\n\[pi-distill:\s*(\d+)\s*->\s*(\d+)\s*chars\s*\(~(\d+)\s*tokens saved\)(?:\s*·\s*([^\]\n]+))?\]\s*$/;
const DISTILL_COMPACT_RE =
	/\n\n\[distilled:\s*(\d+(?:\.\d+)?[kM]?)→(\d+(?:\.\d+)?[kM]?)\s*chars(?:\s*·\s*full:\s*([^\]\n]+))?\]\s*$/;
const SUPERVISOR_BLOCKED_RE = /^pi-tool-supervisor rejected tool call:\n([\s\S]+)$/;
const SUPERVISOR_ISSUE_RE = /\n\n\[pi-tool-supervisor 审查发现问题\]\n([\s\S]+)$/;

function parseCompactCount(raw: string): number {
	if (raw.endsWith("M")) return Math.round(Number(raw.slice(0, -1)) * 1_000_000);
	if (raw.endsWith("k")) return Math.round(Number(raw.slice(0, -1)) * 1_000);
	return Number(raw);
}

function textFromToolContent(content: EntryLike["model"] extends readonly (infer T)[] | undefined ? T extends { readonly content?: infer C } ? C : never : never): string {
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (part && typeof part === "object" && part.type === "text" && typeof part.text === "string") {
			parts.push(part.text);
		}
	}
	return parts.join("");
}

function parseDistillEvent(
	toolName: string,
	toolCallId: string | undefined,
	details: Record<string, unknown> | undefined,
	fullText: string,
): DistillEvent | undefined {
	const tail = fullText.length > 600 ? fullText.slice(-600) : fullText;
	const match = DISTILL_TAIL_RE.exec(tail);
	const compact = match ? null : DISTILL_COMPACT_RE.exec(tail);
	const detailFullPath =
		typeof details?.fullOutputPath === "string" && details.fullOutputPath.trim()
			? details.fullOutputPath.trim()
			: compact?.[3]?.trim() || undefined;
	const detailReason =
		typeof details?.summaryReason === "string" && details.summaryReason.trim()
			? details.summaryReason.trim()
			: match?.[4]?.trim() || undefined;
	if (details && details.outputSummaryStatus === "summarized") {
		const originalChars =
			typeof details.originalOutputChars === "number"
				? details.originalOutputChars
				: match
					? Number(match[1])
					: compact
						? parseCompactCount(compact[1])
						: 0;
		const summaryChars =
			typeof details.summaryChars === "number"
				? details.summaryChars
				: match
					? Number(match[2])
					: compact
						? parseCompactCount(compact[2])
						: 0;
		const savedTokens =
			typeof details.estimatedTokensSaved === "number"
				? details.estimatedTokensSaved
				: match
					? Number(match[3])
					: 0;
		return {
			tool: toolName,
			...(toolCallId ? { toolCallId } : {}),
			originalChars,
			summaryChars,
			savedTokens,
			...(detailReason ? { reason: detailReason } : {}),
			...(detailFullPath ? { fullOutputPath: detailFullPath } : {}),
		};
	}
	if (match) {
		return {
			tool: toolName,
			...(toolCallId ? { toolCallId } : {}),
			originalChars: Number(match[1]),
			summaryChars: Number(match[2]),
			savedTokens: Number(match[3]),
			...(detailReason ? { reason: detailReason } : {}),
			...(detailFullPath ? { fullOutputPath: detailFullPath } : {}),
		};
	}
	if (compact) {
		return {
			tool: toolName,
			...(toolCallId ? { toolCallId } : {}),
			originalChars: parseCompactCount(compact[1]),
			summaryChars: parseCompactCount(compact[2]),
			savedTokens: 0,
			...(detailFullPath ? { fullOutputPath: detailFullPath } : {}),
		};
	}
	return undefined;
}

function recompute(s: ConvState): void {
	const sorted = [...s.entries.values()].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
	const byEntry = new Map<number, TurnMetrics>();
	const byTime = new Map<number, TurnMetrics>();

	let calls = 0;
	let input = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	let output = 0;
	let reasoning = 0;
	let cost = 0;
	let distills: DistillEvent[] = [];
	let supervisorBlocked: SupervisorEvent[] = [];
	let supervisorIssues: SupervisorEvent[] = [];

	const reset = () => {
		calls = 0;
		input = 0;
		cacheRead = 0;
		cacheWrite = 0;
		output = 0;
		reasoning = 0;
		cost = 0;
		distills = [];
		supervisorBlocked = [];
		supervisorIssues = [];
	};

	for (const entry of sorted) {
		const model = entry.model;
		if (!Array.isArray(model)) continue;
		for (const msg of model) {
			if (!msg || typeof msg !== "object") continue;
			if (msg.role === "user") {
				reset();
				continue;
			}
			if (msg.role === "toolResult") {
				const toolName = typeof msg.toolName === "string" && msg.toolName.trim() ? msg.toolName.trim() : "tool";
				const toolCallId = typeof msg.toolCallId === "string" && msg.toolCallId.trim() ? msg.toolCallId.trim() : undefined;
				const fullText = textFromToolContent(msg.content);
				const details = msg.details && typeof msg.details === "object" ? msg.details : undefined;
				const distilled = parseDistillEvent(toolName, toolCallId, details, fullText);
				if (distilled) distills.push(distilled);
				const blocked = SUPERVISOR_BLOCKED_RE.exec(fullText);
				if (blocked) {
					supervisorBlocked.push({
						kind: "blocked",
						tool: toolName,
						...(toolCallId ? { toolCallId } : {}),
						text: blocked[1].trim(),
					});
				}
				const issue = SUPERVISOR_ISSUE_RE.exec(fullText);
				if (issue) {
					supervisorIssues.push({
						kind: "issue",
						tool: toolName,
						...(toolCallId ? { toolCallId } : {}),
						text: issue[1].trim(),
					});
				}
				continue;
			}
			if (msg.role !== "assistant") continue;
			const u = msg.usage;
			const mIn = typeof u?.input === "number" ? u.input : 0;
			const mCr = typeof u?.cacheRead === "number" ? u.cacheRead : 0;
			const mCw = typeof u?.cacheWrite === "number" ? u.cacheWrite : 0;
			const mOut = typeof u?.output === "number" ? u.output : 0;
			const mReas = typeof u?.reasoning === "number" ? u.reasoning : 0;
			const mCost = typeof u?.cost?.total === "number" ? u.cost.total : 0;
			calls += 1;
			input += mIn;
			cacheRead += mCr;
			cacheWrite += mCw;
			output += mOut;
			reasoning += mReas;
			cost += mCost;

			const prompt = input + cacheRead + cacheWrite;
			const cacheRate = prompt > 0 ? cacheRead / prompt : undefined;
			const dur = typeof msg.durationMs === "number" && msg.durationMs >= 1000 ? msg.durationMs : undefined;
			const tps = dur !== undefined && mOut > 0 ? mOut / (dur / 1000) : undefined;
			const entryId = typeof entry.id === "number" ? entry.id : 0;
			const timestamp = typeof msg.timestamp === "number" ? msg.timestamp : 0;

			const rec: TurnMetrics = {
				entryId,
				timestamp,
				calls,
				turnInput: prompt,
				turnCacheRead: cacheRead,
				turnCacheWrite: cacheWrite,
				turnOutput: output,
				turnReasoning: reasoning,
				turnCost: cost,
				finalOutput: mOut,
				finalDurationMs: typeof msg.durationMs === "number" ? msg.durationMs : undefined,
				cacheRate,
				tps,
				distills: [...distills],
				supervisorBlocked: [...supervisorBlocked],
				supervisorIssues: [...supervisorIssues],
			};
			if (entryId > 0) byEntry.set(entryId, rec);
			if (timestamp > 0) byTime.set(timestamp, rec);
		}
	}

	s.byEntry = byEntry;
	s.byTime = byTime;
}

function observeLive(convKey: string, s: ConvState, view: unknown): void {
	if (!view || typeof view !== "object") return;
	const docs = (view as { readonly docs?: Record<string, unknown> }).docs;
	const live = docs?.["pi.live"] as
		| {
				readonly generation?: {
					readonly message?: {
						readonly timestamp?: number;
						readonly content?: readonly {
							readonly type?: string;
							readonly text?: string;
							readonly thinking?: string;
						}[];
					};
				};
		  }
		| undefined;
	const gen = live?.generation?.message;
	if (!gen || gen === s.lastLiveRef || typeof gen.timestamp !== "number") return;
	s.lastLiveRef = gen;

	const ts = gen.timestamp;
	const hasContent =
		Array.isArray(gen.content) &&
		gen.content.some(
			(part) =>
				(part?.type === "text" && typeof part.text === "string" && part.text.length > 0) ||
				(part?.type === "thinking" && typeof part.thinking === "string" && part.thinking.length > 0) ||
				part?.type === "toolCall",
		);
	const ttftKey = `${convKey}:${ts}`;
	if (!hasContent) {
		if (!s.seenStart.has(ts)) s.seenStart.set(ts, Date.now());
		return;
	}
	const startedAt = s.seenStart.get(ts);
	if (startedAt !== undefined && !ttftMap.has(ttftKey)) {
		const ms = Date.now() - startedAt;
		if (ms >= 0 && ms <= 300_000) {
			saveTtft(ttftKey, ms);
			notify(s);
		}
	}
}

function requestEntries(
	s: ConvState,
	targetEntry: number,
	fetchPage: (maxEntry: number | undefined) => Promise<readonly EntryLike[] | undefined>,
): void {
	if (targetEntry > s.highestSeen) {
		s.highestSeen = targetEntry;
		s.dirty = true;
	}
	const missingTarget = !s.byEntry.has(targetEntry) && targetEntry < s.lowestFetched && s.moreBefore;
	if (s.inflight !== null || (!s.dirty && !missingTarget)) return;

	s.dirty = false;
	const run = (async () => {
		try {
			// Pull newest page when dirty (new reply committed).
			let newest = await fetchPage(undefined);
			if (newest && newest.length > 0) {
				for (const item of newest) {
					if (typeof item.id === "number") {
						s.entries.set(item.id, item);
						if (item.id < s.lowestFetched) s.lowestFetched = item.id;
					}
				}
				if (newest.length < PAGE_LIMIT) s.moreBefore = false;
			}
			// Walk back up to MAX_PAGES - 1 pages if the requested entry isn't loaded yet.
			let pages = 1;
			while (
				pages < MAX_PAGES &&
				s.moreBefore &&
				!s.entries.has(targetEntry) &&
				Number.isFinite(s.lowestFetched) &&
				s.lowestFetched > 1
			) {
				const older = await fetchPage(s.lowestFetched - 1);
				pages += 1;
				if (!older || older.length === 0) {
					s.moreBefore = false;
					break;
				}
				for (const item of older) {
					if (typeof item.id === "number") {
						s.entries.set(item.id, item);
						if (item.id < s.lowestFetched) s.lowestFetched = item.id;
					}
				}
				if (older.length < PAGE_LIMIT) s.moreBefore = false;
			}
			recompute(s);
			notify(s);
		} finally {
			s.inflight = null;
		}
	})();
	s.inflight = run;
}

function formatTokens(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 10_000) return `${Math.round(n / 1000)}k`;
	if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
	return String(Math.round(n));
}

function formatTps(tps: number): string {
	return tps >= 100 ? String(Math.round(tps)) : tps.toFixed(1);
}

function formatSec(ms: number): string {
	return (ms / 1000).toFixed(1);
}

function parseAnswerTs(key: string): number | undefined {
	const m = /^a:(\d+)/.exec(key);
	return m ? Number(m[1]) : undefined;
}

type HighlightTone = "distill" | "blocked" | "issue";

const HIGHLIGHT_STYLES: Record<HighlightTone, { readonly bg: string; readonly ring: string }> = {
	distill: { bg: "rgba(22, 163, 74, 0.14)", ring: "rgba(22, 163, 74, 0.55)" },
	blocked: { bg: "rgba(220, 38, 38, 0.14)", ring: "rgba(220, 38, 38, 0.55)" },
	issue: { bg: "rgba(217, 119, 6, 0.14)", ring: "rgba(217, 119, 6, 0.55)" },
};

let cancelActiveHighlight: (() => void) | undefined;

function highlightStepInPane(toolCallId: string, tone: HighlightTone): void {
	cancelActiveHighlight?.();
	const startedAt = performance.now();
	const maxWaitMs = 3500;
	let rafId = 0;
	let clearTimer = 0;
	let activeEl: HTMLElement | undefined;
	let activeAnim: Animation | undefined;
	let prevOutline = "";
	let prevOutlineOffset = "";
	let prevRadius = "";
	let prevBg = "";

	const cleanup = () => {
		if (rafId) cancelAnimationFrame(rafId);
		if (clearTimer) window.clearTimeout(clearTimer);
		activeAnim?.cancel();
		if (activeEl) {
			activeEl.removeAttribute("data-zzk-step-highlight");
			activeEl.style.outline = prevOutline;
			activeEl.style.outlineOffset = prevOutlineOffset;
			activeEl.style.borderRadius = prevRadius;
			activeEl.style.backgroundColor = prevBg;
			activeEl = undefined;
		}
		if (cancelActiveHighlight === cleanup) cancelActiveHighlight = undefined;
	};
	cancelActiveHighlight = cleanup;

	const findStep = (): HTMLElement | undefined => {
		const nodes = document.querySelectorAll<HTMLElement>("[data-step]");
		for (const node of nodes) {
			if (node.getAttribute("data-step") === toolCallId) return node;
		}
		return undefined;
	};

	const attempt = () => {
		const target = findStep();
		if (!target) {
			if (performance.now() - startedAt < maxWaitMs) {
				rafId = requestAnimationFrame(attempt);
			} else {
				cleanup();
			}
			return;
		}
		const palette = HIGHLIGHT_STYLES[tone];
		const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		target.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
		activeEl = target;
		prevOutline = target.style.outline;
		prevOutlineOffset = target.style.outlineOffset;
		prevRadius = target.style.borderRadius;
		prevBg = target.style.backgroundColor;
		target.setAttribute("data-zzk-step-highlight", tone);
		target.style.borderRadius = "8px";
		target.style.outlineOffset = "2px";

		if (reduced || typeof target.animate !== "function") {
			target.style.outline = `2px solid ${palette.ring}`;
			target.style.backgroundColor = palette.bg;
			clearTimer = window.setTimeout(cleanup, 2200);
			return;
		}

		activeAnim = target.animate(
			[
				{ backgroundColor: "transparent", outlineColor: "transparent", outlineWidth: "2px", outlineStyle: "solid" },
				{ backgroundColor: palette.bg, outlineColor: palette.ring, outlineWidth: "2px", outlineStyle: "solid", offset: 0.1 },
				{ backgroundColor: palette.bg, outlineColor: palette.ring, outlineWidth: "2px", outlineStyle: "solid", offset: 0.45 },
				{ backgroundColor: "transparent", outlineColor: "transparent", outlineWidth: "2px", outlineStyle: "solid" },
			],
			{ duration: 2400, easing: "ease-out" },
		);
		clearTimer = window.setTimeout(cleanup, 2450);
	};

	rafId = requestAnimationFrame(attempt);
}

function AnswerMetricsBadge({
	place,
	answerKey,
}: {
	readonly place: AnswerPlace;
	readonly answerKey: string;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const [openPanel, setOpenPanel] = useState<"distill" | "blocked" | "issue" | null>(null);
	const [copiedPath, setCopiedPath] = useState<string | undefined>();
	const wrapRef = useRef<HTMLSpanElement>(null);

	const copyFullPath = (path: string) => {
		void navigator.clipboard?.writeText(path).then(() => {
			setCopiedPath(path);
			window.setTimeout(() => setCopiedPath((cur) => (cur === path ? undefined : cur)), 1500);
		});
	};

	const jumpToStep = (toolCallId: string | undefined, tone: HighlightTone) => {
		if (!side || !toolCallId) return;
		setOpenPanel(null);
		side.open(StepsPane, {
			conversation: place.conversation,
			run: toolCallId,
			step: toolCallId,
		});
		highlightStepInPane(toolCallId, tone);
	};

	useEffect(() => {
		if (openPanel === null) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpenPanel(null);
		};
		const onDown = (event: MouseEvent) => {
			if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
				setOpenPanel(null);
			}
		};
		document.addEventListener("keydown", onKey);
		document.addEventListener("mousedown", onDown);
		return () => {
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("mousedown", onDown);
		};
	}, [openPanel]);
	const convKey = `${place.session}:${place.conversation}`;
	const state = getConvState(convKey);
	const params = useMemo(
		() => ({ session: place.session, conversation: place.conversation }),
		[place.session, place.conversation],
	);
	const hold = useHeld(AgentConversation, params, VIEW_READ);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const view = hold.kind === "ready" ? hold.held.data.view : undefined;
	const action = useAction(reader);

	useEffect(() => {
		if (view !== undefined) observeLive(convKey, state, view);
	}, [convKey, state, view]);

	useEffect(() => {
		if (reader === undefined) return;
		requestEntries(state, place.entry, async (maxEntry) => {
			const res = await action.overlap((ctx) =>
				reader.entries(
					{
						...(maxEntry === undefined ? {} : { maxEntry: maxEntry as EntryId }),
						order: "descending",
						limit: PAGE_LIMIT,
					},
					ctx,
				),
			);
			if (res.kind !== "done") return undefined;
			return res.value.items as readonly EntryLike[];
		});
	}, [reader, action, state, place.entry, view]);

	const ts = parseAnswerTs(answerKey);
	const snapshot = useSyncExternalStore(
		(cb) => {
			state.listeners.add(cb);
			return () => {
				state.listeners.delete(cb);
			};
		},
		() => state.byEntry.get(place.entry) ?? (ts !== undefined ? state.byTime.get(ts) : undefined),
	);

	const ttftMs = ts !== undefined ? ttftMap.get(`${convKey}:${ts}`) : snapshot ? ttftMap.get(`${convKey}:${snapshot.timestamp}`) : undefined;

	if (snapshot === undefined) return null;

	const uncached = Math.max(0, snapshot.turnInput - snapshot.turnCacheRead - snapshot.turnCacheWrite);
	const chips: string[] = [];
	const tips: string[] = [];

	if (snapshot.tps !== undefined) {
		const tpsStr = formatTps(snapshot.tps);
		chips.push(t("tps", tpsStr));
		tips.push(
			t(
				"tipSpeed",
				tpsStr,
				formatTokens(snapshot.finalOutput),
				formatSec(snapshot.finalDurationMs ?? 0),
			),
		);
	}
	if (ttftMs !== undefined) {
		const secStr = formatSec(ttftMs);
		chips.push(t("ttft", `${secStr}s`));
		tips.push(t("tipTtft", secStr));
	}
	if (snapshot.cacheRate !== undefined) {
		const pctStr = `${Math.round(snapshot.cacheRate * 100)}%`;
		const exactPct = `${(snapshot.cacheRate * 100).toFixed(1)}%`;
		chips.push(t("cache", pctStr));
		tips.push(
			t(
				"tipCache",
				exactPct,
				formatTokens(snapshot.turnCacheRead),
				formatTokens(snapshot.turnCacheWrite),
				formatTokens(uncached),
			),
		);
	}
	if (snapshot.turnInput > 0 || snapshot.turnOutput > 0) {
		const inStr = formatTokens(snapshot.turnInput);
		const outStr = formatTokens(snapshot.turnOutput);
		chips.push(t("io", inStr, outStr));
		const reas = snapshot.turnReasoning > 0 ? t("tipReasoning", formatTokens(snapshot.turnReasoning)) : "";
		tips.push(t("tipTurn", snapshot.calls, inStr, outStr, reas));
	}
	if (snapshot.turnCost > 0) {
		tips.push(t("tipCost", `$${snapshot.turnCost.toFixed(snapshot.turnCost < 0.01 ? 4 : 3)}`));
	}

	const hasBadges =
		snapshot.distills.length > 0 ||
		snapshot.supervisorBlocked.length > 0 ||
		snapshot.supervisorIssues.length > 0;
	if (chips.length === 0 && !hasBadges) return null;

	const totalSaved = snapshot.distills.reduce((sum, item) => sum + item.savedTokens, 0);
	const savedLabel = totalSaved > 0 ? formatTokens(totalSaved) : "";

	return (
		<span
			className={styles.metrics}
			data-zzk-answer-metrics=""
			ref={wrapRef}
			title={tips.join("\n")}
		>
			{chips.map((text, idx) => (
				<span className={styles.item} key={idx}>
					{text}
				</span>
			))}
			{chips.length > 0 && hasBadges ? <span aria-hidden="true" className={styles.sep} /> : null}
			{snapshot.distills.length > 0 ? (
				<span className={styles.badgeWrap}>
					<button
						aria-expanded={openPanel === "distill"}
						className={`${styles.badge} ${styles.badgeDistill}`}
						data-zzk-distill-badge=""
						onClick={() => setOpenPanel((cur) => (cur === "distill" ? null : "distill"))}
						title={t("detailDistillTitle", snapshot.distills.length, savedLabel || "0")}
						type="button"
					>
						<span aria-hidden="true" className={`${styles.dot} ${styles.dotDistill}`} />
						{savedLabel
							? t("distillBadge", snapshot.distills.length, savedLabel)
							: t("distillBadgeNoTok", snapshot.distills.length)}
					</button>
					{openPanel === "distill" ? (
						<div className={styles.popover} data-zzk-distill-popover="" role="dialog">
							<div className={styles.popoverHead}>
								<span>{t("detailDistillTitle", snapshot.distills.length, savedLabel || "0")}</span>
								<button className={styles.popoverClose} onClick={() => setOpenPanel(null)} type="button">
									{t("detailClose")}
								</button>
							</div>
							<ul className={styles.detailList}>
								{snapshot.distills.map((item, idx) => {
									const pct =
										item.originalChars > 0
											? `${Math.max(0, Math.round((1 - item.summaryChars / item.originalChars) * 100))}%`
											: "0%";
									const canJump = Boolean(side && item.toolCallId);
									const body = (
										<span className={styles.detailItemBody}>
											<span className={styles.detailMain}>
												{t(
													"detailCharsLine",
													item.tool || t("unknownTool"),
													formatTokens(item.originalChars),
													formatTokens(item.summaryChars),
													pct,
												)}
											</span>
											<span className={styles.detailSub}>
												{t("detailSavedLine", formatTokens(item.savedTokens))}
												{item.reason ? ` · ${item.reason}` : ""}
											</span>
										</span>
									);
									return (
										<li key={idx}>
											{canJump ? (
												<button
													className={styles.detailItemBtn}
													data-zzk-jump-step={item.toolCallId}
													onClick={() => jumpToStep(item.toolCallId, "distill")}
													title={t("detailJumpHint")}
													type="button"
												>
													{body}
													<span aria-hidden="true" className={styles.detailChevron}>›</span>
												</button>
											) : (
												<div className={styles.detailItem}>{body}</div>
											)}
											{item.fullOutputPath ? (
												<div className={styles.detailPathRow}>
													<span className={styles.detailPathText} title={item.fullOutputPath}>
														{t("detailFullPathLabel")} {item.fullOutputPath}
													</span>
													<button
														className={styles.detailCopyBtn}
														onClick={() => copyFullPath(item.fullOutputPath!)}
														type="button"
													>
														{copiedPath === item.fullOutputPath ? t("detailCopied") : t("detailCopyPath")}
													</button>
												</div>
											) : null}
										</li>
									);
								})}
							</ul>
						</div>
					) : null}
				</span>
			) : null}
			{snapshot.supervisorBlocked.length > 0 ? (
				<span className={styles.badgeWrap}>
					<button
						aria-expanded={openPanel === "blocked"}
						className={`${styles.badge} ${styles.badgeBlocked}`}
						data-zzk-supervisor-blocked=""
						onClick={() => setOpenPanel((cur) => (cur === "blocked" ? null : "blocked"))}
						title={t("detailBlockedTitle", snapshot.supervisorBlocked.length)}
						type="button"
					>
						<span aria-hidden="true" className={`${styles.dot} ${styles.dotBlocked}`} />
						{t("supervisorBlockedBadge", snapshot.supervisorBlocked.length)}
					</button>
					{openPanel === "blocked" ? (
						<div className={styles.popover} role="dialog">
							<div className={styles.popoverHead}>
								<span>{t("detailBlockedTitle", snapshot.supervisorBlocked.length)}</span>
								<button className={styles.popoverClose} onClick={() => setOpenPanel(null)} type="button">
									{t("detailClose")}
								</button>
							</div>
							<ul className={styles.detailList}>
								{snapshot.supervisorBlocked.map((item, idx) => {
									const canJump = Boolean(side && item.toolCallId);
									const body = (
										<span className={styles.detailItemBody}>
											<span className={styles.detailMain}>{item.tool || t("unknownTool")}</span>
											<span className={styles.detailSub}>{item.text}</span>
										</span>
									);
									return (
										<li key={idx}>
											{canJump ? (
												<button
													className={styles.detailItemBtn}
													data-zzk-jump-step={item.toolCallId}
													onClick={() => jumpToStep(item.toolCallId, "blocked")}
													title={t("detailJumpHint")}
													type="button"
												>
													{body}
													<span aria-hidden="true" className={styles.detailChevron}>›</span>
												</button>
											) : (
												<div className={styles.detailItem}>{body}</div>
											)}
										</li>
									);
								})}
							</ul>
						</div>
					) : null}
				</span>
			) : null}
			{snapshot.supervisorIssues.length > 0 ? (
				<span className={styles.badgeWrap}>
					<button
						aria-expanded={openPanel === "issue"}
						className={`${styles.badge} ${styles.badgeIssue}`}
						data-zzk-supervisor-issue=""
						onClick={() => setOpenPanel((cur) => (cur === "issue" ? null : "issue"))}
						title={t("detailIssueTitle", snapshot.supervisorIssues.length)}
						type="button"
					>
						<span aria-hidden="true" className={`${styles.dot} ${styles.dotIssue}`} />
						{t("supervisorIssueBadge", snapshot.supervisorIssues.length)}
					</button>
					{openPanel === "issue" ? (
						<div className={styles.popover} role="dialog">
							<div className={styles.popoverHead}>
								<span>{t("detailIssueTitle", snapshot.supervisorIssues.length)}</span>
								<button className={styles.popoverClose} onClick={() => setOpenPanel(null)} type="button">
									{t("detailClose")}
								</button>
							</div>
							<ul className={styles.detailList}>
								{snapshot.supervisorIssues.map((item, idx) => {
									const canJump = Boolean(side && item.toolCallId);
									const body = (
										<span className={styles.detailItemBody}>
											<span className={styles.detailMain}>{item.tool || t("unknownTool")}</span>
											<span className={styles.detailSub}>{item.text}</span>
										</span>
									);
									return (
										<li key={idx}>
											{canJump ? (
												<button
													className={styles.detailItemBtn}
													data-zzk-jump-step={item.toolCallId}
													onClick={() => jumpToStep(item.toolCallId, "issue")}
													title={t("detailJumpHint")}
													type="button"
												>
													{body}
													<span aria-hidden="true" className={styles.detailChevron}>›</span>
												</button>
											) : (
												<div className={styles.detailItem}>{body}</div>
											)}
										</li>
									);
								})}
							</ul>
						</div>
					) : null}
				</span>
			) : null}
		</span>
	);
}

function AnswerMetricsLayer(props: LayerProps) {
	const { BuiltIn, place } = props;
	return (
		<BuiltIn
			{...props}
			timeNode={
				<span className={styles.timeAndMetrics}>
					{place === undefined ? null : <AnswerMetricsBadge answerKey={props.answer.key} place={place} />}
					<span className={styles.timeEnd}>{props.timeNode}</span>
				</span>
			}
		/>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(Components, [componentOf(AnswerMetricsToken, AnswerMetricsLayer)]);
});
