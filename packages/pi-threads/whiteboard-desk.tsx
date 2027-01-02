// Full-screen Option B Whiteboard Branch Desk for a single session.
// Preview cards sit on a pan/zoom dot-grid canvas with draggable persistent coordinates;
// clicking Main or any branch card expands it in-place at unscaled 100% resolution hosting
// Pi Roam's real Transcript + SessionComposer (zero CSS scale() wrapping editable inputs).
import { Button, IconButton, Notice, Text } from "@earendil-works/elanor-react";
import type { EntryId, SessionId } from "@earendil-works/pi-roam/v1";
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
import type { Thread, Threads } from "./contract.ts";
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
const MAX_SNIPPET_PAGES = 12;
const SNIPPET_PAGE_LIMIT = 80;
const LATEST_PREVIEW_LIMIT = 14;
const DRAG_THRESHOLD_PX = 5;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.65;

// Card geometry (px, stage space)
const PAD_X = 56;
const PAD_Y = 56;
const ROOT_W = 248;
const ROOT_H = 112;
const ANCHOR_W = 248;
const ANCHOR_H = 104;
const BRANCH_W = 296;
const BRANCH_H = 144;
const COL_GAP = 108;
const BRANCH_GAP_Y = 20;
const GROUP_GAP_Y = 40;
const ROOT_GAP_Y = 44;
const MARGIN = 16;

type EntryLike = {
	readonly id?: number;
	readonly model?: readonly {
		readonly role?: string;
		readonly timestamp?: number;
		readonly content?: readonly { readonly type?: string; readonly text?: string }[];
	}[];
};

type AnchorGroup = {
	readonly answer: number;
	readonly threads: readonly Thread[];
	readonly defaultAnchorPos: Point;
	readonly branchNodes: readonly { readonly thread: Thread; readonly defaultPos: Point }[];
};

type BaseLayout = {
	readonly width: number;
	readonly height: number;
	readonly defaultRootPos: Point;
	readonly groups: readonly AnchorGroup[];
};

