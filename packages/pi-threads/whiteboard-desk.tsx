// Full-screen Focus+Context Whiteboard Branch Tree (0.6.0).
// - Starts cleanly below native desktop titlebar controls (measures live [data-title-bar] + native CSS vars).
// - Fetches real user question + assistant reply for EVERY fork anchor directly from the worker (`anchorPreviews`).
// - Supports expanding MULTIPLE conversations simultaneously inside the tree at scale(1), governed by a
//   user-configurable LRU limit (default 5, range 1–12, persisted in localStorage). Non-expanded nodes shrink
//   into compact summary pills while all Bezier tree lines stay connected (zero popups!).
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
import { ColumnsDesk } from "./columns-desk.tsx";
import type { AnchorImage, AnchorPreview, Thread, Threads } from "./contract.ts";
import { messages } from "./messages.ts";
import { InThread } from "./own.web.ts";
import { OtherModel, useInfo } from "./pane.tsx";
import { RichPreview, useSessionWorkspaceId } from "./rich-preview.tsx";
import { useOffered } from "./shared/model-names.ts";
import {
	type DensitySpec,
	DESK_SPECS,
	loadLayerDensity,
	saveLayerDensity,
	TREE_DENSITIES,
	type TreeDensity,
} from "./tree-density.ts";
import styles from "./whiteboard-desk.module.css";

export type HeldThreads = Held<typeof Threads, readonly ["threads"]>;
type Camera = { readonly x: number; readonly y: number; readonly scale: number };
type Point = { readonly x: number; readonly y: number };
type PosMap = Readonly<Record<string, Point>>;
export type ExpandedKey = { readonly kind: "main" } | { readonly kind: "thread"; readonly conversation: ConversationKey };

type DeskMode = "columns" | "canvas";
const DESK_MODE_STORAGE_KEY = "ultimate.threads.desk.mode.v1";

function loadDeskMode(): DeskMode {
	try {
		return localStorage.getItem(DESK_MODE_STORAGE_KEY) === "canvas" ? "canvas" : "columns";
	} catch {
		return "columns";
	}
}

function saveDeskMode(mode: DeskMode): void {
	try {
		localStorage.setItem(DESK_MODE_STORAGE_KEY, mode);
	} catch {
		// ignore quota errors
	}
}

const VIEW_READ = ["view"] as const;
const LATEST_PREVIEW_LIMIT = 30;
const DRAG_THRESHOLD_PX = 5;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.65;

// Centralized configurable limit for simultaneously expanded cards.
const DEFAULT_MAX_OPEN = 5;
const MIN_MAX_OPEN = 1;
const MAX_MAX_OPEN = 12;
const MAX_OPEN_STORAGE_KEY = "ultimate.threads.desk.maxOpen.v1";

// Overview & compact card geometry
const PAD_X = 56;
const PAD_Y = 48;
const ROOT_W = 264;
const ROOT_H = 104;
const ROOT_COMPACT_W = 216;
const ROOT_COMPACT_H = 48;

const ANCHOR_COMPACT_W = 216;
const ANCHOR_COMPACT_H = 44;

const BRANCH_COMPACT_W = 236;
const BRANCH_COMPACT_H = 44;

const COMPACT_BRANCH_GAP_Y = 12;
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

export function keyId(key: ExpandedKey): string {
	return key.kind === "main" ? "main" : `thread:${key.conversation}`;
}

function posStorageKey(session: SessionId): string {
	return `ultimate.threads.desk.pos.v2:${session}`;
}

function loadMaxOpen(): number {
	try {
		const raw = localStorage.getItem(MAX_OPEN_STORAGE_KEY);
		if (!raw) return DEFAULT_MAX_OPEN;
		const parsed = Number.parseInt(raw, 10);
		if (!Number.isFinite(parsed)) return DEFAULT_MAX_OPEN;
		return Math.max(MIN_MAX_OPEN, Math.min(MAX_MAX_OPEN, parsed));
	} catch {
		return DEFAULT_MAX_OPEN;
	}
}

