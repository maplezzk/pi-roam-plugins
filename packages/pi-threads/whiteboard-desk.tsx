// Unified full-screen Threads Desk shell (2.0.0):
// - Shared top-level state: mode (Multi-column Desk | React Flow Infinite Canvas), per-layer density,
//   per-anchor & global branch folding, max-open LRU cap (default 5), search, hide-closed, and live titlebar inset.
// - Delegates Direction A to `./columns-desk.tsx` and Direction B to `./flow-canvas.tsx` (@xyflow/react v13).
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
import {
	AttachDrop,
	SessionComposer,
	type SessionComposerHandle,
	Transcript,
	TranscriptDock,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Bringing, BringSheet } from "./bring.tsx";
import { ColumnsDesk } from "./columns-desk.tsx";
import type { AnchorImage, AnchorPreview, Thread, Threads } from "./contract.ts";
import { FlowCanvasDesk } from "./flow-canvas.tsx";
import { messages } from "./messages.ts";
import { InThread } from "./own.web.ts";
import { OtherModel, useInfo } from "./pane.tsx";
import { RichPreview, useSessionWorkspaceId } from "./rich-preview.tsx";
import { loadLayerDensity, saveLayerDensity, TREE_DENSITIES, type TreeDensity } from "./tree-density.ts";
import styles from "./whiteboard-desk.module.css";

export type HeldThreads = Held<typeof Threads, readonly ["threads"]>;
export type ExpandedKey = { readonly kind: "main" } | { readonly kind: "thread"; readonly conversation: ConversationKey };

type DeskMode = "columns" | "canvas";
const DESK_MODE_STORAGE_KEY = "ultimate.threads.desk.mode.v1";
const VIEW_READ = ["view"] as const;
const DEFAULT_MAX_OPEN = 5;
const MIN_MAX_OPEN = 1;
const MAX_MAX_OPEN = 12;
const MAX_OPEN_STORAGE_KEY = "ultimate.threads.desk.maxOpen.v1";

type EntryLike = {
	readonly id?: number;
	readonly model?: readonly {
		readonly role?: string;
		readonly content?: readonly { readonly type?: string; readonly text?: string }[];
	}[];
};

export function keyId(key: ExpandedKey): string {
	return key.kind === "main" ? "main" : `thread:${key.conversation}`;
}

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

function extractEntryText(entry: EntryLike | undefined, maxLen = 120): string {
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

/** Fetches real user question + assistant reply + uploaded images for EVERY fork anchor directly from worker storage. */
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

/** Lazy latest-message + uploaded-image fetcher for branch preview cards (shared by Tree Canvas & React Flow Canvas). */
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
						richMode === "full" ? extractEntryMarkdown(entry, maxLen) : extractEntryText(entry, maxLen);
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
	const [expandedKeys, setExpandedKeys] = useState<readonly ExpandedKey[]>(() =>
		initialExpanded ? [{ kind: "thread", conversation: initialExpanded }] : [],
	);
	const [topInset, setTopInset] = useState(0);
	const [resetLayoutSeq, setResetLayoutSeq] = useState(0);
	const [fitViewSeq, setFitViewSeq] = useState(0);

	// Measure the live title bar bottom so the portal never covers macOS traffic lights or workspace switchers.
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

	const selectDeskMode = (next: DeskMode) => {
		setDeskMode(next);
		saveDeskMode(next);
	};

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

	const expandedSet = useMemo(() => new Set(expandedKeys.map(keyId)), [expandedKeys]);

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

	// Auto-open the newest active branch once when launching into Multi-column Desk with 0 panels open.
	const autoOpenedColRef = useRef(false);
	useEffect(() => {
		if (deskMode !== "columns" || autoOpenedColRef.current || expandedKeys.length > 0) return;
		const latest = [...threads].filter((th) => th.title !== "" && !th.closed).sort((a, b) => b.startedAt - a.startedAt)[0];
		if (!latest) return;
		autoOpenedColRef.current = true;
		openKey({ kind: "thread", conversation: latest.conversation });
	}, [deskMode, expandedKeys.length, threads, openKey]);

	// Escape collapses the most recently opened card step by step, then exits the desk.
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

	const startNewLatestBranch = async () => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.startLatest({}, ctx));
		if (res.kind === "done") openKey({ kind: "thread", conversation: res.value.conversation });
	};

	const forkSiblingFromAnswer = async (answer: number) => {
		if (!send) return;
		const res = await deskAction.run((ctx) => send.start({ answer }, ctx));
		if (res.kind === "done") {
			// Ensure the target anchor is expanded so the newly forked card is immediately visible.
			setCollapsedAnchors((prev) => {
				if (!prev.has(answer)) return prev;
				const next = new Set(prev);
				next.delete(answer);
				saveCollapsedAnchors(session, next);
				return next;
			});
			openKey({ kind: "thread", conversation: res.value.conversation });
		}
	};

	const closedTotal = threads.filter((each) => each.title !== "" && each.closed).length;
	const writtenTotal = threads.filter((each) => each.title !== "").length;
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
				<span className={styles.brandMeta}>{t("treeRootMeta", writtenTotal, allAnswerIds.length)}</span>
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
				<button
					className={styles.toolBtn}
					data-wb-auto-layout=""
					onClick={() => {
						setExpandedKeys([]);
						setResetLayoutSeq((n) => n + 1);
					}}
					type="button"
				>
					{t("deskAutoLayout")}
				</button>
				<button
					className={styles.toolBtn}
					data-wb-fit=""
					onClick={() => {
						setExpandedKeys([]);
						setFitViewSeq((n) => n + 1);
					}}
					type="button"
				>
					{t("treeFit")}
				</button>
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

			<FlowCanvasDesk
				anchorDensity={anchorDensity}
				anchorPreviews={anchorPreviews}
				branchDensity={branchDensity}
				collapsedAnchors={collapsedAnchors}
				expandedKeys={expandedKeys}
				expandedSet={expandedSet}
				fitViewSeq={fitViewSeq}
				held={held}
				main={main}
				onCloseKey={closeKey}
				onForkFromAnswer={send ? (answer) => void forkSiblingFromAnswer(answer) : undefined}
				onForkLatest={send ? () => void startNewLatestBranch() : undefined}
				onOpenKey={openKey}
				onToggleAnchorBranches={toggleAnchorBranches}
				query={query}
				resetLayoutSeq={resetLayoutSeq}
				session={session}
				visibleThreads={visibleThreads}
				writtenTotal={writtenTotal}
			/>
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