function posStorageKey(session: SessionId): string {
	return `ultimate.threads.desk.pos.v1:${session}`;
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

function useMainAnswerSnippets(session: SessionId, main: ConversationKey, answers: readonly number[]) {
	const hold = useHeld(AgentConversation, { session, conversation: main }, VIEW_READ);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const action = useAction(reader);
	const [snippets, setSnippets] = useState<ReadonlyMap<number, string>>(() => new Map());
	const fetchedForRef = useRef("");
	const answersKey = answers.join(",");

	useEffect(() => {
		if (!reader || answers.length === 0) return;
		const sig = `${session}:${main}:${answersKey}`;
		if (fetchedForRef.current === sig) return;
		fetchedForRef.current = sig;
		const wanted = new Set(answers);
		const found = new Map<number, string>();
		let cancelled = false;

		void (async () => {
			let maxEntry: number | undefined;
			const earliest = Math.min(...answers);
			for (let page = 0; page < MAX_SNIPPET_PAGES; page += 1) {
				if (cancelled || found.size >= wanted.size) break;
				const res = await action.overlap((ctx) =>
					reader.entries(
						{
							...(maxEntry === undefined ? {} : { maxEntry: maxEntry as EntryId }),
							order: "descending",
							limit: SNIPPET_PAGE_LIMIT,
						},
						ctx,
					),
				);
				if (res.kind !== "done") break;
				const items = res.value.items as readonly EntryLike[];
				if (items.length === 0) break;
				let oldestTs = Number.POSITIVE_INFINITY;
				let nextMax = maxEntry;
				for (const entry of items) {
					if (typeof entry.id === "number" && (nextMax === undefined || entry.id < nextMax)) {
						nextMax = entry.id - 1;
					}
					if (!Array.isArray(entry.model)) continue;
					for (const msg of entry.model) {
						if (!msg || typeof msg !== "object") continue;
						if (typeof msg.timestamp === "number" && msg.timestamp < oldestTs) oldestTs = msg.timestamp;
						if (msg.role === "assistant" && typeof msg.timestamp === "number" && wanted.has(msg.timestamp)) {
							const text = Array.isArray(msg.content)
								? msg.content
										.filter((p) => p?.type === "text" && typeof p.text === "string")
										.map((p) => p.text ?? "")
										.join(" ")
								: "";
							const snippet = cleanExcerpt(text, 120);
							if (snippet) found.set(msg.timestamp, snippet);
						}
					}
				}
				if (found.size > 0 && !cancelled) setSnippets(new Map(found));
				if (items.length < SNIPPET_PAGE_LIMIT || oldestTs < earliest || nextMax === undefined || nextMax < 0) break;
				maxEntry = nextMax;
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [reader, action.overlap, session, main, answersKey, answers]);

	return snippets;
}

/** Lazy latest-message fetcher attached only to the newest N open branch cards so cards show real live context. */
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

function buildBaseLayout(threads: readonly Thread[]): BaseLayout {
	const grouped = new Map<number, Thread[]>();
	for (const thread of threads) {
		const bucket = grouped.get(thread.answer);
		if (bucket) bucket.push(thread);
		else grouped.set(thread.answer, [thread]);
	}

	const sortedAnswers = [...grouped.keys()].sort((a, b) => a - b);
	const defaultRootPos: Point = { x: PAD_X, y: PAD_Y };
	const anchorX = PAD_X;
	const branchX = PAD_X + ANCHOR_W + COL_GAP;

	let cursorY = PAD_Y + ROOT_H + ROOT_GAP_Y;
	const groups: AnchorGroup[] = [];

	for (const answer of sortedAnswers) {
		const list = [...(grouped.get(answer) ?? [])].sort((a, b) => a.startedAt - b.startedAt);
		const branchTotalH = list.length * BRANCH_H + Math.max(0, list.length - 1) * BRANCH_GAP_Y;
		const groupH = Math.max(ANCHOR_H, branchTotalH);
		const anchorY = cursorY + Math.round((groupH - ANCHOR_H) / 2);
		const branchStartY = cursorY + Math.round((groupH - branchTotalH) / 2);

		const branchNodes = list.map((thread, idx) => ({
			thread,
			defaultPos: { x: branchX, y: branchStartY + idx * (BRANCH_H + BRANCH_GAP_Y) },
		}));

		groups.push({ answer, threads: list, defaultAnchorPos: { x: anchorX, y: anchorY }, branchNodes });
		cursorY += groupH + GROUP_GAP_Y;
	}

	const width = branchX + BRANCH_W + PAD_X;
	const height = Math.max(cursorY - GROUP_GAP_Y + PAD_Y, PAD_Y + ROOT_H + PAD_Y);
	return { width, height, defaultRootPos, groups };
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
	const dx = x2 - x1;
	const cp = Math.max(48, Math.abs(dx) * 0.48);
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
	const [expandedOffset, setExpandedOffset] = useState<Point>({ x: 0, y: 0 });
	const [hoveredAnchor, setHoveredAnchor] = useState<number | undefined>();
	const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
	const [panning, setPanning] = useState(false);
	const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 1200, h: 720 });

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
	const expandedDragRef = useRef<
		{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | undefined
	>(undefined);
	const initialFitDoneRef = useRef(false);

	// Keep newly created draft thread (title === "") visible if it is currently expanded!
	const visibleThreads = useMemo(() => {
		const expandedConv = expanded?.kind === "thread" ? expanded.conversation : undefined;
		const written = threads.filter((each) => each.title !== "" || each.conversation === expandedConv);
		return hideClosed ? written.filter((each) => !each.closed || each.conversation === expandedConv) : written;
	}, [threads, hideClosed, expanded]);

	const previewEnabledSet = useMemo(() => {
		const sortedOpen = [...visibleThreads].filter((th) => !th.closed && th.title !== "").sort((a, b) => b.startedAt - a.startedAt);
		return new Set(sortedOpen.slice(0, LATEST_PREVIEW_LIMIT).map((th) => th.conversation));
	}, [visibleThreads]);

	const base = useMemo(() => buildBaseLayout(visibleThreads), [visibleThreads]);
	const anchorAnswers = useMemo(() => base.groups.map((g) => g.answer), [base.groups]);
	const snippets = useMainAnswerSnippets(session, main, anchorAnswers);

	const posOf = useCallback(
		(key: string, fallback: Point): Point => positions[key] ?? fallback,
		[positions],
	);

	// Measure viewport continuously for smart clamped in-place expanded card positioning.
	useLayoutEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const measure = () => setViewportSize({ w: vp.clientWidth, h: vp.clientHeight });
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(vp);
		return () => ro.disconnect();
	}, []);

	// Initial view: show at readable 85%–100% focused on the newest groups (not crushed to 40%!).
	const fitToView = useCallback(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		if (vw <= 0 || vh <= 0) return;
		let minX = Number.POSITIVE_INFINITY;
		let minY = Number.POSITIVE_INFINITY;
		let maxX = Number.NEGATIVE_INFINITY;
		let maxY = Number.NEGATIVE_INFINITY;
		const include = (p: Point, w: number, h: number) => {
			if (p.x < minX) minX = p.x;
			if (p.y < minY) minY = p.y;
			if (p.x + w > maxX) maxX = p.x + w;
			if (p.y + h > maxY) maxY = p.y + h;
		};
		include(posOf("root", base.defaultRootPos), ROOT_W, ROOT_H);
		for (const g of base.groups) {
			include(posOf(`anchor:${g.answer}`, g.defaultAnchorPos), ANCHOR_W, ANCHOR_H);
			for (const b of g.branchNodes) include(posOf(`thread:${b.thread.conversation}`, b.defaultPos), BRANCH_W, BRANCH_H);
		}
		const contentW = Math.max(200, maxX - minX);
		const contentH = Math.max(200, maxY - minY);
		const scale = Math.max(MIN_ZOOM, Math.min(1, Math.min((vw - 72) / contentW, (vh - 88) / contentH)));
		const x = Math.round((vw - contentW * scale) / 2 - minX * scale);
		const y = Math.round(Math.max(28, (vh - contentH * scale) / 2 - minY * scale));
		setCamera({ x, y, scale });
	}, [base, posOf]);

	const focusNewest = useCallback(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		if (vw <= 0 || vh <= 0) return;
		if (base.groups.length === 0) {
			const rp = posOf("root", base.defaultRootPos);
			setCamera({ x: Math.round((vw - ROOT_W) / 2 - rp.x), y: Math.round(vh / 3 - rp.y), scale: 1 });
			return;
		}
		const scale = 0.9;
		const lastGroup = base.groups[base.groups.length - 1];
		const anchor = posOf(`anchor:${lastGroup.answer}`, lastGroup.defaultAnchorPos);
		const centerX = anchor.x + (ANCHOR_W + COL_GAP + BRANCH_W) / 2;
		const targetY = Math.max(PAD_Y + 120, anchor.y + ANCHOR_H / 2);
		setCamera({
			x: Math.round(vw / 2 - centerX * scale),
			y: Math.round(Math.min(40, vh * 0.52 - targetY * scale)),
			scale,
		});
	}, [base, posOf]);

	useLayoutEffect(() => {
		if (initialFitDoneRef.current) return;
		const vp = viewportRef.current;
		if (!vp || vp.clientWidth === 0) return;
		initialFitDoneRef.current = true;
		focusNewest();
	}, [focusNewest]);

	// Non-passive cursor-centered wheel zoom.
	useEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const onWheel = (event: WheelEvent) => {
			// Let wheel events scroll smoothly inside the expanded live chat card!
			if ((event.target as HTMLElement).closest("[data-wb-expanded]")) return;
			event.preventDefault();
			const rect = vp.getBoundingClientRect();
			if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) >= 4) {
				const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
				const mx = event.clientX - rect.left;
				const my = event.clientY - rect.top;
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
	}, []);

	// Escape collapses the active expanded card first, then closes the full-screen desk.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (event.defaultPrevented) return;
			const active = document.activeElement;
			if (active?.closest("[role='dialog']")) return;
			if (expanded !== undefined) {
				event.preventDefault();
				setExpanded(undefined);
				setExpandedOffset({ x: 0, y: 0 });
			} else {
				event.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [expanded, onClose]);

	const openCard = useCallback((next: ExpandedKey) => {
		setExpandedOffset({ x: 0, y: 0 });
		setExpanded(next);
	}, []);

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
		setPositions({});
		savePositions(session, {});
		focusNewest();
	};

	const zoomBy = (factor: number) => {
		const cx = viewportSize.w / 2;
		const cy = viewportSize.h / 2;
		setCamera((prev) => {
			const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.scale * factor));
			const ratio = nextScale / prev.scale;
			return { scale: nextScale, x: cx - (cx - prev.x) * ratio, y: cy - (cy - prev.y) * ratio };
		});
	};

	const startNewLatestBranch = async () => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.startLatest({}, ctx));
		if (res.kind === "done") openCard({ kind: "thread", conversation: res.value.conversation });
	};

	const forkSiblingFromAnswer = async (answer: number) => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.start({ answer }, ctx));
		if (res.kind === "done") openCard({ kind: "thread", conversation: res.value.conversation });
	};

	// Viewport background pan pointer handlers.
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
			if (n.moved) {
				updateNodePos(n.nodeKey, { x: n.originX + dx / camera.scale, y: n.originY + dy / camera.scale });
			}
			return;
		}
		const ed = expandedDragRef.current;
		if (ed && ed.pointerId === event.pointerId) {
			setExpandedOffset({ x: ed.originX + (event.clientX - ed.startX), y: ed.originY + (event.clientY - ed.startY) });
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
			return;
		}
		const ed = expandedDragRef.current;
		if (ed && ed.pointerId === event.pointerId) {
			expandedDragRef.current = undefined;
		}
	};

	const bindNodeDrag = (nodeKey: string, currentPos: Point, onClick: () => void) => ({
		onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
			if (event.button !== 0) return;
			event.stopPropagation();
			nodeDragRef.current = {
				pointerId: event.pointerId,
				nodeKey,
				startX: event.clientX,
				startY: event.clientY,
				originX: currentPos.x,
				originY: currentPos.y,
				moved: false,
				onClick,
			};
		},
	});

	// Compute screen coordinates & smart clamped rectangle for the expanded unscaled 100% card!
	const expandedGeometry = useMemo(() => {
		if (!expanded) return undefined;
		const cardW = Math.min(Math.max(460, Math.round(viewportSize.w * 0.46)), 660, Math.max(320, viewportSize.w - 32));
		const cardH = Math.min(Math.max(500, Math.round(viewportSize.h * 0.78)), 780, Math.max(360, viewportSize.h - 40));

		let stageCenter: Point = { x: base.defaultRootPos.x + ROOT_W / 2, y: base.defaultRootPos.y + ROOT_H / 2 };
		let nodeScreen: Point = { x: 0, y: 0 };
		if (expanded.kind === "main") {
			const p = posOf("root", base.defaultRootPos);
			stageCenter = { x: p.x + ROOT_W / 2, y: p.y + ROOT_H / 2 };
		} else {
			for (const g of base.groups) {
				const found = g.branchNodes.find((b) => b.thread.conversation === expanded.conversation);
				if (found) {
					const p = posOf(`thread:${found.thread.conversation}`, found.defaultPos);
					stageCenter = { x: p.x + BRANCH_W / 2, y: p.y + BRANCH_H / 2 };
					break;
				}
			}
		}
		nodeScreen = { x: stageCenter.x * camera.scale + camera.x, y: stageCenter.y * camera.scale + camera.y };
		const idealLeft = nodeScreen.x - cardW / 2 + expandedOffset.x;
		const idealTop = nodeScreen.y - cardH / 2 + expandedOffset.y;
		const left = Math.max(MARGIN, Math.min(viewportSize.w - cardW - MARGIN, Math.round(idealLeft)));
		const top = Math.max(MARGIN, Math.min(viewportSize.h - cardH - MARGIN, Math.round(idealTop)));
		const cardCenter = { x: left + cardW / 2, y: top + cardH / 2 };
		const shifted = Math.hypot(cardCenter.x - nodeScreen.x, cardCenter.y - nodeScreen.y) > 48;
		return { left, top, cardW, cardH, nodeScreen, cardCenter, shifted };
	}, [expanded, viewportSize, base, posOf, camera, expandedOffset]);

	const activeThread =
		expanded?.kind === "thread" ? threads.find((each) => each.conversation === expanded.conversation) : undefined;
	const closedTotal = threads.filter((each) => each.title !== "" && each.closed).length;
	const writtenTotal = threads.filter((each) => each.title !== "").length;
	const normalizedQuery = query.trim().toLowerCase();
	const rootPos = posOf("root", base.defaultRootPos);
	const activeAnchor = hoveredAnchor ?? activeThread?.answer;

	const content = (
		<div className={styles.backdrop} data-whiteboard-desk="" role="dialog" aria-label={t("deskTitle")} aria-modal="true">
			{/* Top bar */}
			<header className={styles.topbar}>
				<button className={styles.backBtn} data-wb-close="" onClick={onClose} type="button">
					<ArrowBackIcon />
					<span>{t("deskBack")}</span>
				</button>
				<div className={styles.brandGroup}>
					<span className={styles.brandTitle}>{t("deskTitle")}</span>
					<span className={styles.brandMeta}>{t("treeRootMeta", writtenTotal, base.groups.length)}</span>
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
						{Math.round(camera.scale * 100)}%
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

			{/* Full-screen dot-grid canvas */}
			<div
				className={`${styles.viewport} ${panning ? styles.viewportDragging : ""}`}
				data-wb-viewport=""
				onClick={(e) => {
					const target = e.target as HTMLElement;
					if (target.closest("[data-wb-expanded]") || target.closest("[data-wb-card]") || target.closest("button")) {
						return;
					}
					if (expanded !== undefined) {
						setExpanded(undefined);
						setExpandedOffset({ x: 0, y: 0 });
					}
				}}
				onPointerCancel={onViewportPointerUp}
				onPointerDown={onViewportPointerDown}
				onPointerMove={onViewportPointerMove}
				onPointerUp={onViewportPointerUp}
				ref={viewportRef}
			>
				{/* Scaled preview stage */}
				<div
					className={styles.stage}
					style={{
						inlineSize: `${base.width}px`,
						blockSize: `${base.height}px`,
						transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`,
					}}
				>
					<svg aria-hidden="true" className={styles.edges} height={base.height} width={base.width}>
						{/* Root -> Anchor connectors */}
						{base.groups.map((g) => {
							const ap = posOf(`anchor:${g.answer}`, g.defaultAnchorPos);
							const x1 = rootPos.x + ROOT_W / 2;
							const y1 = rootPos.y + ROOT_H;
							const x2 = ap.x + ANCHOR_W / 2;
							const y2 = ap.y;
							const d = `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`;
							return (
								<path
									className={`${styles.edgeTrunk} ${activeAnchor !== undefined && activeAnchor !== g.answer ? styles.edgeDimmed : ""}`}
									d={d}
									key={`trunk-${g.answer}`}
								/>
							);
						})}
						{/* Anchor -> Branch Bezier connectors */}
						{base.groups.map((g) => {
							const ap = posOf(`anchor:${g.answer}`, g.defaultAnchorPos);
							return g.branchNodes.map(({ thread, defaultPos }) => {
								const bp = posOf(`thread:${thread.conversation}`, defaultPos);
								const d = bezierPath(ap.x + ANCHOR_W, ap.y + ANCHOR_H / 2, bp.x, bp.y + BRANCH_H / 2);
								const isActive =
									activeAnchor === g.answer ||
									(expanded?.kind === "thread" && expanded.conversation === thread.conversation);
								const matchQuery =
									!normalizedQuery ||
									thread.title.toLowerCase().includes(normalizedQuery) ||
									thread.by.name.toLowerCase().includes(normalizedQuery) ||
									(snippets.get(g.answer) ?? "").toLowerCase().includes(normalizedQuery);
								const isDimmed =
									(activeAnchor !== undefined && activeAnchor !== g.answer && expanded === undefined) ||
									(Boolean(normalizedQuery) && !matchQuery);
								return (
									<path
										className={`${styles.edgeBranch} ${isActive ? styles.edgeActive : ""} ${
											thread.closed ? styles.edgeClosed : ""
										} ${isDimmed ? styles.edgeDimmed : ""}`}
										d={d}
										key={thread.conversation}
									/>
								);
							});
						})}
					</svg>

					{/* Main session root card (draggable & expandable!) */}
					<div
						className={styles.nodeWrap}
						data-wb-card="root"
						style={{
							insetInlineStart: `${rootPos.x}px`,
							insetBlockStart: `${rootPos.y}px`,
							inlineSize: `${ROOT_W}px`,
							blockSize: `${ROOT_H}px`,
						}}
						{...bindNodeDrag("root", rootPos, () => openCard({ kind: "main" }))}
					>
						<button
							className={`${styles.rootCard} ${expanded !== undefined && expanded.kind !== "main" ? styles.dimmed : ""}`}
							data-wb-root=""
							type="button"
						>
							<div className={styles.rootTitle}>
								<span aria-hidden="true" className={styles.rootDot} />
								<span>{t("treeMainNode")}</span>
							</div>
							<div className={styles.rootMeta}>{t("treeRootMeta", writtenTotal, base.groups.length)}</div>
							<div className={styles.rootFoot}>
								<span>{t("deskClickToChat")}</span>
								<span>›</span>
							</div>
						</button>
					</div>

					{/* Anchor cards & branch preview cards */}
					{base.groups.map((g) => {
						const ap = posOf(`anchor:${g.answer}`, g.defaultAnchorPos);
						const snippet = snippets.get(g.answer);
						const anchorKey = `anchor:${g.answer}`;
						const anchorDimmed =
							(expanded !== undefined && !(expanded.kind === "thread" && activeThread?.answer === g.answer)) ||
							(Boolean(normalizedQuery) &&
								!(snippet ?? "").toLowerCase().includes(normalizedQuery) &&
								!g.threads.some(
									(th) =>
										th.title.toLowerCase().includes(normalizedQuery) ||
										th.by.name.toLowerCase().includes(normalizedQuery),
								));

						return (
							<div key={g.answer}>
								<div
									className={styles.nodeWrap}
									data-wb-card={anchorKey}
									style={{
										insetInlineStart: `${ap.x}px`,
										insetBlockStart: `${ap.y}px`,
										inlineSize: `${ANCHOR_W}px`,
										blockSize: `${ANCHOR_H}px`,
									}}
									{...bindNodeDrag(anchorKey, ap, () => {
										if (send) void forkSiblingFromAnswer(g.answer);
									})}
								>
									<button
										className={`${styles.anchorCard} ${activeAnchor === g.answer ? styles.anchorCardActive : ""} ${
											anchorDimmed ? styles.dimmed : ""
										}`}
										data-wb-anchor={g.answer}
										onMouseEnter={() => setHoveredAnchor(g.answer)}
										onMouseLeave={() => setHoveredAnchor(undefined)}
										title={send ? t("deskForkFromHere") : undefined}
										type="button"
									>
										<div className={styles.anchorHead}>
											<span className={styles.anchorTime}>{formatAnchorTime(g.answer)}</span>
											<span className={styles.anchorCount}>{t("treeBranchCount", g.threads.length)}</span>
										</div>
										<div className={styles.anchorSnippet}>{snippet ?? t("treeMainReply")}</div>
									</button>
								</div>

								{g.branchNodes.map(({ thread, defaultPos }) => {
									const bp = posOf(`thread:${thread.conversation}`, defaultPos);
									const nodeKey = `thread:${thread.conversation}`;
									const modelName = thread.model
										? (infoOf(thread.model.provider, thread.model.model)?.name ?? thread.model.model)
										: undefined;
									const isExpandedHere =
										expanded?.kind === "thread" && expanded.conversation === thread.conversation;
									const matches =
										!normalizedQuery ||
										thread.title.toLowerCase().includes(normalizedQuery) ||
										thread.by.name.toLowerCase().includes(normalizedQuery) ||
										(snippet ?? "").toLowerCase().includes(normalizedQuery);
									const isDimmed =
										(expanded !== undefined && !isExpandedHere) || (Boolean(normalizedQuery) && !matches);
									const dotClass = thread.busy
										? styles.dotBusy
										: thread.closed
											? styles.dotClosed
											: styles.dotOpen;

									return (
										<div
											className={styles.nodeWrap}
											data-wb-card={nodeKey}
											key={thread.conversation}
											style={{
												insetInlineStart: `${bp.x}px`,
												insetBlockStart: `${bp.y}px`,
												inlineSize: `${BRANCH_W}px`,
												blockSize: `${BRANCH_H}px`,
											}}
											{...bindNodeDrag(nodeKey, bp, () =>
												openCard({ kind: "thread", conversation: thread.conversation }),
											)}
										>
											<button
												className={`${styles.branchCard} ${thread.closed ? styles.branchClosed : ""} ${
													isExpandedHere ? styles.branchActive : ""
												} ${isDimmed ? styles.dimmed : ""}`}
												data-wb-node={thread.conversation}
												onMouseEnter={() => setHoveredAnchor(g.answer)}
												onMouseLeave={() => setHoveredAnchor(undefined)}
												type="button"
											>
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
											</button>
										</div>
									);
								})}
							</div>
						);
					})}
				</div>

				{/* Unscaled 100% tether curve when expanded card was clamped into viewport */}
				{expandedGeometry?.shifted ? (
					<svg aria-hidden="true" className={styles.tetherSvg}>
						<path
							className={styles.tetherPath}
							d={`M ${expandedGeometry.nodeScreen.x} ${expandedGeometry.nodeScreen.y} L ${expandedGeometry.cardCenter.x} ${expandedGeometry.cardCenter.y}`}
						/>
					</svg>
				) : null}

				{/* Option B: In-place unscaled 100% live interactive conversation card */}
				{expanded && expandedGeometry ? (
					<div
						className={styles.expandedCard}
						data-wb-expanded={expanded.kind === "main" ? "main" : expanded.conversation}
						style={{
							insetInlineStart: `${expandedGeometry.left}px`,
							insetBlockStart: `${expandedGeometry.top}px`,
							inlineSize: `${expandedGeometry.cardW}px`,
							blockSize: `${expandedGeometry.cardH}px`,
						}}
					>
						{expanded.kind === "main" ? (
							<ExpandedMainCard
								main={main}
								onCollapse={() => setExpanded(undefined)}
								onDragStart={(e) => {
									if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
									expandedDragRef.current = {
										pointerId: e.pointerId,
										startX: e.clientX,
										startY: e.clientY,
										originX: expandedOffset.x,
										originY: expandedOffset.y,
									};
								}}
								onForkLatest={send ? () => void startNewLatestBranch() : undefined}
								session={session}
							/>
						) : activeThread ? (
							<ExpandedThreadCard
								held={held}
								main={main}
								onCollapse={() => setExpanded(undefined)}
								onDragStart={(e) => {
									if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
									expandedDragRef.current = {
										pointerId: e.pointerId,
										startX: e.clientX,
										startY: e.clientY,
										originX: expandedOffset.x,
										originY: expandedOffset.y,
									};
								}}
								onForkSibling={send ? () => void forkSiblingFromAnswer(activeThread.answer) : undefined}
								session={session}
								thread={activeThread}
							/>
						) : null}
					</div>
				) : null}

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
	onDragStart,
	onCollapse,
	onForkLatest,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly onDragStart: (e: ReactPointerEvent<HTMLDivElement>) => void;
	readonly onCollapse: () => void;
	readonly onForkLatest: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const composer = useRef<SessionComposerHandle>(null);

	return (
		<>
			<div className={styles.expandedHead} onPointerDown={onDragStart}>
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
	onDragStart,
	onCollapse,
	onForkSibling,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly thread: Thread;
	readonly held: HeldThreads;
	readonly onDragStart: (e: ReactPointerEvent<HTMLDivElement>) => void;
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
			<div className={styles.expandedHead} onPointerDown={onDragStart}>
				<span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} style={{ marginBlockStart: 0 }} />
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
									<Button
										hierarchy="secondary"
										onClick={() => setClosed(false)}
										pending={action.pending}
									>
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