function saveMaxOpen(value: number): void {
	try {
		localStorage.setItem(MAX_OPEN_STORAGE_KEY, String(value));
	} catch {
		// ignore quota errors
	}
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

export function formatAnchorTime(ms: number): string {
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

function extractEntryText(entry: EntryLike | undefined, maxLen = 360): string {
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
		const cleaned = cleanExcerpt(text, maxLen);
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

/** Lazy latest-message fetcher for newest open branch preview cards (shared by Tree Canvas & Whiteboard Desk). */
export function ThreadPreviewText({
	session,
	conversation,
	enabled,
	fallback,
	className,
	mutedClassName,
	richMode,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly enabled: boolean;
	readonly fallback: string;
	readonly className?: string;
	readonly mutedClassName?: string;
	readonly richMode?: "compact" | "clamped" | "full";
}) {
	const workspace = useSessionWorkspaceId(session);
	const hold = useHeld(AgentConversation, enabled ? { session, conversation } : undefined, VIEW_READ);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const action = useAction(reader);
	const [preview, setPreview] = useState<string>("");
	const [images, setImages] = useState<readonly AnchorImage[]>([]);
	const loadedRef = useRef("");

	useEffect(() => {
		if (!reader || !enabled) return;
		const sig = `${session}:${conversation}:${richMode ?? "plain"}`;
		if (loadedRef.current === sig) return;
		loadedRef.current = sig;
		let cancelled = false;
		void (async () => {
			const res = await action.overlap((ctx) => reader.entries({ order: "descending", limit: 16 }, ctx));
			if (cancelled || res.kind !== "done") return;
			const items = res.value.items as readonly (EntryLike & { readonly data?: { readonly mentions?: readonly unknown[] } })[];
			let foundText = "";
			const foundImages: AnchorImage[] = [];
			for (const entry of items) {
				if (!foundText) {
					const maxLen = richMode === "full" ? 12_000 : 360;
					const text =
						richMode === "full"
							? extractEntryMarkdown(entry, maxLen)
							: extractEntryText(entry, maxLen);
					if (text) foundText = text;
				}
				if (foundImages.length === 0 && Array.isArray(entry.data?.mentions)) {
					for (const raw of entry.data.mentions) {
						if (!raw || typeof raw !== "object") continue;
						const m = raw as {
							readonly label?: unknown;
							readonly subject?: { readonly machine?: unknown; readonly path?: unknown } | null;
						};
						const label = typeof m.label === "string" ? m.label : "";
						const machine = typeof m.subject?.machine === "string" ? m.subject.machine : "";
						const path = typeof m.subject?.path === "string" ? m.subject.path : "";
						if (!machine || !path || !/\.(png|jpe?g|gif|webp|bmp)$/i.test(`${label} ${path}`)) continue;
						foundImages.push({ machine, path, label: label || "image.png" });
					}
				}
				if (foundText && (foundImages.length > 0 || !richMode)) break;
			}
			if (!cancelled) {
				setPreview(foundText);
				if (foundImages.length > 0) setImages(foundImages);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [reader, action.overlap, session, conversation, enabled, richMode]);

	const text = preview || fallback;
	const baseClass = className ?? styles.branchPreview;
	const mutedClass = mutedClassName ?? styles.branchPreviewMuted;
	if (richMode) {
		return (
			<div className={`${baseClass} ${preview || images.length > 0 ? "" : mutedClass}`}>
				<RichPreview images={images} mode={richMode} text={text} workspace={workspace} />
			</div>
		);
	}
	return <div className={`${baseClass} ${preview ? "" : mutedClass}`}>{text}</div>;
}

function extractEntryMarkdown(entry: EntryLike | undefined, maxLen: number): string {
	if (!entry || !Array.isArray(entry.model)) return "";
	for (let i = entry.model.length - 1; i >= 0; i -= 1) {
		const msg = entry.model[i];
		if (!msg || typeof msg !== "object" || (msg.role !== "assistant" && msg.role !== "user")) continue;
		const raw = Array.isArray(msg.content)
			? msg.content
					.filter((p) => p?.type === "text" && typeof p.text === "string")
					.map((p) => p.text ?? "")
					.join("\n")
					.trim()
			: "";
		if (raw) return raw.length <= maxLen ? raw : `${raw.slice(0, maxLen)}…`;
	}
	return "";
}

function collapsedStorageKey(session: SessionId): string {
	return `ultimate.threads.desk.collapsed.v1:${session}`;
}

function loadCollapsedAnchors(session: SessionId): Set<number> {
	try {
		const raw = localStorage.getItem(collapsedStorageKey(session));
		if (!raw) return new Set();
		const arr = JSON.parse(raw) as unknown;
		if (!Array.isArray(arr)) return new Set();
		return new Set(arr.filter((v): v is number => typeof v === "number" && Number.isFinite(v)));
	} catch {
		return new Set();
	}
}

function saveCollapsedAnchors(session: SessionId, set: ReadonlySet<number>): void {
	try {
		if (set.size === 0) localStorage.removeItem(collapsedStorageKey(session));
		else localStorage.setItem(collapsedStorageKey(session), JSON.stringify([...set]));
	} catch {
		// ignore quota errors
	}
}

/** Computes a Focus+Context tree layout supporting per-layer densities and collapsible per-anchor branch groups. */
function buildTreeLayout(
	threads: readonly Thread[],
	expandedSet: ReadonlySet<string>,
	customPositions: PosMap,
	vpSize: { readonly w: number; readonly h: number },
	anchorSpec: DensitySpec,
	branchSpec: DensitySpec,
	measuredHeights: Readonly<Record<string, number>>,
	anchorAutoHeight: boolean,
	branchAutoHeight: boolean,
	collapsedAnchors: ReadonlySet<number>,
): TreeLayout {
	const expandedCount = expandedSet.size;
	const isFocusMode = expandedCount > 0;
	const single = expandedCount === 1;
	const expW = Math.min(
		Math.max(480, Math.round(vpSize.w * 0.48)),
		single ? 660 : 600,
		Math.max(360, vpSize.w - 380),
	);
	const expH = Math.min(
		Math.max(440, Math.round(vpSize.h * (single ? 0.78 : 0.66))),
		single ? 700 : 580,
		Math.max(360, vpSize.h - 108),
	);

	const grouped = new Map<number, Thread[]>();
	for (const thread of threads) {
		const bucket = grouped.get(thread.answer);
		if (bucket) bucket.push(thread);
		else grouped.set(thread.answer, [thread]);
	}
	const sortedAnswers = [...grouped.keys()].sort((a, b) => a - b);

	const rootExpanded = expandedSet.has("main");
	const rootW = rootExpanded ? expW : isFocusMode ? ROOT_COMPACT_W : ROOT_W;
	const rootH = rootExpanded ? expH : isFocusMode ? ROOT_COMPACT_H : ROOT_H;

	const focusedAnswers = new Set<number>();
	for (const th of threads) {
		if (expandedSet.has(`thread:${th.conversation}`)) focusedAnswers.add(th.answer);
	}

	const col0W = rootExpanded ? Math.max(rootW, anchorSpec.anchorW) : anchorSpec.anchorW;
	const branchX = PAD_X + col0W + branchSpec.colGap;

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
		const isCollapsed = collapsedAnchors.has(answer);
		const isFocusedGroup = focusedAnswers.has(answer);
		const aCompact = isFocusMode && !isFocusedGroup;
		const aW = aCompact ? ANCHOR_COMPACT_W : anchorSpec.anchorW;
		const measuredA = anchorAutoHeight && !aCompact ? measuredHeights[`anchor:${answer}`] : undefined;
		const aH = aCompact ? ANCHOR_COMPACT_H : Math.max(anchorSpec.anchorH, measuredA ?? 0);
		const bGap = isFocusMode ? COMPACT_BRANCH_GAP_Y : branchSpec.branchGapY;

		const branchSizes = isCollapsed
			? []
			: list.map((thread) => {
					const bExpanded = expandedSet.has(`thread:${thread.conversation}`);
					const bCompact = isFocusMode && !bExpanded;
					const measuredB =
						branchAutoHeight && !bExpanded && !bCompact ? measuredHeights[`thread:${thread.conversation}`] : undefined;
					return {
						thread,
						expanded: bExpanded,
						compact: bCompact,
						w: bExpanded ? expW : bCompact ? BRANCH_COMPACT_W : branchSpec.branchW,
						h: bExpanded ? expH : bCompact ? BRANCH_COMPACT_H : Math.max(branchSpec.branchH, measuredB ?? 0),
					};
				});

		const totalBranchH = branchSizes.reduce((acc, s, i) => acc + s.h + (i > 0 ? bGap : 0), 0);
		const groupH = Math.max(aH, totalBranchH);

		let branchY = cursorY + Math.round((groupH - totalBranchH) / 2);
		const branchRects: { readonly thread: Thread; readonly rect: PlacedRect }[] = [];
		let firstExpandedCenterY: number | undefined;
		for (const item of branchSizes) {
			const pos = applyCustom(`thread:${item.thread.conversation}`, branchX, branchY);
			const rect: PlacedRect = {
				x: pos.x,
				y: pos.y,
				w: item.w,
				h: item.h,
				compact: item.compact,
				expanded: item.expanded,
			};
			branchRects.push({ thread: item.thread, rect });
			if (pos.x + item.w > maxRight) maxRight = pos.x + item.w;
			if (item.expanded && firstExpandedCenterY === undefined) {
				firstExpandedCenterY = pos.y + Math.round(item.h * 0.24);
			}
			branchY += item.h + bGap;
		}

		const rawAnchorY =
			firstExpandedCenterY !== undefined
				? Math.max(cursorY, firstExpandedCenterY - Math.round(aH / 2))
				: cursorY + Math.round((groupH - aH) / 2);
		const anchorX = isFocusMode ? PAD_X + (col0W - aW) : PAD_X;
		const aPos = applyCustom(`anchor:${answer}`, anchorX, rawAnchorY);
		const anchor: PlacedRect = { x: aPos.x, y: aPos.y, w: aW, h: aH, compact: aCompact, expanded: false };
		if (anchor.x + anchor.w > maxRight) maxRight = anchor.x + anchor.w;

		groups.push({ answer, threads: list, anchor, branches: branchRects });
		cursorY += groupH + (isFocusMode ? COMPACT_GROUP_GAP_Y : Math.max(anchorSpec.groupGapY, branchSpec.groupGapY));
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
	const workspace = useSessionWorkspaceId(session);
	const { infoOf } = useOffered(session);
	const deskAction = useAction(held);
	const { threads } = held.data;
	const { send } = held.can;

	const [deskMode, setDeskMode] = useState<DeskMode>(() => loadDeskMode());
	const [query, setQuery] = useState("");
	const [hideClosed, setHideClosed] = useState(false);
	const [anchorDensity, setAnchorDensity] = useState<TreeDensity>(() => loadLayerDensity().anchor);
	const [branchDensity, setBranchDensity] = useState<TreeDensity>(() => loadLayerDensity().branch);
	const [collapsedAnchors, setCollapsedAnchors] = useState<ReadonlySet<number>>(() => loadCollapsedAnchors(session));
	const [maxOpen, setMaxOpen] = useState<number>(() => loadMaxOpen());
	const [positions, setPositions] = useState<PosMap>(() => loadSavedPositions(session));
	const [measuredHeights, setMeasuredHeights] = useState<Readonly<Record<string, number>>>({});
	const observersRef = useRef(new Map<string, ResizeObserver>());
	const pendingHeightsRef = useRef<Record<string, number>>({});
	const heightRafRef = useRef<number | undefined>(undefined);
	const stageRef = useRef<HTMLDivElement>(null);
	const cameraRef = useRef<Camera>({ x: 0, y: 0, scale: 1 });
	const panRafRef = useRef<number | undefined>(undefined);
	const wheelCommitTimerRef = useRef<number | undefined>(undefined);
	const anchorAutoHeight = anchorDensity === "full";
	const branchAutoHeight = branchDensity === "full";
	const autoHeight = anchorAutoHeight || branchAutoHeight;

	const selectAnchorDensity = useCallback((next: TreeDensity) => {
		setAnchorDensity(next);
		setBranchDensity((curBranch) => {
			saveLayerDensity({ anchor: next, branch: curBranch });
			return curBranch;
		});
	}, []);

	const selectBranchDensity = useCallback((next: TreeDensity) => {
		setBranchDensity(next);
		setAnchorDensity((curAnchor) => {
			saveLayerDensity({ anchor: curAnchor, branch: next });
			return curAnchor;
		});
	}, []);

	const toggleAnchorBranches = useCallback(
		(answer: number) => {
			setCollapsedAnchors((prev) => {
				const next = new Set(prev);
				if (next.has(answer)) next.delete(answer);
				else next.add(answer);
				saveCollapsedAnchors(session, next);
				return next;
			});
		},
		[session],
	);

	const selectDeskMode = (next: DeskMode) => {
		setDeskMode(next);
		saveDeskMode(next);
	};

	// Batch ResizeObserver measurements into ONE animation frame instead of 45 cascading reflows!
	const registerMeasured = useCallback(
		(key: string, el: HTMLElement | null) => {
			const existing = observersRef.current.get(key);
			if (existing) {
				existing.disconnect();
				observersRef.current.delete(key);
			}
			if (!el || !autoHeight) return;
			const enqueue = () => {
				const rawH = Math.ceil(el.offsetHeight);
				if (rawH <= 0) return;
				pendingHeightsRef.current[key] = rawH;
				if (heightRafRef.current !== undefined) return;
				heightRafRef.current = window.requestAnimationFrame(() => {
					heightRafRef.current = undefined;
					const batch = pendingHeightsRef.current;
					pendingHeightsRef.current = {};
					setMeasuredHeights((prev) => {
						let changed = false;
						const next = { ...prev };
						for (const [k, v] of Object.entries(batch)) {
							if (next[k] !== v) {
								next[k] = v;
								changed = true;
							}
						}
						return changed ? next : prev;
					});
				});
			};
			enqueue();
			const ro = new ResizeObserver(enqueue);
			ro.observe(el);
			observersRef.current.set(key, ro);
		},
		[autoHeight],
	);

	useEffect(() => () => {
		for (const ro of observersRef.current.values()) ro.disconnect();
		observersRef.current.clear();
		if (heightRafRef.current !== undefined) window.cancelAnimationFrame(heightRafRef.current);
		if (panRafRef.current !== undefined) window.cancelAnimationFrame(panRafRef.current);
		if (wheelCommitTimerRef.current !== undefined) window.clearTimeout(wheelCommitTimerRef.current);
	}, []);
	// Ordered oldest -> newest opened (LRU tail is most recently focused).
	const [expandedKeys, setExpandedKeys] = useState<readonly ExpandedKey[]>(() =>
		initialExpanded ? [{ kind: "thread", conversation: initialExpanded }] : [],
	);
	const [hoveredAnchor, setHoveredAnchor] = useState<number | undefined>();
	const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
	const [panning, setPanning] = useState(false);
	const [vpSize, setVpSize] = useState<{ w: number; h: number }>({ w: 1200, h: 720 });
	const [topInset, setTopInset] = useState(0);

	// Measure the live title bar bottom so the portal never covers macOS traffic lights,
	// history pills, or workspace switchers (frame sets --title-row-block-size below :root).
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

	const expandedSet = useMemo(() => new Set(expandedKeys.map(keyId)), [expandedKeys]);
	const latestExpanded = expandedKeys.length > 0 ? expandedKeys[expandedKeys.length - 1] : undefined;
	const latestExpandedId = latestExpanded ? keyId(latestExpanded) : "";
	const isFocusMode = expandedKeys.length > 0;

	const openKey = useCallback(
		(next: ExpandedKey) => {
			const nextId = keyId(next);
			setExpandedKeys((prev) => {
				const without = prev.filter((item) => keyId(item) !== nextId);
				const appended = [...without, next];
				return appended.length > maxOpen ? appended.slice(appended.length - maxOpen) : appended;
			});
		},
		[maxOpen],
	);

	const closeKey = useCallback((targetId: string) => {
		setExpandedKeys((prev) => prev.filter((item) => keyId(item) !== targetId));
	}, []);

	const stepMaxOpen = useCallback((delta: number) => {
		setMaxOpen((prev) => {
			const clamped = Math.max(MIN_MAX_OPEN, Math.min(MAX_MAX_OPEN, prev + delta));
			saveMaxOpen(clamped);
			setExpandedKeys((cur) => (cur.length > clamped ? cur.slice(cur.length - clamped) : cur));
			return clamped;
		});
	}, []);

	const visibleThreads = useMemo(() => {
		const written = threads.filter((each) => each.title !== "" || expandedSet.has(`thread:${each.conversation}`));
		return hideClosed ? written.filter((each) => !each.closed || expandedSet.has(`thread:${each.conversation}`)) : written;
	}, [threads, hideClosed, expandedSet]);

	const distinctAnswerCount = useMemo(() => new Set(threads.map((th) => th.answer)).size, [threads]);
	const allAnswerIds = useMemo(() => [...new Set(visibleThreads.map((th) => th.answer))], [visibleThreads]);
	const allBranchesCollapsed =
		allAnswerIds.length > 0 && allAnswerIds.every((answer) => collapsedAnchors.has(answer));
	const toggleAllBranches = useCallback(() => {
		setCollapsedAnchors(() => {
			const next = allBranchesCollapsed ? new Set<number>() : new Set(allAnswerIds);
			saveCollapsedAnchors(session, next);
			return next;
		});
	}, [allBranchesCollapsed, allAnswerIds, session]);
	const anchorPreviews = useAnchorPreviews(held, distinctAnswerCount);

	const anchorSpec = DESK_SPECS[anchorDensity];
	const branchSpec = DESK_SPECS[branchDensity];
	const spec = anchorSpec;

	const previewEnabledSet = useMemo(() => {
		if (!branchSpec.showPreview) return new Set<string>();
		const sortedOpen = [...visibleThreads]
			.filter((th) => !th.closed && th.title !== "")
			.sort((a, b) => b.startedAt - a.startedAt);
		return new Set(sortedOpen.slice(0, LATEST_PREVIEW_LIMIT).map((th) => th.conversation));
	}, [visibleThreads, branchSpec.showPreview]);

	const layout = useMemo(
		() =>
			buildTreeLayout(
				visibleThreads,
				expandedSet,
				positions,
				vpSize,
				anchorSpec,
				branchSpec,
				measuredHeights,
				anchorAutoHeight,
				branchAutoHeight,
				collapsedAnchors,
			),
		[
			visibleThreads,
			expandedSet,
			positions,
			vpSize,
			anchorSpec,
			branchSpec,
			measuredHeights,
			anchorAutoHeight,
			branchAutoHeight,
			collapsedAnchors,
		],
	);

	useLayoutEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const measure = () => setVpSize({ w: vp.clientWidth, h: vp.clientHeight });
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(vp);
		return () => ro.disconnect();
	}, []);

	const centerOnKey = useCallback(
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
		const spanW = spec.anchorW + spec.colGap + spec.branchW;
		const centerX = anchor.x + spanW / 2;
		const targetY = Math.max(PAD_Y + 120, anchor.y + anchor.h / 2);
		setCamera({
			x: Math.round(vw / 2 - centerX * scale),
			y: Math.round(Math.min(40, vh * 0.52 - targetY * scale)),
			scale,
		});
	}, [layout, spec]);

	const fitToView = useCallback(() => {
		setExpandedKeys([]);
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		if (vw <= 0 || vh <= 0) return;
		const overview = buildTreeLayout(
			visibleThreads,
			new Set(),
			positions,
			{ w: vw, h: vh },
			anchorSpec,
			branchSpec,
			measuredHeights,
			anchorAutoHeight,
			branchAutoHeight,
			collapsedAnchors,
		);
		const scale = Math.max(MIN_ZOOM, Math.min(1, Math.min((vw - 72) / overview.width, (vh - 88) / overview.height)));
		setCamera({
			x: Math.round((vw - overview.width * scale) / 2),
			y: Math.round(Math.max(24, (vh - overview.height * scale) / 2)),
			scale,
		});
	}, [visibleThreads, positions]);

	useLayoutEffect(() => {
		if (deskMode !== "canvas" || initialFitDoneRef.current) return;
		const vp = viewportRef.current;
		if (!vp || vp.clientWidth === 0) return;
		initialFitDoneRef.current = true;
		if (latestExpanded) centerOnKey(latestExpanded, layout, { w: vp.clientWidth, h: vp.clientHeight });
		else focusNewest();
	}, [deskMode, latestExpanded, layout, centerOnKey, focusNewest]);

	// Smoothly pan camera to the newly opened / bumped card at scale(1).
	const prevLatestRef = useRef<string>("");
	const prevCountRef = useRef(0);
	useLayoutEffect(() => {
		const countChanged = expandedKeys.length > prevCountRef.current;
		prevCountRef.current = expandedKeys.length;
		if (latestExpandedId !== prevLatestRef.current) {
			prevLatestRef.current = latestExpandedId;
			if (latestExpanded && (countChanged || expandedKeys.length === 1)) {
				centerOnKey(latestExpanded, layout, vpSize);
			}
		}
	}, [expandedKeys.length, latestExpandedId, latestExpanded, layout, vpSize, centerOnKey]);

	// Auto-open the newest active branch once when launching into Multi-column Desk with 0 panels open
	// so users immediately see live work instead of an empty screen.
	const autoOpenedColRef = useRef(false);
	useEffect(() => {
		if (deskMode !== "columns" || autoOpenedColRef.current || expandedKeys.length > 0) return;
		const latest = [...threads].filter((th) => th.title !== "" && !th.closed).sort((a, b) => b.startedAt - a.startedAt)[0];
		if (!latest) return;
		autoOpenedColRef.current = true;
		openKey({ kind: "thread", conversation: latest.conversation });
	}, [deskMode, expandedKeys.length, threads, openKey]);

	// Keep cameraRef in lockstep whenever React state camera changes.
	useEffect(() => {
		cameraRef.current = camera;
	}, [camera]);

	const applyStageTransformNow = useCallback(
		(next: Camera) => {
			cameraRef.current = next;
			const el = stageRef.current;
			if (!el) return;
			el.style.transform = isFocusMode
				? `translate(${next.x}px, ${next.y}px)`
				: `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
		},
		[isFocusMode],
	);

	const focusOldest = useCallback(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		if (vw <= 0) return;
		const scale = 0.92;
		const spanW = spec.anchorW + spec.colGap + spec.branchW;
		setCamera({ x: Math.round(vw / 2 - (PAD_X + spanW / 2) * scale), y: 24, scale });
	}, [spec]);

	// Wheel: mutate stage transform directly inside rAF for locked 60-120fps zooming, commit React state debounced!
	useEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const onWheel = (event: WheelEvent) => {
			if ((event.target as HTMLElement).closest("[data-wb-expanded]")) return;
			event.preventDefault();
			const rect = vp.getBoundingClientRect();
			const cur = cameraRef.current;
			let next: Camera;
			if (event.ctrlKey || event.metaKey) {
				const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
				const mx = event.clientX - rect.left;
				const my = event.clientY - rect.top;
				if (isFocusMode && factor < 1) setExpandedKeys([]);
				const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cur.scale * factor));
				const ratio = nextScale / cur.scale;
				next = { scale: nextScale, x: mx - (mx - cur.x) * ratio, y: my - (my - cur.y) * ratio };
			} else {
				// Natural wheel/trackpad pan without accidental zoom! Hold Ctrl/Cmd or pinch to zoom.
				next = { ...cur, x: cur.x - event.deltaX, y: cur.y - event.deltaY };
			}
			cameraRef.current = next;
			if (panRafRef.current === undefined) {
				panRafRef.current = window.requestAnimationFrame(() => {
					panRafRef.current = undefined;
					applyStageTransformNow(cameraRef.current);
				});
			}
			if (wheelCommitTimerRef.current !== undefined) window.clearTimeout(wheelCommitTimerRef.current);
			wheelCommitTimerRef.current = window.setTimeout(() => {
				wheelCommitTimerRef.current = undefined;
				setCamera(cameraRef.current);
			}, 120);
		};
		vp.addEventListener("wheel", onWheel, { passive: false });
		return () => vp.removeEventListener("wheel", onWheel);
	}, [isFocusMode, applyStageTransformNow]);

	// Escape collapses the most recently opened card step by step, then exits the desk when none remain.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			const nested = [...document.querySelectorAll("[role='dialog']")].some(
				(el) => !el.hasAttribute("data-whiteboard-desk") && el.contains(document.activeElement),
			);
			if (nested) return;
			if (expandedKeys.length > 0) {
				event.preventDefault();
				setExpandedKeys((prev) => prev.slice(0, -1));
			} else {
				event.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [expandedKeys.length, onClose]);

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
		setExpandedKeys([]);
		setPositions({});
		savePositions(session, {});
		setTimeout(focusNewest, 0);
	};

	const zoomBy = (factor: number) => {
		if (isFocusMode && factor < 1) setExpandedKeys([]);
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
		if (res.kind === "done") openKey({ kind: "thread", conversation: res.value.conversation });
	};

	const forkSiblingFromAnswer = async (answer: number) => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.start({ answer }, ctx));
		if (res.kind === "done") openKey({ kind: "thread", conversation: res.value.conversation });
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
			cameraRef.current = {
				...cameraRef.current,
				x: p.camX + (event.clientX - p.startX),
				y: p.camY + (event.clientY - p.startY),
			};
			if (panRafRef.current === undefined) {
				panRafRef.current = window.requestAnimationFrame(() => {
					panRafRef.current = undefined;
					applyStageTransformNow(cameraRef.current);
				});
			}
			return;
		}
		const n = nodeDragRef.current;
		if (n && n.pointerId === event.pointerId) {
			const dx = event.clientX - n.startX;
			const dy = event.clientY - n.startY;
			if (!n.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) n.moved = true;
			if (n.moved && !isFocusMode) {
				updateNodePos(n.nodeKey, { x: n.originX + dx / cameraRef.current.scale, y: n.originY + dy / cameraRef.current.scale });
			}
		}
	};

	const onViewportPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
		const p = panRef.current;
		if (p && p.pointerId === event.pointerId) {
			panRef.current = undefined;
			setPanning(false);
			setCamera(cameraRef.current);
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

	const activeAnswers = useMemo(() => {
		const set = new Set<number>();
		for (const k of expandedKeys) {
			if (k.kind !== "thread") continue;
			const th = threads.find((each) => each.conversation === k.conversation);
			if (th) set.add(th.answer);
		}
		return set;
	}, [expandedKeys, threads]);

	const closedTotal = threads.filter((each) => each.title !== "" && each.closed).length;
	const writtenTotal = threads.filter((each) => each.title !== "").length;
	const normalizedQuery = query.trim().toLowerCase();
	const stageTransform = isFocusMode
		? `translate(${camera.x}px, ${camera.y}px)`
		: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;

	const densityLabel = (level: TreeDensity) =>
		level === "low"
			? t("densityLow")
			: level === "high"
				? t("densityHigh")
				: level === "full"
					? t("densityFull")
					: t("densityMedium");

	const deskModeBar = (
		<div aria-label={t("deskModeAria")} className={styles.modeSeg} data-desk-mode-switch="" role="group">
			<button
				aria-pressed={deskMode === "columns"}
				className={styles.modeBtn}
				data-desk-mode="columns"
				onClick={() => selectDeskMode("columns")}
				type="button"
			>
				{t("deskModeColumns")}
			</button>
			<button
				aria-pressed={deskMode === "canvas"}
				className={styles.modeBtn}
				data-desk-mode="canvas"
				onClick={() => selectDeskMode("canvas")}
				type="button"
			>
				{t("deskModeCanvas")}
			</button>
		</div>
	);

	if (deskMode === "columns") {
		const colContent = (
			<ColumnsDesk
				allBranchesCollapsed={allBranchesCollapsed}
				anchorDensity={anchorDensity}
				anchorPreviews={anchorPreviews}
				branchDensity={branchDensity}
				collapsedAnchors={collapsedAnchors}
				deskModeBar={deskModeBar}
				expandedKeys={expandedKeys}
				forkError={deskAction.error}
				forkPending={deskAction.pending}
				held={held}
				hideClosed={hideClosed}
				main={main}
				maxOpen={maxOpen}
				onCloseDesk={onClose}
				onCloseKey={closeKey}
				onCollapseAll={() => setExpandedKeys([])}
				onForkFromAnswer={send ? (answer) => void forkSiblingFromAnswer(answer) : undefined}
				onForkLatest={send ? () => void startNewLatestBranch() : undefined}
				onOpenKey={openKey}
				onQueryChange={setQuery}
				onSelectAnchorDensity={selectAnchorDensity}
				onSelectBranchDensity={selectBranchDensity}
				onStepMaxOpen={stepMaxOpen}
				onToggleAllBranches={toggleAllBranches}
				onToggleAnchorBranches={toggleAnchorBranches}
				onToggleHideClosed={() => setHideClosed((v) => !v)}
				query={query}
				session={session}
				topInset={topInset}
			/>
		);
		return typeof document === "undefined" ? null : createPortal(colContent, document.body);
	}

	const content = (
		<div
			className={styles.backdrop}
			data-wb-density={`${anchorDensity}/${branchDensity}`}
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
				{deskModeBar}
				<span className={styles.brandMeta}>{t("treeRootMeta", writtenTotal, layout.groups.length)}</span>
				<span className={styles.spacer} />
				<input
					aria-label={t("treeSearchPlaceholder")}
					className={styles.search}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={t("treeSearchPlaceholder")}
					type="search"
					value={query}
				/>
				<div aria-label={t("densityLayerAnchor")} className={styles.densitySeg} data-wb-density-anchor="" role="group">
					<span className={styles.densityLayerLabel}>{t("densityLayerAnchor")}</span>
					{TREE_DENSITIES.map((level) => (
						<button
							aria-pressed={anchorDensity === level}
							className={styles.densityBtn}
							data-wb-density-anchor-btn={level}
							key={level}
							onClick={() => selectAnchorDensity(level)}
							type="button"
						>
							{densityLabel(level)}
						</button>
					))}
				</div>
				<div aria-label={t("densityLayerBranch")} className={styles.densitySeg} data-wb-density-branch="" role="group">
					<span className={styles.densityLayerLabel}>{t("densityLayerBranch")}</span>
					{TREE_DENSITIES.map((level) => (
						<button
							aria-pressed={branchDensity === level}
							className={styles.densityBtn}
							data-wb-density-branch-btn={level}
							key={level}
							onClick={() => selectBranchDensity(level)}
							type="button"
						>
							{densityLabel(level)}
						</button>
					))}
				</div>
				<button
					aria-pressed={allBranchesCollapsed}
					className={styles.toolBtn}
					data-wb-toggle-all-branches=""
					onClick={toggleAllBranches}
					type="button"
				>
					{allBranchesCollapsed ? t("branchesExpandAll") : t("branchesCollapseAll")}
				</button>
				<div aria-label={t("deskMaxOpenAria")} className={styles.limitGroup} data-wb-limit-control="">
					<span className={styles.limitLabel}>{t("deskOpenLimit", expandedKeys.length, maxOpen)}</span>
					<button
						aria-label={t("deskMaxOpenDec")}
						className={styles.limitStepBtn}
						data-wb-limit-dec=""
						disabled={maxOpen <= MIN_MAX_OPEN}
						onClick={() => stepMaxOpen(-1)}
						type="button"
					>
						−
					</button>
					<span className={styles.limitValue} data-wb-limit-value="">
						{maxOpen}
					</span>
					<button
						aria-label={t("deskMaxOpenInc")}
						className={styles.limitStepBtn}
						data-wb-limit-inc=""
						disabled={maxOpen >= MAX_MAX_OPEN}
						onClick={() => stepMaxOpen(1)}
						type="button"
					>
						+
					</button>
				</div>
				{expandedKeys.length > 0 ? (
					<button className={styles.toolBtn} data-wb-collapse-all="" onClick={() => setExpandedKeys([])} type="button">
						{t("deskCollapseAll")}
					</button>
				) : null}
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
						{isFocusMode ? "100%" : `${Math.round(camera.scale * 100)}%`}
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
				onPointerCancel={onViewportPointerUp}
				onPointerDown={onViewportPointerDown}
				onPointerMove={onViewportPointerMove}
				onPointerUp={onViewportPointerUp}
				ref={viewportRef}
			>
				<div
					className={styles.stage}
					ref={stageRef}
					style={{
						inlineSize: `${layout.width}px`,
						blockSize: `${layout.height}px`,
						transform: stageTransform,
					}}
				>
					<svg aria-hidden="true" className={styles.edges} height={layout.height} width={layout.width}>
						<defs>
							<marker
								id="wb-arrow-neutral"
								markerHeight="7"
								markerWidth="7"
								orient="auto"
								refX="6"
								refY="3.5"
							>
								<path d="M 0 0.75 L 6 3.5 L 0 6.25 z" fill="var(--ui-border-strong, #94a3b8)" />
							</marker>
							<marker
								id="wb-arrow-active"
								markerHeight="7"
								markerWidth="7"
								orient="auto"
								refX="6"
								refY="3.5"
							>
								<path d="M 0 0.75 L 6 3.5 L 0 6.25 z" fill="var(--ui-accent, #2563eb)" />
							</marker>
							<marker
								id="wb-arrow-dim"
								markerHeight="6"
								markerWidth="6"
								orient="auto"
								refX="5"
								refY="3"
							>
								<path d="M 0 0.6 L 5 3 L 0 5.4 z" fill="var(--ui-border-strong, #cbd5e1)" />
							</marker>
						</defs>
						{layout.groups.map((g, idx) => {
							const prev = idx === 0 ? layout.root : layout.groups[idx - 1].anchor;
							const x1 = prev.x + prev.w / 2;
							const y1 = prev.y + prev.h;
							const x2 = g.anchor.x + g.anchor.w / 2;
							const y2 = g.anchor.y - 2;
							const d = `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`;
							const active = hoveredAnchor === g.answer || activeAnswers.has(g.answer);
							return (
								<path
									className={`${styles.edgeTrunk} ${active ? styles.edgeActive : ""}`}
									d={d}
									key={`trunk-${g.answer}`}
									markerEnd={active ? "url(#wb-arrow-active)" : "url(#wb-arrow-neutral)"}
								/>
							);
						})}
						{layout.groups.map((g) =>
							g.branches.map(({ thread, rect }) => {
								const endY = rect.y + (rect.expanded ? Math.min(112, rect.h / 2) : rect.h / 2);
								const d = bezierPath(
									g.anchor.x + g.anchor.w,
									g.anchor.y + g.anchor.h / 2,
									rect.x - 2,
									endY,
								);
								const isFocused = rect.expanded || hoveredAnchor === g.answer;
								const ap = anchorPreviews.get(g.answer);
								const matchQuery =
									!normalizedQuery ||
									thread.title.toLowerCase().includes(normalizedQuery) ||
									thread.by.name.toLowerCase().includes(normalizedQuery) ||
									(ap?.question ?? "").toLowerCase().includes(normalizedQuery) ||
									(ap?.reply ?? "").toLowerCase().includes(normalizedQuery);
								const isDimmed =
									(isFocusMode && !rect.expanded && !activeAnswers.has(g.answer) && hoveredAnchor !== g.answer) ||
									(Boolean(normalizedQuery) && !matchQuery);
								const markerEnd = isFocused
									? "url(#wb-arrow-active)"
									: isDimmed
										? "url(#wb-arrow-dim)"
										: "url(#wb-arrow-neutral)";
								return (
									<path
										className={`${styles.edgeBranch} ${isFocused ? styles.edgeActive : ""} ${
											thread.closed ? styles.edgeClosed : ""
										} ${isDimmed ? styles.edgeDimmed : ""}`}
										d={d}
										key={thread.conversation}
										markerEnd={markerEnd}
									/>
								);
							}),
						)}
					</svg>

					{/* Main session root node */}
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
						{...bindNodeAction("root", layout.root, () => openKey({ kind: "main" }))}
					>
						{layout.root.expanded ? (
							<div
								className={`${styles.expandedInlineCard} ${
									latestExpandedId === "main" ? styles.expandedInlineCardActive : ""
								}`}
								onPointerDown={() => openKey({ kind: "main" })}
							>
								<ExpandedMainCard
									main={main}
									onCollapse={() => closeKey("main")}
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
						{send && !layout.root.expanded ? (
							<button
								aria-label={t("deskNewBranch")}
								className={styles.sideForkBtn}
								data-wb-root-fork=""
								disabled={deskAction.pending}
								onClick={(e) => {
									e.stopPropagation();
									void startNewLatestBranch();
								}}
								title={t("deskNewBranch")}
								type="button"
							>
								+
							</button>
						) : null}
					</div>

					{/* Anchor nodes & branch nodes */}
					{layout.groups.map((g) => {
						const preview = anchorPreviews.get(g.answer);
						const anchorKey = `anchor:${g.answer}`;
						const anchorActive = hoveredAnchor === g.answer || activeAnswers.has(g.answer);
						const anchorSearchHit =
							!normalizedQuery ||
							(preview?.question ?? "").toLowerCase().includes(normalizedQuery) ||
							(preview?.reply ?? "").toLowerCase().includes(normalizedQuery) ||
							g.threads.some(
								(th) =>
									th.title.toLowerCase().includes(normalizedQuery) ||
									th.by.name.toLowerCase().includes(normalizedQuery),
							);

						const anchorCollapsed = collapsedAnchors.has(g.answer);
						return (
							<div key={g.answer}>
								<div
									className={`${styles.nodeWrap} ${anchorAutoHeight && !g.anchor.compact ? styles.autoHeightWrap : ""}`}
									data-wb-card={anchorKey}
									style={{
										insetInlineStart: `${g.anchor.x}px`,
										insetBlockStart: `${g.anchor.y}px`,
										inlineSize: `${g.anchor.w}px`,
										...(anchorAutoHeight && !g.anchor.compact ? {} : { blockSize: `${g.anchor.h}px` }),
									}}
									{...bindNodeAction(anchorKey, g.anchor, () => toggleAnchorBranches(g.answer))}
								>
									<div
										aria-expanded={!anchorCollapsed}
										className={`${styles.anchorCard} ${g.anchor.compact ? styles.anchorCardCompact : ""} ${
											anchorAutoHeight && !g.anchor.compact ? styles.autoHeightCard : ""
										} ${anchorActive ? styles.anchorCardActive : ""} ${
											Boolean(normalizedQuery) && !anchorSearchHit ? styles.dimmed : ""
										}`}
										data-wb-anchor={g.answer}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === " ") {
												e.preventDefault();
												toggleAnchorBranches(g.answer);
											}
										}}
										onMouseEnter={() => setHoveredAnchor(g.answer)}
										onMouseLeave={() => setHoveredAnchor(undefined)}
										ref={anchorAutoHeight && !g.anchor.compact ? (el) => registerMeasured(anchorKey, el) : undefined}
										role="button"
										tabIndex={0}
										title={t("branchesToggleOne", g.threads.length, anchorCollapsed)}
									>
										{g.anchor.compact ? (
											<>
												<span className={styles.anchorTime}>{formatAnchorTime(g.answer)}</span>
												<span className={styles.anchorCompactLabel}>
													{preview?.question || preview?.reply || t("treeMainReply")}
												</span>
												<span className={styles.anchorCountBtn}>
													{anchorCollapsed ? "▸" : "▾"} {g.threads.length}
												</span>
											</>
										) : (
											<>
												<div className={styles.anchorHead}>
													<span className={styles.anchorTime}>{formatAnchorTime(g.answer)}</span>
													<span className={styles.anchorHeadSpacer} />
													<button
														aria-expanded={!anchorCollapsed}
														aria-label={t("branchesToggleOne", g.threads.length, anchorCollapsed)}
														className={`${styles.anchorCountBtn} ${anchorCollapsed ? styles.anchorCountBtnCollapsed : ""}`}
														data-wb-toggle-branch={g.answer}
														onClick={(e) => {
															e.stopPropagation();
															toggleAnchorBranches(g.answer);
														}}
														onPointerDown={(e) => e.stopPropagation()}
														title={t("branchesToggleOne", g.threads.length, anchorCollapsed)}
														type="button"
													>
														<span>{anchorCollapsed ? "▸" : "▾"}</span>
														<span>{t("treeBranchCount", g.threads.length)}</span>
													</button>
													{send ? (
														<button
															aria-label={t("deskForkFromHere")}
															className={styles.anchorHeadPlus}
															data-wb-anchor-fork={g.answer}
															disabled={deskAction.pending}
															onClick={(e) => {
																e.stopPropagation();
																void forkSiblingFromAnswer(g.answer);
															}}
															onPointerDown={(e) => e.stopPropagation()}
															title={t("deskForkFromHere")}
															type="button"
														>
															+
														</button>
													) : null}
												</div>
												{preview?.question?.trim() || (preview?.images && preview.images.length > 0) ? (
													<div
														className={`${styles.anchorQ} ${anchorDensity === "high" ? styles.anchorQHigh : ""} ${
															anchorAutoHeight ? styles.autoHeightPreview : ""
														}`}
													>
														<RichPreview
															clampLines={anchorAutoHeight ? undefined : anchorSpec.anchorQClamp}
															images={preview?.images}
															mode={anchorDensity === "low" ? "compact" : anchorDensity === "full" ? "full" : "clamped"}
															text={preview?.question?.trim() ? `${t("treePromptPrefix")} ${preview.question}` : ""}
															workspace={workspace}
														/>
													</div>
												) : null}
												{anchorSpec.anchorAClamp > 0 ? (
													<div
														className={`${preview?.reply ? styles.anchorA : styles.anchorEmpty} ${
															anchorDensity === "high" ? styles.anchorAHigh : ""
														} ${anchorAutoHeight ? styles.autoHeightPreview : ""}`}
													>
														{preview?.reply ? (
															<RichPreview
																clampLines={anchorAutoHeight ? undefined : anchorSpec.anchorAClamp}
																mode={anchorDensity === "full" ? "full" : "clamped"}
																text={`${t("treeReplyPrefix")} ${preview.reply}`}
																workspace={workspace}
															/>
														) : (
															t("treeMainReply")
														)}
													</div>
												) : !preview?.question ? (
													<div className={styles.anchorEmpty}>{preview?.reply || t("treeMainReply")}</div>
												) : null}
											</>
										)}
									</div>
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
											className={`${styles.nodeWrap} ${branchAutoHeight && !rect.expanded && !rect.compact ? styles.autoHeightWrap : ""}`}
											data-wb-card={nodeKey}
											data-wb-expanded={rect.expanded ? thread.conversation : undefined}
											key={thread.conversation}
											style={{
												insetInlineStart: `${rect.x}px`,
												insetBlockStart: `${rect.y}px`,
												inlineSize: `${rect.w}px`,
												...(branchAutoHeight && !rect.expanded && !rect.compact ? {} : { blockSize: `${rect.h}px` }),
											}}
											{...bindNodeAction(nodeKey, rect, () =>
												openKey({ kind: "thread", conversation: thread.conversation }),
											)}
										>
											{rect.expanded ? (
												<div
													className={`${styles.expandedInlineCard} ${
														latestExpandedId === nodeKey ? styles.expandedInlineCardActive : ""
													}`}
													onPointerDown={() => openKey({ kind: "thread", conversation: thread.conversation })}
												>
													<ExpandedThreadCard
														held={held}
														main={main}
														onCollapse={() => closeKey(nodeKey)}
														onForkSibling={send ? () => void forkSiblingFromAnswer(thread.answer) : undefined}
														session={session}
														thread={thread}
													/>
												</div>
											) : (
												<button
													className={`${styles.branchCard} ${rect.compact ? styles.branchCardCompact : ""} ${
														branchAutoHeight && !rect.compact ? styles.autoHeightCard : ""
													} ${thread.closed ? styles.branchClosed : ""} ${
														Boolean(normalizedQuery) && !matches ? styles.dimmed : ""
													}`}
													data-wb-node={thread.conversation}
													onMouseEnter={() => setHoveredAnchor(g.answer)}
													onMouseLeave={() => setHoveredAnchor(undefined)}
													ref={branchAutoHeight && !rect.compact ? (el) => registerMeasured(nodeKey, el) : undefined}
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
																<span
																	className={`${styles.branchTitle} ${branchSpec.titleClamp > 1 ? styles.branchTitleWrap : ""}`}
																>
																	{thread.title || t("untitled")}
																</span>
															</div>
															{branchSpec.showPreview ? (
																<ThreadPreviewText
																	className={`${styles.branchPreview} ${
																		branchDensity === "high" ? styles.branchPreviewHigh : ""
																	} ${branchAutoHeight ? styles.autoHeightPreview : ""}`}
																	conversation={thread.conversation}
																	enabled={previewEnabledSet.has(thread.conversation)}
																	fallback={t("deskClickToChat")}
																	richMode={branchDensity === "full" ? "full" : "clamped"}
																	session={session}
																/>
															) : null}
															<div className={styles.branchFoot}>
																<span className={styles.branchMetaTrunc}>
																	{thread.busy
																		? t("replying")
																		: branchSpec.showMetaBy && modelName
																			? `${modelName} · ${t("startedBy", thread.by.name)}`
																			: (modelName ?? t("startedBy", thread.by.name))}
																</span>
																<TimeAgo at={thread.startedAt} />
																<span className={styles.openHint}>{t("deskExpand")}</span>
															</div>
														</>
													)}
												</button>
											)}
											{send ? (
												<button
													aria-label={t("deskForkSibling")}
													className={styles.sideForkBtn}
													data-wb-node-fork={thread.conversation}
													disabled={deskAction.pending}
													onClick={(e) => {
														e.stopPropagation();
														void forkSiblingFromAnswer(thread.answer);
													}}
													onPointerDown={(e) => e.stopPropagation()}
													title={t("deskForkSiblingHint")}
													type="button"
												>
													+
												</button>
											) : null}
										</div>
									);
								})}
							</div>
						);
					})}
				</div>

				<div className={styles.jumpBar}>
					<button className={styles.jumpBtn} data-wb-jump-oldest="" onClick={focusOldest} type="button">
						↑ {t("deskJumpOldest")}
					</button>
					<button className={styles.jumpBtn} data-wb-jump-newest="" onClick={focusNewest} type="button">
						↓ {t("deskJumpNewest")}
					</button>
					<span className={styles.jumpHintText}>{t("deskHint")}</span>
				</div>
				<div className={styles.scaleBadge}>{t("deskScaleBadge")}</div>
			</div>
		</div>
	);

	return typeof document === "undefined" ? null : createPortal(content, document.body);
}

export function ExpandedMainCard({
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

export function ExpandedThreadCard({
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
