// Full-screen Focus+Context Whiteboard Branch Tree (0.5.0).
// - Starts cleanly below native desktop titlebar controls (via frame.module.css CSS vars).
// - Fetches real user question + assistant reply for EVERY fork anchor directly from the worker (`anchorPreviews`).
// - Expanding Main or any branch grows THAT node inline inside the tree at scale(1), while all siblings and other
//   groups shrink into compact summary pills and reflow cleanly with all Bezier tree lines preserved (zero popups!).
import { Button, IconButton, Notice, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	ArrowBackIcon,
	ArrowUpwardIcon,
	AutoAwesomeIcon,
	createPortal,
	EditIcon,
	ErrorLine,
	ForumIcon,
	type Held,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	SessionComposer,
	type SessionComposerHandle,
	Transcript,
	TranscriptDock,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type Bringing, BringSheet } from "./bring.tsx";
import type { AnchorPreview, Thread, Threads } from "./contract.ts";
import { messages } from "./messages.ts";
import { InThread } from "./own.web.ts";
import { OtherModel, useInfo } from "./pane.tsx";
import { useOffered } from "./shared/model-names.ts";
import styles from "./whiteboard-desk.module.css";

type HeldThreads = Held<typeof Threads, readonly ["threads"]>;
type Camera = { readonly x: number; readonly y: number; readonly scale: number };
type Point = { readonly x: number; readonly y: number };
type PosMap = Readonly<Record<string, Point>>;
type ExpandedKey = { readonly kind: "main" } | { readonly kind: "thread"; readonly conversation: ConversationKey };

const VIEW_READ = ["view"] as const;
const LATEST_PREVIEW_LIMIT = 14;
const DRAG_THRESHOLD_PX = 5;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.65;

// Overview card geometry
const PAD_X = 56;
const PAD_Y = 48;
const COL_GAP = 104;
const ROOT_W = 264;
const ROOT_H = 104;
const ROOT_COMPACT_W = 216;
const ROOT_COMPACT_H = 48;

const ANCHOR_W = 280;
const ANCHOR_H = 128;
const ANCHOR_COMPACT_W = 216;
const ANCHOR_COMPACT_H = 44;

const BRANCH_W = 304;
const BRANCH_H = 144;
const BRANCH_COMPACT_W = 236;
const BRANCH_COMPACT_H = 44;

const BRANCH_GAP_Y = 18;
const COMPACT_BRANCH_GAP_Y = 10;
const GROUP_GAP_Y = 36;
const COMPACT_GROUP_GAP_Y = 20;
const ROOT_GAP_Y = 40;

type EntryLike = {
	readonly id?: number;
	readonly model?: readonly {
		readonly role?: string;
		readonly content?: readonly { readonly type?: string; readonly text?: string }[];
	}[];
};

type PlacedRect = {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
	readonly compact: boolean;
	readonly expanded: boolean;
};

type PlacedGroup = {
	readonly answer: number;
	readonly threads: readonly Thread[];
	readonly anchor: PlacedRect;
	readonly branches: readonly { readonly thread: Thread; readonly rect: PlacedRect }[];
};

type TreeLayout = {
	readonly width: number;
	readonly height: number;
	readonly root: PlacedRect;
	readonly groups: readonly PlacedGroup[];
};

function posStorageKey(session: SessionId): string {
	return `ultimate.threads.desk.pos.v2:${session}`;
}

function loadSavedPositions(session: SessionId): PosMap {
	try {
		const raw = localStorage.getItem(posStorageKey(session));
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object") return {};
		const clean: Record<string, Point> = {};
		for (const [key, val] of Object.entries(parsed)) {
			if (
				val &&
				typeof val === "object" &&
				typeof (val as Point).x === "number" &&
				typeof (val as Point).y === "number" &&
				Number.isFinite((val as Point).x) &&
				Number.isFinite((val as Point).y)
			) {
				clean[key] = { x: (val as Point).x, y: (val as Point).y };
			}
		}
		return clean;
	} catch {
		return {};
	}
}

function savePositions(session: SessionId, positions: PosMap): void {
	try {
		if (Object.keys(positions).length === 0) localStorage.removeItem(posStorageKey(session));
		else localStorage.setItem(posStorageKey(session), JSON.stringify(positions));
	} catch {
		// ignore quota errors
	}
}

function formatAnchorTime(ms: number): string {
	const d = new Date(ms);
	const now = new Date();
	const hh = String(d.getHours()).padStart(2, "0");
	const mm = String(d.getMinutes()).padStart(2, "0");
	const sameDay =
		d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
	if (sameDay) return `${hh}:${mm}`;
	const mo = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${mo}-${day} ${hh}:${mm}`;
}

function cleanExcerpt(raw: string, maxLen = 120): string {
	return raw
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/[#>*_`~]+/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, maxLen);
}

function extractEntryText(entry: EntryLike | undefined): string {
	if (!entry || !Array.isArray(entry.model)) return "";
	for (let i = entry.model.length - 1; i >= 0; i -= 1) {
		const msg = entry.model[i];
		if (!msg || typeof msg !== "object" || (msg.role !== "assistant" && msg.role !== "user")) continue;
		const text = Array.isArray(msg.content)
			? msg.content
					.filter((p) => p?.type === "text" && typeof p.text === "string")
					.map((p) => p.text ?? "")
					.join(" ")
			: "";
		const cleaned = cleanExcerpt(text, 120);
		if (cleaned) return cleaned;
	}
	return "";
}

/** Fetches real user question + assistant reply for EVERY fork anchor straight from the worker's durable store. */
export function useAnchorPreviews(held: HeldThreads, answerCount: number): ReadonlyMap<number, AnchorPreview> {
	const readFn = held.can.read?.anchorPreviews;
	const action = useAction(held.can.read);
	const [map, setMap] = useState<ReadonlyMap<number, AnchorPreview>>(() => new Map());
	const loadedForRef = useRef(-1);

	useEffect(() => {
		if (!readFn || answerCount === 0) return;
		if (loadedForRef.current === answerCount) return;
		loadedForRef.current = answerCount;
		let cancelled = false;
		void action.overlap((ctx) => readFn({}, ctx)).then((res) => {
			if (cancelled || res.kind !== "done") return;
			const next = new Map<number, AnchorPreview>();
			for (const p of res.value.previews) next.set(p.answer, p);
			setMap(next);
		});
		return () => {
			cancelled = true;
		};
	}, [readFn, action.overlap, answerCount]);

	return map;
}

/** Lazy latest-message fetcher for newest open branch preview cards. */
function ThreadPreviewText({
	session,
	conversation,
	enabled,
	fallback,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly enabled: boolean;
	readonly fallback: string;
}) {
	const hold = useHeld(AgentConversation, enabled ? { session, conversation } : undefined, VIEW_READ);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const action = useAction(reader);
	const [preview, setPreview] = useState<string>("");
	const loadedRef = useRef("");

	useEffect(() => {
		if (!reader || !enabled) return;
		const sig = `${session}:${conversation}`;
		if (loadedRef.current === sig) return;
		loadedRef.current = sig;
		let cancelled = false;
		void (async () => {
			const res = await action.overlap((ctx) => reader.entries({ order: "descending", limit: 12 }, ctx));
			if (cancelled || res.kind !== "done") return;
			const items = res.value.items as readonly EntryLike[];
			for (const entry of items) {
				const text = extractEntryText(entry);
				if (text) {
					setPreview(text);
					break;
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [reader, action.overlap, session, conversation, enabled]);

	const text = preview || fallback;
	return <div className={`${styles.branchPreview} ${preview ? "" : styles.branchPreviewMuted}`}>{text}</div>;
}

/** Computes a Focus+Context tree layout: expanding one node grows it inline while siblings shrink cleanly with zero overlap. */
function buildTreeLayout(
	threads: readonly Thread[],
	expanded: ExpandedKey | undefined,
	customPositions: PosMap,
	vpSize: { readonly w: number; readonly h: number },
): TreeLayout {
	const isFocusMode = expanded !== undefined;
	const expW = Math.min(Math.max(480, Math.round(vpSize.w * 0.48)), 660, Math.max(360, vpSize.w - 380));
	const expH = Math.min(Math.max(460, Math.round(vpSize.h * 0.78)), 700, Math.max(380, vpSize.h - 92));

	const grouped = new Map<number, Thread[]>();
	for (const thread of threads) {
		const bucket = grouped.get(thread.answer);
		if (bucket) bucket.push(thread);
		else grouped.set(thread.answer, [thread]);
	}
	const sortedAnswers = [...grouped.keys()].sort((a, b) => a - b);

	const rootExpanded = expanded?.kind === "main";
	const rootW = rootExpanded ? expW : isFocusMode ? ROOT_COMPACT_W : ROOT_W;
	const rootH = rootExpanded ? expH : isFocusMode ? ROOT_COMPACT_H : ROOT_H;

	// Column 0 holds anchors (and Main at top). In focus mode, column 0 widens only enough for the active anchor!
	const activeThreadAnswer =
		expanded?.kind === "thread" ? threads.find((th) => th.conversation === expanded.conversation)?.answer : undefined;
	const col0W = rootExpanded ? rootW : isFocusMode ? ANCHOR_W : ANCHOR_W;
	const branchX = PAD_X + col0W + COL_GAP;

	// In overview mode, respect custom dragged positions freely; in focus mode, reflow cleanly so nothing overlaps!
	const applyCustom = (key: string, x: number, y: number): Point => {
		if (isFocusMode) return { x, y };
		return customPositions[key] ?? { x, y };
	};

	const rootPos = applyCustom("root", PAD_X, PAD_Y);
	const root: PlacedRect = {
		x: rootPos.x,
		y: rootPos.y,
		w: rootW,
		h: rootH,
		compact: isFocusMode && !rootExpanded,
		expanded: rootExpanded,
	};

	let cursorY = PAD_Y + rootH + (isFocusMode ? 28 : ROOT_GAP_Y);
	let maxRight = root.x + root.w;
	const groups: PlacedGroup[] = [];

	for (const answer of sortedAnswers) {
		const list = [...(grouped.get(answer) ?? [])].sort((a, b) => a.startedAt - b.startedAt);
		const isFocusedGroup = activeThreadAnswer === answer;
		const aCompact = isFocusMode && !isFocusedGroup;
		const aW = aCompact ? ANCHOR_COMPACT_W : ANCHOR_W;
		const aH = aCompact ? ANCHOR_COMPACT_H : ANCHOR_H;
		const bGap = isFocusMode ? COMPACT_BRANCH_GAP_Y : BRANCH_GAP_Y;

		const branchSizes = list.map((thread) => {
			const bExpanded = expanded?.kind === "thread" && expanded.conversation === thread.conversation;
			const bCompact = isFocusMode && !bExpanded;
			return {
				thread,
				expanded: bExpanded,
				compact: bCompact,
				w: bExpanded ? expW : bCompact ? BRANCH_COMPACT_W : BRANCH_W,
				h: bExpanded ? expH : bCompact ? BRANCH_COMPACT_H : BRANCH_H,
			};
		});

		const totalBranchH = branchSizes.reduce((acc, s, i) => acc + s.h + (i > 0 ? bGap : 0), 0);
		const groupH = Math.max(aH, totalBranchH);

		// Align anchor with the expanded branch card if inside this group; otherwise vertically center on group!
		const focusedIdx = branchSizes.findIndex((s) => s.expanded);
		let branchY = cursorY + Math.round((groupH - totalBranchH) / 2);
		const branchRects: { readonly thread: Thread; readonly rect: PlacedRect }[] = [];
		let focusedCenterY: number | undefined;
		for (const item of branchSizes) {
			const pos = applyCustom(`thread:${item.thread.conversation}`, branchX, branchY);
			const rect: PlacedRect = { x: pos.x, y: pos.y, w: item.w, h: item.h, compact: item.compact, expanded: item.expanded };
			branchRects.push({ thread: item.thread, rect });
			if (pos.x + item.w > maxRight) maxRight = pos.x + item.w;
			if (item.expanded) focusedCenterY = pos.y + Math.round(item.h * 0.22);
			branchY += item.h + bGap;
		}

		const rawAnchorY =
			focusedIdx >= 0 && focusedCenterY !== undefined
				? Math.max(cursorY, focusedCenterY - Math.round(aH / 2))
				: cursorY + Math.round((groupH - aH) / 2);
		const anchorX = isFocusMode && !isFocusedGroup ? PAD_X + (col0W - aW) : PAD_X;
		const aPos = applyCustom(`anchor:${answer}`, anchorX, rawAnchorY);
		const anchor: PlacedRect = { x: aPos.x, y: aPos.y, w: aW, h: aH, compact: aCompact, expanded: false };
		if (anchor.x + anchor.w > maxRight) maxRight = anchor.x + anchor.w;

		groups.push({ answer, threads: list, anchor, branches: branchRects });
		cursorY += groupH + (isFocusMode ? COMPACT_GROUP_GAP_Y : GROUP_GAP_Y);
	}

	const width = maxRight + PAD_X;
	const height = Math.max(cursorY + PAD_Y, root.y + root.h + PAD_Y);
	return { width, height, root, groups };
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
	const cp = Math.max(44, Math.abs(x2 - x1) * 0.48);
	return `M ${x1} ${y1} C ${x1 + cp} ${y1}, ${x2 - cp} ${y2}, ${x2} ${y2}`;
}

export function WhiteboardDesk({
	session,
	main,
	held,
	initialExpanded,
	onClose,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly held: HeldThreads;
	readonly initialExpanded?: ConversationKey;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { infoOf } = useOffered(session);
	const deskAction = useAction(held);
	const { threads } = held.data;
	const { send } = held.can;

	const [query, setQuery] = useState("");
	const [hideClosed, setHideClosed] = useState(false);
	const [positions, setPositions] = useState<PosMap>(() => loadSavedPositions(session));
	const [expanded, setExpanded] = useState<ExpandedKey | undefined>(() =>
		initialExpanded ? { kind: "thread", conversation: initialExpanded } : undefined,
	);
	const [hoveredAnchor, setHoveredAnchor] = useState<number | undefined>();
	const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
	const [panning, setPanning] = useState(false);
	const [vpSize, setVpSize] = useState<{ w: number; h: number }>({ w: 1200, h: 720 });
	const [topInset, setTopInset] = useState(0);

	// Measure the real native/chrome title bar bottom so the portal never covers macOS traffic lights,
	// history back/forward pills, or workspace switchers (frame sets --title-row-block-size below :root).
	useLayoutEffect(() => {
		const measure = () => {
			const rootCs = getComputedStyle(document.documentElement);
			const tbY = Number.parseFloat(rootCs.getPropertyValue("--titlebar-area-y")) || 0;
			const tbH = Number.parseFloat(rootCs.getPropertyValue("--titlebar-area-height")) || 0;
			const barEl = document.querySelector("[data-title-bar]");
			const barBottom = barEl ? barEl.getBoundingClientRect().bottom : 0;
			const rowEl = document.querySelector("[data-bar='row']");
			const rowH = rowEl ? Number.parseFloat(getComputedStyle(rowEl).getPropertyValue("--title-row-block-size")) || 0 : 0;
			setTopInset(Math.ceil(Math.max(0, tbY + tbH, barBottom, rowH)));
		};
		measure();
		window.addEventListener("resize", measure);
		return () => window.removeEventListener("resize", measure);
	}, []);

	const viewportRef = useRef<HTMLDivElement>(null);
	const panRef = useRef<{ pointerId: number; startX: number; startY: number; camX: number; camY: number } | undefined>(
		undefined,
	);
	const nodeDragRef = useRef<
		| {
				pointerId: number;
				nodeKey: string;
				startX: number;
				startY: number;
				originX: number;
				originY: number;
				moved: boolean;
				onClick: () => void;
		  }
		| undefined
	>(undefined);
	const initialFitDoneRef = useRef(false);

	const visibleThreads = useMemo(() => {
		const expConv = expanded?.kind === "thread" ? expanded.conversation : undefined;
		const written = threads.filter((each) => each.title !== "" || each.conversation === expConv);
		return hideClosed ? written.filter((each) => !each.closed || each.conversation === expConv) : written;
	}, [threads, hideClosed, expanded]);

	const distinctAnswerCount = useMemo(
		() => new Set(threads.map((th) => th.answer)).size,
		[threads],
	);
	const anchorPreviews = useAnchorPreviews(held, distinctAnswerCount);

	const previewEnabledSet = useMemo(() => {
		const sortedOpen = [...visibleThreads]
			.filter((th) => !th.closed && th.title !== "")
			.sort((a, b) => b.startedAt - a.startedAt);
		return new Set(sortedOpen.slice(0, LATEST_PREVIEW_LIMIT).map((th) => th.conversation));
	}, [visibleThreads]);

	const layout = useMemo(
		() => buildTreeLayout(visibleThreads, expanded, positions, vpSize),
		[visibleThreads, expanded, positions, vpSize],
	);

	// Measure viewport continuously.
	useLayoutEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const measure = () => setVpSize({ w: vp.clientWidth, h: vp.clientHeight });
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(vp);
		return () => ro.disconnect();
	}, []);

	// Center camera directly on the expanded node at scale(1) so text & composer are 100% unscaled native pixels!
	const centerOnExpanded = useCallback(
		(target: ExpandedKey, currentLayout: TreeLayout, size: { w: number; h: number }) => {
			if (size.w <= 0 || size.h <= 0) return;
			if (target.kind === "main") {
				const r = currentLayout.root;
				setCamera({
					scale: 1,
					x: Math.round(size.w * 0.42 - r.w / 2 - r.x),
					y: Math.round(Math.max(24, (size.h - r.h) / 2) - r.y),
				});
				return;
			}
			for (const g of currentLayout.groups) {
				const found = g.branches.find((b) => b.thread.conversation === target.conversation);
				if (found) {
					const r = found.rect;
					// Bias slightly right so its parent anchor card stays clearly visible right beside it!
					const groupLeft = g.anchor.x;
					const focusSpanW = r.x + r.w - groupLeft;
					const x =
						focusSpanW + 64 <= size.w
							? Math.round((size.w - focusSpanW) / 2 - groupLeft)
							: Math.round(size.w - r.w - 36 - r.x);
					const y = Math.round(Math.max(20, (size.h - r.h) / 2) - r.y);
					setCamera({ scale: 1, x, y });
					return;
				}
			}
		},
		[],
	);

	const focusNewest = useCallback(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		if (vw <= 0 || vh <= 0) return;
		if (layout.groups.length === 0) {
			setCamera({
				x: Math.round((vw - layout.root.w) / 2 - layout.root.x),
				y: Math.round(vh / 3 - layout.root.y),
				scale: 1,
			});
			return;
		}
		const scale = 0.92;
		const lastGroup = layout.groups[layout.groups.length - 1];
		const anchor = lastGroup.anchor;
		const spanW = ANCHOR_W + COL_GAP + BRANCH_W;
		const centerX = anchor.x + spanW / 2;
		const targetY = Math.max(PAD_Y + 120, anchor.y + anchor.h / 2);
		setCamera({
			x: Math.round(vw / 2 - centerX * scale),
			y: Math.round(Math.min(40, vh * 0.52 - targetY * scale)),
			scale,
		});
	}, [layout]);

	const fitToView = useCallback(() => {
		setExpanded(undefined);
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		if (vw <= 0 || vh <= 0) return;
		const overview = buildTreeLayout(visibleThreads, undefined, positions, { w: vw, h: vh });
		const scale = Math.max(MIN_ZOOM, Math.min(1, Math.min((vw - 72) / overview.width, (vh - 88) / overview.height)));
		setCamera({
			x: Math.round((vw - overview.width * scale) / 2),
			y: Math.round(Math.max(24, (vh - overview.height * scale) / 2)),
			scale,
		});
	}, [visibleThreads, positions]);

	useLayoutEffect(() => {
		if (initialFitDoneRef.current) return;
		const vp = viewportRef.current;
		if (!vp || vp.clientWidth === 0) return;
		initialFitDoneRef.current = true;
		if (expanded) centerOnExpanded(expanded, layout, { w: vp.clientWidth, h: vp.clientHeight });
		else focusNewest();
	}, [expanded, layout, centerOnExpanded, focusNewest]);

	// Re-center smoothly whenever the user selects a different node to expand!
	const lastExpandedRef = useRef<string>("");
	useLayoutEffect(() => {
		const sig = expanded ? (expanded.kind === "main" ? "main" : expanded.conversation) : "";
		if (sig === lastExpandedRef.current) return;
		lastExpandedRef.current = sig;
		if (expanded) centerOnExpanded(expanded, layout, vpSize);
	}, [expanded, layout, vpSize, centerOnExpanded]);

	// Wheel: let expanded live chat scroll naturally; zooming out from focus mode gracefully collapses to overview.
	useEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const onWheel = (event: WheelEvent) => {
			if ((event.target as HTMLElement).closest("[data-wb-expanded]")) return;
			event.preventDefault();
			const rect = vp.getBoundingClientRect();
			if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) >= 4) {
				const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
				const mx = event.clientX - rect.left;
				const my = event.clientY - rect.top;
				if (expanded !== undefined && factor < 1) {
					setExpanded(undefined);
				}
				setCamera((prev) => {
					const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.scale * factor));
					const ratio = nextScale / prev.scale;
					return { scale: nextScale, x: mx - (mx - prev.x) * ratio, y: my - (my - prev.y) * ratio };
				});
			} else {
				setCamera((prev) => ({ ...prev, x: prev.x - event.deltaX, y: prev.y - event.deltaY }));
			}
		};
		vp.addEventListener("wheel", onWheel, { passive: false });
		return () => vp.removeEventListener("wheel", onWheel);
	}, [expanded]);

	// Escape collapses active expanded card first, then returns to main chat.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (document.activeElement?.closest("[role='dialog']")) {
				// Ignore only nested dialogs (BringSheet / RenameSheet), not our own desk!
				const nested = [...document.querySelectorAll("[role='dialog']")].some(
					(el) => !el.hasAttribute("data-whiteboard-desk") && el.contains(document.activeElement),
				);
				if (nested) return;
			}
			if (expanded !== undefined) {
				event.preventDefault();
				setExpanded(undefined);
			} else {
				event.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [expanded, onClose]);

	const updateNodePos = useCallback(
		(key: string, next: Point) => {
			setPositions((prev) => {
				const updated = { ...prev, [key]: { x: Math.round(next.x), y: Math.round(next.y) } };
				savePositions(session, updated);
				return updated;
			});
		},
		[session],
	);

	const resetLayout = () => {
		setExpanded(undefined);
		setPositions({});
		savePositions(session, {});
		setTimeout(focusNewest, 0);
	};

	const zoomBy = (factor: number) => {
		if (expanded !== undefined && factor < 1) setExpanded(undefined);
		const cx = vpSize.w / 2;
		const cy = vpSize.h / 2;
		setCamera((prev) => {
			const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.scale * factor));
			const ratio = nextScale / prev.scale;
			return { scale: nextScale, x: cx - (cx - prev.x) * ratio, y: cy - (cy - prev.y) * ratio };
		});
	};

	const startNewLatestBranch = async () => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.startLatest({}, ctx));
		if (res.kind === "done") setExpanded({ kind: "thread", conversation: res.value.conversation });
	};

	const forkSiblingFromAnswer = async (answer: number) => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.start({ answer }, ctx));
		if (res.kind === "done") setExpanded({ kind: "thread", conversation: res.value.conversation });
	};

	const onViewportPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		const target = event.target as HTMLElement;
		if (target.closest("button") || target.closest("[data-wb-expanded]") || target.closest("[data-wb-card]")) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		panRef.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			camX: camera.x,
			camY: camera.y,
		};
		setPanning(true);
	};

	const onViewportPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const p = panRef.current;
		if (p && p.pointerId === event.pointerId) {
			setCamera((prev) => ({
				...prev,
				x: p.camX + (event.clientX - p.startX),
				y: p.camY + (event.clientY - p.startY),
			}));
			return;
		}
		const n = nodeDragRef.current;
		if (n && n.pointerId === event.pointerId) {
			const dx = event.clientX - n.startX;
			const dy = event.clientY - n.startY;
			if (!n.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) n.moved = true;
			if (n.moved && expanded === undefined) {
				updateNodePos(n.nodeKey, { x: n.originX + dx / camera.scale, y: n.originY + dy / camera.scale });
			}
		}
	};

	const onViewportPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
		const p = panRef.current;
		if (p && p.pointerId === event.pointerId) {
			panRef.current = undefined;
			setPanning(false);
			try {
				event.currentTarget.releasePointerCapture(event.pointerId);
			} catch {
				// ignore
			}
			return;
		}
		const n = nodeDragRef.current;
		if (n && n.pointerId === event.pointerId) {
			nodeDragRef.current = undefined;
			if (!n.moved) n.onClick();
		}
	};

	const bindNodeAction = (nodeKey: string, rect: PlacedRect, onClick: () => void) => ({
		onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
			if (event.button !== 0 || rect.expanded) return;
			event.stopPropagation();
			nodeDragRef.current = {
				pointerId: event.pointerId,
				nodeKey,
				startX: event.clientX,
				startY: event.clientY,
				originX: rect.x,
				originY: rect.y,
				moved: false,
				onClick,
			};
		},
	});

	const activeThread =
		expanded?.kind === "thread" ? threads.find((each) => each.conversation === expanded.conversation) : undefined;
	const closedTotal = threads.filter((each) => each.title !== "" && each.closed).length;
	const writtenTotal = threads.filter((each) => each.title !== "").length;
	const normalizedQuery = query.trim().toLowerCase();
	const activeAnchor = hoveredAnchor ?? activeThread?.answer;
	const stageTransform =
		expanded !== undefined
			? `translate(${camera.x}px, ${camera.y}px)`
			: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;

	const content = (
		<div
			className={styles.backdrop}
			data-whiteboard-desk=""
			role="dialog"
			aria-label={t("deskTitle")}
			aria-modal="true"
			style={topInset > 0 ? { insetBlockStart: `${topInset}px` } : undefined}
		>
			<header className={styles.topbar}>
				<button className={styles.backBtn} data-wb-close="" onClick={onClose} type="button">
					<ArrowBackIcon />
					<span>{t("deskBack")}</span>
				</button>
				<div className={styles.brandGroup}>
					<span className={styles.brandTitle}>{t("deskTitle")}</span>
					<span className={styles.brandMeta}>{t("treeRootMeta", writtenTotal, layout.groups.length)}</span>
				</div>
				<span className={styles.spacer} />
				<input
					aria-label={t("treeSearchPlaceholder")}
					className={styles.search}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={t("treeSearchPlaceholder")}
					type="search"
					value={query}
				/>
				{closedTotal > 0 ? (
					<button
						aria-pressed={hideClosed}
						className={styles.toolBtn}
						data-wb-hide-closed=""
						onClick={() => setHideClosed((v) => !v)}
						type="button"
					>
						{t("treeHideClosed", closedTotal)}
					</button>
				) : null}
				<button className={styles.toolBtn} data-wb-auto-layout="" onClick={resetLayout} type="button">
					{t("deskAutoLayout")}
				</button>
				<div className={styles.zoomGroup}>
					<button aria-label={t("treeZoomOut")} className={styles.toolBtn} onClick={() => zoomBy(1 / 1.2)} type="button">
						−
					</button>
					<button
						aria-label={t("treeResetZoom")}
						className={`${styles.toolBtn} ${styles.zoomReadout}`}
						onClick={() => setCamera((prev) => ({ ...prev, scale: 1 }))}
						type="button"
					>
						{expanded !== undefined ? "100%" : `${Math.round(camera.scale * 100)}%`}
					</button>
					<button aria-label={t("treeZoomIn")} className={styles.toolBtn} onClick={() => zoomBy(1.2)} type="button">
						+
					</button>
					<button className={styles.toolBtn} data-wb-fit="" onClick={fitToView} type="button">
						{t("treeFit")}
					</button>
				</div>
				{send ? (
					<button
						className={styles.primaryBtn}
						data-wb-new-branch=""
						disabled={deskAction.pending}
						onClick={() => void startNewLatestBranch()}
						type="button"
					>
						+ {t("deskNewBranch")}
					</button>
				) : null}
			</header>

			<ErrorLine text={deskAction.error} />

			<div
				className={`${styles.viewport} ${panning ? styles.viewportDragging : ""}`}
				data-wb-viewport=""
				onClick={(e) => {
					const target = e.target as HTMLElement;
					if (target.closest("[data-wb-expanded]") || target.closest("[data-wb-card]") || target.closest("button")) {
						return;
					}
					if (expanded !== undefined) setExpanded(undefined);
				}}
				onPointerCancel={onViewportPointerUp}
				onPointerDown={onViewportPointerDown}
				onPointerMove={onViewportPointerMove}
				onPointerUp={onViewportPointerUp}
				ref={viewportRef}
			>
				<div
					className={styles.stage}
					style={{
						inlineSize: `${layout.width}px`,
						blockSize: `${layout.height}px`,
						transform: stageTransform,
					}}
				>
					{/* Dynamic SVG tree connectors — always stay connected directly to every node's live port! */}
					<svg aria-hidden="true" className={styles.edges} height={layout.height} width={layout.width}>
						{layout.groups.map((g, idx) => {
							const prev = idx === 0 ? layout.root : layout.groups[idx - 1].anchor;
							const x1 = prev.x + prev.w / 2;
							const y1 = prev.y + prev.h;
							const x2 = g.anchor.x + g.anchor.w / 2;
							const y2 = g.anchor.y;
							const d = `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`;
							return (
								<path
									className={`${styles.edgeTrunk} ${activeAnchor === g.answer ? styles.edgeActive : ""}`}
									d={d}
									key={`trunk-${g.answer}`}
								/>
							);
						})}
						{layout.groups.map((g) =>
							g.branches.map(({ thread, rect }) => {
								const d = bezierPath(
									g.anchor.x + g.anchor.w,
									g.anchor.y + g.anchor.h / 2,
									rect.x,
									rect.y + (rect.expanded ? Math.min(112, rect.h / 2) : rect.h / 2),
								);
								const isFocused = rect.expanded || activeAnchor === g.answer;
								const ap = anchorPreviews.get(g.answer);
								const matchQuery =
									!normalizedQuery ||
									thread.title.toLowerCase().includes(normalizedQuery) ||
									thread.by.name.toLowerCase().includes(normalizedQuery) ||
									(ap?.question ?? "").toLowerCase().includes(normalizedQuery) ||
									(ap?.reply ?? "").toLowerCase().includes(normalizedQuery);
								const isDimmed =
									(expanded !== undefined && !rect.expanded && activeAnchor !== g.answer) ||
									(Boolean(normalizedQuery) && !matchQuery);
								return (
									<path
										className={`${styles.edgeBranch} ${isFocused ? styles.edgeActive : ""} ${
											thread.closed ? styles.edgeClosed : ""
										} ${isDimmed ? styles.edgeDimmed : ""}`}
										d={d}
										key={thread.conversation}
									/>
								);
							}),
						)}
					</svg>

					{/* Main session root node (expands INLINE right inside the tree!) */}
					<div
						className={styles.nodeWrap}
						data-wb-card="root"
						data-wb-expanded={layout.root.expanded ? "main" : undefined}
						style={{
							insetInlineStart: `${layout.root.x}px`,
							insetBlockStart: `${layout.root.y}px`,
							inlineSize: `${layout.root.w}px`,
							blockSize: `${layout.root.h}px`,
						}}
						{...bindNodeAction("root", layout.root, () => setExpanded({ kind: "main" }))}
					>
						{layout.root.expanded ? (
							<div className={styles.expandedInlineCard}>
								<ExpandedMainCard
									main={main}
									onCollapse={() => setExpanded(undefined)}
									onForkLatest={send ? () => void startNewLatestBranch() : undefined}
									session={session}
								/>
							</div>
						) : (
							<button
								className={`${styles.rootCard} ${layout.root.compact ? styles.rootCardCompact : ""}`}
								data-wb-root=""
								type="button"
							>
								<div className={styles.rootTitle}>
									<span aria-hidden="true" className={styles.rootDot} />
									<span>{t("treeMainNode")}</span>
								</div>
								{layout.root.compact ? (
									<span className={styles.rootMeta}>{t("treeBranchCount", writtenTotal)}</span>
								) : (
									<>
										<div className={styles.rootMeta}>{t("treeRootMeta", writtenTotal, layout.groups.length)}</div>
										<div className={styles.rootFoot}>
											<span>{t("deskClickToChat")}</span>
											<span>›</span>
										</div>
									</>
								)}
							</button>
						)}
					</div>

					{/* Fork anchor nodes & branch nodes */}
					{layout.groups.map((g) => {
						const preview = anchorPreviews.get(g.answer);
						const anchorKey = `anchor:${g.answer}`;
						const anchorSearchHit =
							!normalizedQuery ||
							(preview?.question ?? "").toLowerCase().includes(normalizedQuery) ||
							(preview?.reply ?? "").toLowerCase().includes(normalizedQuery) ||
							g.threads.some(
								(th) =>
									th.title.toLowerCase().includes(normalizedQuery) ||
									th.by.name.toLowerCase().includes(normalizedQuery),
							);

						return (
							<div key={g.answer}>
								<div
									className={styles.nodeWrap}
									data-wb-card={anchorKey}
									style={{
										insetInlineStart: `${g.anchor.x}px`,
										insetBlockStart: `${g.anchor.y}px`,
										inlineSize: `${g.anchor.w}px`,
										blockSize: `${g.anchor.h}px`,
									}}
									{...bindNodeAction(anchorKey, g.anchor, () => {
										if (send) void forkSiblingFromAnswer(g.answer);
									})}
								>
									<button
										className={`${styles.anchorCard} ${g.anchor.compact ? styles.anchorCardCompact : ""} ${
											activeAnchor === g.answer ? styles.anchorCardActive : ""
										} ${Boolean(normalizedQuery) && !anchorSearchHit ? styles.dimmed : ""}`}
										data-wb-anchor={g.answer}
										onMouseEnter={() => setHoveredAnchor(g.answer)}
										onMouseLeave={() => setHoveredAnchor(undefined)}
										title={send ? t("deskForkFromHere") : undefined}
										type="button"
									>
										{g.anchor.compact ? (
											<>
												<span className={styles.anchorTime}>{formatAnchorTime(g.answer)}</span>
												<span className={styles.anchorCompactLabel}>
													{preview?.question || preview?.reply || t("treeMainReply")}
												</span>
												<span className={styles.anchorCount}>{g.threads.length}</span>
											</>
										) : (
											<>
												<div className={styles.anchorHead}>
													<span className={styles.anchorTime}>{formatAnchorTime(g.answer)}</span>
													<span className={styles.anchorCount}>{t("treeBranchCount", g.threads.length)}</span>
												</div>
												{preview?.question ? (
													<div className={styles.anchorQ}>
														{t("treePromptPrefix")} {preview.question}
													</div>
												) : null}
												<div className={preview?.reply ? styles.anchorA : styles.anchorEmpty}>
													{preview?.reply ? `${t("treeReplyPrefix")} ${preview.reply}` : t("treeMainReply")}
												</div>
											</>
										)}
									</button>
								</div>

								{g.branches.map(({ thread, rect }) => {
									const nodeKey = `thread:${thread.conversation}`;
									const modelName = thread.model
										? (infoOf(thread.model.provider, thread.model.model)?.name ?? thread.model.model)
										: undefined;
									const matches =
										!normalizedQuery ||
										thread.title.toLowerCase().includes(normalizedQuery) ||
										thread.by.name.toLowerCase().includes(normalizedQuery) ||
										(preview?.question ?? "").toLowerCase().includes(normalizedQuery) ||
										(preview?.reply ?? "").toLowerCase().includes(normalizedQuery);
									const dotClass = thread.busy
										? styles.dotBusy
										: thread.closed
											? styles.dotClosed
											: styles.dotOpen;

									return (
										<div
											className={styles.nodeWrap}
											data-wb-card={nodeKey}
											data-wb-expanded={rect.expanded ? thread.conversation : undefined}
											key={thread.conversation}
											style={{
												insetInlineStart: `${rect.x}px`,
												insetBlockStart: `${rect.y}px`,
												inlineSize: `${rect.w}px`,
												blockSize: `${rect.h}px`,
											}}
											{...bindNodeAction(nodeKey, rect, () =>
												setExpanded({ kind: "thread", conversation: thread.conversation }),
											)}
										>
											{rect.expanded ? (
												<div className={styles.expandedInlineCard}>
													<ExpandedThreadCard
														held={held}
														main={main}
														onCollapse={() => setExpanded(undefined)}
														onForkSibling={send ? () => void forkSiblingFromAnswer(thread.answer) : undefined}
														session={session}
														thread={thread}
													/>
												</div>
											) : (
												<button
													className={`${styles.branchCard} ${rect.compact ? styles.branchCardCompact : ""} ${
														thread.closed ? styles.branchClosed : ""
													} ${Boolean(normalizedQuery) && !matches ? styles.dimmed : ""}`}
													data-wb-node={thread.conversation}
													onMouseEnter={() => setHoveredAnchor(g.answer)}
													onMouseLeave={() => setHoveredAnchor(undefined)}
													title={thread.title}
													type="button"
												>
													{rect.compact ? (
														<>
															<span
																aria-hidden="true"
																className={`${styles.statusDot} ${styles.statusDotInline} ${dotClass}`}
															/>
															<span className={styles.branchTitle}>{thread.title || t("untitled")}</span>
															<TimeAgo at={thread.startedAt} className={styles.compactWhen} />
														</>
													) : (
														<>
															<div className={styles.branchTop}>
																<span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} />
																<span className={styles.branchTitle}>{thread.title || t("untitled")}</span>
															</div>
															<ThreadPreviewText
																conversation={thread.conversation}
																enabled={previewEnabledSet.has(thread.conversation)}
																fallback={thread.busy ? t("replying") : t("deskClickToChat")}
																session={session}
															/>
															<div className={styles.branchFoot}>
																<span className={styles.branchMetaTrunc}>
																	{thread.busy ? t("replying") : (modelName ?? t("startedBy", thread.by.name))}
																</span>
																<TimeAgo at={thread.startedAt} />
																<span className={styles.openHint}>{t("deskExpand")}</span>
															</div>
														</>
													)}
												</button>
											)}
										</div>
									);
								})}
							</div>
						);
					})}
				</div>

				<div className={styles.hintBar}>{t("deskHint")}</div>
				<div className={styles.scaleBadge}>{t("deskScaleBadge")}</div>
			</div>
		</div>
	);

	return typeof document === "undefined" ? null : createPortal(content, document.body);
}

function ExpandedMainCard({
	session,
	main,
	onCollapse,
	onForkLatest,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly onCollapse: () => void;
	readonly onForkLatest: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const composer = useRef<SessionComposerHandle>(null);

	return (
		<>
			<div className={styles.expandedHead}>
				<span aria-hidden="true" className={styles.rootDot} />
				<div className={styles.expandedTitleWrap}>
					<span className={styles.expandedTitle}>{t("treeMainNode")}</span>
					<span className={styles.expandedSub}>{t("deskExpandedMainSub")}</span>
				</div>
				<button className={styles.collapseBtn} data-wb-collapse="" onClick={onCollapse} type="button">
					{t("deskCollapse")}
				</button>
			</div>
			<AttachDrop to={composer}>
				<div className={styles.expandedBody}>
					<Transcript conversation={main} onQuote={(quote) => composer.current?.quote(quote)} session={session} />
					<TranscriptDock>
						{onForkLatest ? (
							<div className={styles.expandedActions}>
								<button
									className={`${styles.actionChip} ${styles.actionChipBlue}`}
									onClick={onForkLatest}
									type="button"
								>
									+ {t("deskNewBranch")}
								</button>
							</div>
						) : null}
						<div className={styles.composerPad}>
							<SessionComposer conversation={main} ref={composer} session={session} />
						</div>
					</TranscriptDock>
				</div>
			</AttachDrop>
		</>
	);
}

function ExpandedThreadCard({
	session,
	main,
	thread,
	held,
	onCollapse,
	onForkSibling,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly thread: Thread;
	readonly held: HeldThreads;
	readonly onCollapse: () => void;
	readonly onForkSibling: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const { conversation, closed, title } = thread;
	const { send, archive } = held.can;
	const composer = useRef<SessionComposerHandle>(null);
	const action = useAction(held);
	const sheet = useSheet();
	const { open: openSheet } = sheet;
	const [bringing, setBringing] = useState<Bringing["answer"]>();
	const [sent, setSent] = useState(false);

	const around = useMemo(() => {
		const bring = (answer: Bringing["answer"]) => {
			setSent(false);
			setBringing(answer);
			openSheet("bring");
		};
		return { session, thread, bring: send === undefined ? undefined : bring };
	}, [session, thread, send, openSheet]);

	const setClosed = (next: boolean) =>
		archive === undefined ? undefined : void action.run((ctx) => archive.close({ conversation, closed: next }, ctx));
	const writes = send !== undefined && !closed;
	const offered = useInfo(session, thread.model) !== undefined;
	const dotClass = thread.busy ? styles.dotBusy : thread.closed ? styles.dotClosed : styles.dotOpen;

	return (
		<InThread value={around}>
			<div className={styles.expandedHead}>
				<span aria-hidden="true" className={`${styles.statusDot} ${styles.statusDotInline} ${dotClass}`} />
				<div className={styles.expandedTitleWrap}>
					<span className={styles.expandedTitle}>{title || t("untitled")}</span>
					<span className={styles.expandedSub}>
						{t("deskExpandedSub", formatAnchorTime(thread.answer), thread.by.name)}
					</span>
				</div>
				<div className={styles.headIconRow}>
					{send ? (
						<>
							<IconButton
								aria-label={t("aiRename")}
								density="compact"
								disabled={action.pending}
								onClick={() => void action.run((ctx) => send.autoRename({ conversation }, ctx))}
								title={t("aiRename")}
							>
								<AutoAwesomeIcon />
							</IconButton>
							<IconButton
								aria-label={t("rename")}
								density="compact"
								onClick={() => sheet.open("rename")}
								title={t("rename")}
							>
								<EditIcon />
							</IconButton>
						</>
					) : null}
					{archive && !closed ? (
						<IconButton
							aria-label={t("close")}
							density="compact"
							disabled={action.pending}
							onClick={() => setClosed(true)}
							title={t("close")}
						>
							<ArchiveIcon />
						</IconButton>
					) : null}
					<button className={styles.collapseBtn} data-wb-collapse="" onClick={onCollapse} type="button">
						{t("deskCollapse")}
					</button>
				</div>
			</div>

			<ErrorLine text={action.error} />
			{sent ? (
				<Notice.Root data-threads-sent="" live semantic="information">
					<Notice.Icon />
					<Notice.Title>{t("sent")}</Notice.Title>
					<Notice.Actions>
						<Notice.Close aria-label={t("dismiss")} onClick={() => setSent(false)} />
					</Notice.Actions>
				</Notice.Root>
			) : null}

			<AttachDrop to={composer}>
				<div className={styles.expandedBody} data-transcript-session={session} data-ultimate-session={session}>
					<Transcript
						conversation={conversation}
						onQuote={writes ? (quote) => composer.current?.quote(quote) : undefined}
						session={session}
					/>
					<TranscriptDock>
						{send ? (
							<div className={styles.expandedActions}>
								<button
									className={`${styles.actionChip} ${styles.actionChipGreen}`}
									data-wb-bring=""
									onClick={() => around.bring?.(undefined)}
									type="button"
								>
									<ArrowUpwardIcon />
									<span>{t("bringNote")}</span>
								</button>
								{onForkSibling ? (
									<button
										className={`${styles.actionChip} ${styles.actionChipBlue}`}
										data-wb-fork-sibling=""
										onClick={onForkSibling}
										type="button"
									>
										+ {t("deskForkSibling")}
									</button>
								) : null}
							</div>
						) : null}
						{closed ? (
							<div className={styles.closedBar}>
								<Text>{t("isClosed")}</Text>
								{archive ? (
									<Button hierarchy="secondary" onClick={() => setClosed(false)} pending={action.pending}>
										{t("reopen")}
									</Button>
								) : null}
							</div>
						) : (
							<>
								<OtherModel held={held} main={main} session={session} thread={thread} />
								{writes ? (
									<div className={`${styles.composerPad} ${offered ? styles.composerWrap : ""}`}>
										<SessionComposer conversation={conversation} ref={composer} session={session} />
									</div>
								) : null}
							</>
						)}
					</TranscriptDock>
				</div>
			</AttachDrop>

			{send && sheet.isOpen("rename") ? (
				<RowSheet
					Icon={ForumIcon}
					line={t("startedBy", thread.by.name)}
					onClose={sheet.close}
					onRename={(next, ctx) => send.rename({ conversation, title: next }, ctx)}
					rename="only"
					title={title || t("untitled")}
				>
					{() => null}
				</RowSheet>
			) : null}
			{send && sheet.isOpen("bring") ? (
				<BringSheet
					answer={bringing}
					onClose={sheet.close}
					onSent={() => setSent(true)}
					send={send}
					thread={thread}
				/>
			) : null}
		</InThread>
	);
}
