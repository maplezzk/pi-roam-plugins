// React Flow v13 Infinite Canvas Desk (2.0.0).
// Built on `@xyflow/react`: 120fps node drag, viewport culling (onlyRenderVisibleElements),
// interactive <NodeResizer> on every node (Main, Anchor, Branch & Expanded live chat cards),
// <MiniMap>, <Controls>, <Background>, MarkerType.ArrowClosed edges, and `nodrag nopan nowheel` input isolation.
import "@xyflow/react/dist/style.css";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	Background,
	BackgroundVariant,
	Controls,
	type Edge,
	Handle,
	MarkerType,
	MiniMap,
	type Node,
	type NodeProps,
	NodeResizer,
	Position,
	ReactFlow,
	ReactFlowProvider,
	useNodesState,
	useReactFlow,
} from "@xyflow/react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnchorPreview, Thread } from "./contract.ts";
import styles from "./flow-canvas.module.css";
import { messages } from "./messages.ts";
import { RichPreview, useSessionWorkspaceId } from "./rich-preview.tsx";
import { useOffered } from "./shared/model-names.ts";
import { DESK_SPECS, type TreeDensity } from "./tree-density.ts";
import {
	ExpandedMainCard,
	ExpandedThreadCard,
	type ExpandedKey,
	formatAnchorTime,
	type HeldThreads,
	ThreadPreviewText,
} from "./whiteboard-desk.tsx";

type Point = { readonly x: number; readonly y: number };
type Size = { readonly width: number; readonly height: number };
type PosMap = Readonly<Record<string, Point>>;
type SizeMap = Readonly<Record<string, Size>>;

const PAD_X = 56;
const PAD_Y = 48;
const ROOT_W = 264;
const ROOT_H = 108;
const ROOT_COMPACT_W = 216;
const ROOT_COMPACT_H = 48;
const ANCHOR_COMPACT_W = 216;
const ANCHOR_COMPACT_H = 46;
const BRANCH_COMPACT_W = 236;
const BRANCH_COMPACT_H = 44;
const EXPANDED_W = 600;
const EXPANDED_H = 620;
const ROOT_GAP_Y = 44;
const LATEST_PREVIEW_LIMIT = 30;

function rfPosKey(session: SessionId): string {
	return `ultimate.threads.rf.pos.v1:${session}`;
}

function rfSizeKey(session: SessionId): string {
	return `ultimate.threads.rf.sizes.v1:${session}`;
}

function loadJsonMap<T>(key: string): Readonly<Record<string, T>> {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {};
	} catch {
		return {};
	}
}

function saveJsonMap<T>(key: string, map: Readonly<Record<string, T>>): void {
	try {
		if (Object.keys(map).length === 0) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(map));
	} catch {
		// ignore quota errors
	}
}

type MainNodeData = {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly writtenTotal: number;
	readonly groupCount: number;
	readonly expanded: boolean;
	readonly compact: boolean;
	readonly canSend: boolean;
	readonly onOpen: () => void;
	readonly onClose: () => void;
	readonly onForkLatest: (() => void) | undefined;
	readonly onResizeEnd: (size: Size) => void;
};

type AnchorNodeData = {
	readonly answer: number;
	readonly branchCount: number;
	readonly collapsed: boolean;
	readonly compact: boolean;
	readonly density: TreeDensity;
	readonly preview: AnchorPreview | undefined;
	readonly workspace: WorkspaceId | undefined;
	readonly canSend: boolean;
	readonly dimmed: boolean;
	readonly highlighted: boolean;
	readonly onToggleCollapse: () => void;
	readonly onFork: (() => void) | undefined;
	readonly onResizeEnd: (size: Size) => void;
};

type BranchNodeData = {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly held: HeldThreads;
	readonly thread: Thread;
	readonly modelName: string | undefined;
	readonly expanded: boolean;
	readonly compact: boolean;
	readonly density: TreeDensity;
	readonly showPreview: boolean;
	readonly previewEnabled: boolean;
	readonly showMetaBy: boolean;
	readonly titleWrap: boolean;
	readonly dimmed: boolean;
	readonly canSend: boolean;
	readonly onOpen: () => void;
	readonly onClose: () => void;
	readonly onFork: (() => void) | undefined;
	readonly onResizeEnd: (size: Size) => void;
};

const MainNode = memo(function MainNode({ data, selected }: NodeProps<Node<MainNodeData>>) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.nodeShell} data-wb-card="root" data-wb-expanded={data.expanded ? "main" : undefined}>
			<NodeResizer
				color="#2563eb"
				handleStyle={{ width: 9, height: 9, borderRadius: 2 }}
				isVisible={Boolean(selected || data.expanded)}
				minHeight={data.expanded ? 320 : 48}
				minWidth={data.expanded ? 360 : 200}
				onResizeEnd={(_e, params) => data.onResizeEnd({ width: Math.round(params.width), height: Math.round(params.height) })}
			/>
			{data.expanded ? (
				<div className={`${styles.cardBody} ${styles.cardExpanded} nodrag nopan nowheel`}>
					<ExpandedMainCard
						main={data.main}
						onCollapse={data.onClose}
						onForkLatest={data.onForkLatest}
						session={data.session}
					/>
				</div>
			) : (
				<div
					className={`${styles.cardBody} ${styles.cardRoot} ${data.compact ? styles.cardCompact : ""} ${selected ? styles.cardSelected : ""}`}
					data-wb-root=""
					onClick={data.onOpen}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							data.onOpen();
						}
					}}
					role="button"
					tabIndex={0}
				>
					<div className={styles.rootTitle}>
						<span aria-hidden="true" className={styles.rootDot} />
						<span>{t("treeMainNode")}</span>
					</div>
					{data.compact ? (
						<span className={styles.rootMeta}>{t("treeBranchCount", data.writtenTotal)}</span>
					) : (
						<>
							<div className={styles.rootMeta}>{t("treeRootMeta", data.writtenTotal, data.groupCount)}</div>
							<div className={styles.rootFoot}>
								<span>{t("deskClickToChat")}</span>
								<span>›</span>
							</div>
						</>
					)}
				</div>
			)}
			{data.canSend && !data.expanded && data.onForkLatest ? (
				<button
					aria-label={t("deskNewBranch")}
					className={`${styles.sideForkBtn} nodrag`}
					data-wb-root-fork=""
					onClick={(e) => {
						e.stopPropagation();
						data.onForkLatest?.();
					}}
					title={t("deskNewBranch")}
					type="button"
				>
					+
				</button>
			) : null}
			<Handle className={styles.handle} id="bottom" position={Position.Bottom} type="source" />
		</div>
	);
});

const AnchorNode = memo(function AnchorNode({ data, selected }: NodeProps<Node<AnchorNodeData>>) {
	const { t } = useMessages(messages);
	const spec = DESK_SPECS[data.density];
	const isFull = data.density === "full";
	const hasQ = Boolean(data.preview?.question?.trim() || (data.preview?.images && data.preview.images.length > 0));
	const mode = data.density === "low" ? "compact" : isFull ? "full" : "clamped";

	return (
		<div className={styles.nodeShell} data-wb-card={`anchor:${data.answer}`} style={{ opacity: data.dimmed ? 0.32 : 1 }}>
			<NodeResizer
				color="#2563eb"
				handleStyle={{ width: 9, height: 9, borderRadius: 2 }}
				isVisible={Boolean(selected && !data.compact)}
				minHeight={72}
				minWidth={220}
				onResizeEnd={(_e, params) => data.onResizeEnd({ width: Math.round(params.width), height: Math.round(params.height) })}
			/>
			<Handle className={styles.handle} id="top" position={Position.Top} type="target" />
			<div
				className={`${styles.cardBody} ${data.compact ? styles.cardCompact : ""} ${
					selected || data.highlighted ? styles.cardSelected : ""
				}`}
				data-wb-anchor={data.answer}
			>
				{data.compact ? (
					<>
						<span className={styles.anchorTime}>{formatAnchorTime(data.answer)}</span>
						<span className={styles.branchMetaTrunc}>
							{data.preview?.question || data.preview?.reply || t("treeMainReply")}
						</span>
						<button
							className={`${styles.countBtn} nodrag ${data.collapsed ? styles.countBtnCollapsed : ""}`}
							data-wb-toggle-branch={data.answer}
							onClick={(e) => {
								e.stopPropagation();
								data.onToggleCollapse();
							}}
							type="button"
						>
							{data.collapsed ? "▸" : "▾"} {data.branchCount}
						</button>
					</>
				) : (
					<>
						<div className={styles.anchorHead}>
							<span className={styles.anchorTime}>{formatAnchorTime(data.answer)}</span>
							<span className={styles.spacer} />
							<button
								aria-expanded={!data.collapsed}
								aria-label={t("branchesToggleOne", data.branchCount, data.collapsed)}
								className={`${styles.countBtn} nodrag ${data.collapsed ? styles.countBtnCollapsed : ""}`}
								data-wb-toggle-branch={data.answer}
								onClick={(e) => {
									e.stopPropagation();
									data.onToggleCollapse();
								}}
								title={t("branchesToggleOne", data.branchCount, data.collapsed)}
								type="button"
							>
								<span>{data.collapsed ? "▸" : "▾"}</span>
								<span>{t("treeBranchCount", data.branchCount)}</span>
							</button>
							{data.canSend && data.onFork ? (
								<button
									aria-label={t("deskForkFromHere")}
									className={`${styles.headPlus} nodrag`}
									data-wb-anchor-fork={data.answer}
									onClick={(e) => {
										e.stopPropagation();
										data.onFork?.();
									}}
									title={t("deskForkFromHere")}
									type="button"
								>
									+
								</button>
							) : null}
						</div>
						{hasQ ? (
							<div className={`${styles.qaBoxQ} ${isFull ? "" : "nowheel"}`}>
								<RichPreview
									clampLines={isFull ? undefined : spec.anchorQClamp}
									images={data.preview?.images}
									mode={mode}
									text={data.preview?.question?.trim() ? `${t("treePromptPrefix")} ${data.preview.question}` : ""}
									workspace={data.workspace}
								/>
							</div>
						) : null}
						{spec.anchorAClamp > 0 ? (
							<div className={`${styles.qaBoxA} ${isFull ? styles.qaBoxFull : "nowheel"}`}>
								{data.preview?.reply ? (
									<RichPreview
										clampLines={isFull ? undefined : spec.anchorAClamp}
										mode={isFull ? "full" : "clamped"}
										text={`${t("treeReplyPrefix")} ${data.preview.reply}`}
										workspace={data.workspace}
									/>
								) : (
									<span className={styles.rootMeta}>{t("treeMainReply")}</span>
								)}
							</div>
						) : null}
					</>
				)}
			</div>
			<Handle className={styles.handle} id="right" position={Position.Right} type="source" />
			<Handle className={styles.handle} id="bottom" position={Position.Bottom} type="source" />
		</div>
	);
});

const BranchNode = memo(function BranchNode({ data, selected }: NodeProps<Node<BranchNodeData>>) {
	const { t } = useMessages(messages);
	const dotClass = data.thread.busy ? styles.dotBusy : data.thread.closed ? styles.dotClosed : styles.dotOpen;
	const isFull = data.density === "full";

	return (
		<div
			className={styles.nodeShell}
			data-wb-card={`thread:${data.thread.conversation}`}
			data-wb-expanded={data.expanded ? data.thread.conversation : undefined}
			style={{ opacity: data.dimmed ? 0.32 : 1 }}
		>
			<NodeResizer
				color="#2563eb"
				handleStyle={{ width: 9, height: 9, borderRadius: 2 }}
				isVisible={Boolean(selected || data.expanded)}
				minHeight={data.expanded ? 340 : 44}
				minWidth={data.expanded ? 380 : 210}
				onResizeEnd={(_e, params) => data.onResizeEnd({ width: Math.round(params.width), height: Math.round(params.height) })}
			/>
			<Handle className={styles.handle} id="left" position={Position.Left} type="target" />
			{data.expanded ? (
				<div className={`${styles.cardBody} ${styles.cardExpanded} nodrag nopan nowheel`}>
					<ExpandedThreadCard
						held={data.held}
						main={data.main}
						onCollapse={data.onClose}
						onForkSibling={data.onFork}
						session={data.session}
						thread={data.thread}
					/>
				</div>
			) : (
				<div
					className={`${styles.cardBody} ${data.compact ? styles.cardCompact : ""} ${
						data.thread.closed ? styles.cardClosed : ""
					} ${selected ? styles.cardSelected : ""}`}
					data-wb-node={data.thread.conversation}
					onDoubleClick={data.onOpen}
				>
					{data.compact ? (
						<>
							<span aria-hidden="true" className={`${styles.statusDot} ${styles.dotInline} ${dotClass}`} />
							<span className={`${styles.branchTitle} ${styles.branchTitleOne}`} onClick={data.onOpen}>
								{data.thread.title || t("untitled")}
							</span>
							<TimeAgo at={data.thread.startedAt} className={styles.anchorTime} />
						</>
					) : (
						<>
							<div className={styles.branchTop}>
								<span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} />
								<span className={`${styles.branchTitle} ${data.titleWrap ? "" : styles.branchTitleOne}`}>
									{data.thread.title || t("untitled")}
								</span>
							</div>
							{data.showPreview ? (
								<div className={`${styles.branchPreviewBox} ${isFull ? styles.branchPreviewFull : "nowheel"}`}>
									<ThreadPreviewText
										conversation={data.thread.conversation}
										enabled={data.previewEnabled}
										fallback={t("deskClickToChat")}
										richMode={isFull ? "full" : "clamped"}
										session={data.session}
									/>
								</div>
							) : null}
							<div className={styles.branchFoot}>
								<span className={styles.branchMetaTrunc}>
									{data.thread.busy
										? t("replying")
										: data.showMetaBy && data.modelName
											? `${data.modelName} · ${t("startedBy", data.thread.by.name)}`
											: (data.modelName ?? t("startedBy", data.thread.by.name))}
								</span>
								<TimeAgo at={data.thread.startedAt} />
								<button
									className={`${styles.openHint} nodrag`}
									onClick={(e) => {
										e.stopPropagation();
										data.onOpen();
									}}
									type="button"
								>
									{t("deskExpand")}
								</button>
							</div>
						</>
					)}
				</div>
			)}
			{data.canSend && data.onFork ? (
				<button
					aria-label={t("deskForkSibling")}
					className={`${styles.sideForkBtn} nodrag`}
					data-wb-node-fork={data.thread.conversation}
					onClick={(e) => {
						e.stopPropagation();
						data.onFork?.();
					}}
					title={t("deskForkSiblingHint")}
					type="button"
				>
					+
				</button>
			) : null}
		</div>
	);
});

const NODE_TYPES = {
	mainNode: MainNode,
	anchorNode: AnchorNode,
	branchNode: BranchNode,
};

export type FlowCanvasDeskProps = {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly held: HeldThreads;
	readonly visibleThreads: readonly Thread[];
	readonly writtenTotal: number;
	readonly anchorDensity: TreeDensity;
	readonly branchDensity: TreeDensity;
	readonly collapsedAnchors: ReadonlySet<number>;
	readonly anchorPreviews: ReadonlyMap<number, AnchorPreview>;
	readonly expandedKeys: readonly ExpandedKey[];
	readonly expandedSet: ReadonlySet<string>;
	readonly query: string;
	readonly resetLayoutSeq: number;
	readonly fitViewSeq: number;
	readonly onOpenKey: (key: ExpandedKey) => void;
	readonly onCloseKey: (id: string) => void;
	readonly onToggleAnchorBranches: (answer: number) => void;
	readonly onForkLatest: (() => void) | undefined;
	readonly onForkFromAnswer: ((answer: number) => void) | undefined;
};

function FlowCanvasInner(props: FlowCanvasDeskProps) {
	const {
		session,
		main,
		held,
		visibleThreads,
		writtenTotal,
		anchorDensity,
		branchDensity,
		collapsedAnchors,
		anchorPreviews,
		expandedKeys,
		expandedSet,
		query,
		resetLayoutSeq,
		fitViewSeq,
		onOpenKey,
		onCloseKey,
		onToggleAnchorBranches,
		onForkLatest,
		onForkFromAnswer,
	} = props;

	const { t } = useMessages(messages);
	const workspace = useSessionWorkspaceId(session);
	const { infoOf } = useOffered(session);
	const { fitView, setCenter } = useReactFlow();

	const [customPos, setCustomPos] = useState<PosMap>(() => loadJsonMap<Point>(rfPosKey(session)));
	const [customSizes, setCustomSizes] = useState<SizeMap>(() => loadJsonMap<Size>(rfSizeKey(session)));
	const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
	const initialCenteredRef = useRef(false);

	const canSend = held.can.send !== undefined;
	const isFocusMode = expandedKeys.length > 0;
	const anchorSpec = DESK_SPECS[anchorDensity];
	const branchSpec = DESK_SPECS[branchDensity];
	const normalizedQuery = query.trim().toLowerCase();

	const previewEnabledSet = useMemo(() => {
		if (!branchSpec.showPreview) return new Set<string>();
		const open = [...visibleThreads].filter((th) => !th.closed && th.title !== "").sort((a, b) => b.startedAt - a.startedAt);
		return new Set(open.slice(0, LATEST_PREVIEW_LIMIT).map((th) => th.conversation));
	}, [visibleThreads, branchSpec.showPreview]);

	const savePos = useCallback(
		(id: string, pos: Point) => {
			setCustomPos((prev) => {
				const next = { ...prev, [id]: { x: Math.round(pos.x), y: Math.round(pos.y) } };
				saveJsonMap(rfPosKey(session), next);
				return next;
			});
		},
		[session],
	);

	const saveSize = useCallback(
		(id: string, size: Size) => {
			setCustomSizes((prev) => {
				const next = { ...prev, [id]: size };
				saveJsonMap(rfSizeKey(session), next);
				return next;
			});
		},
		[session],
	);

	// Reset custom positions & sizes when user clicks "自动排树".
	const prevResetSeqRef = useRef(resetLayoutSeq);
	useEffect(() => {
		if (resetLayoutSeq === prevResetSeqRef.current) return;
		prevResetSeqRef.current = resetLayoutSeq;
		setCustomPos({});
		setCustomSizes({});
		saveJsonMap(rfPosKey(session), {});
		saveJsonMap(rfSizeKey(session), {});
		window.requestAnimationFrame(() => void fitView({ padding: 0.14, duration: 240 }));
	}, [resetLayoutSeq, session, fitView]);

	const prevFitSeqRef = useRef(fitViewSeq);
	useEffect(() => {
		if (fitViewSeq === prevFitSeqRef.current) return;
		prevFitSeqRef.current = fitViewSeq;
		window.requestAnimationFrame(() => void fitView({ padding: 0.14, duration: 240 }));
	}, [fitViewSeq, fitView]);

	const { computedNodes, computedEdges, oldestCenter, newestCenter } = useMemo(() => {
		const grouped = new Map<number, Thread[]>();
		for (const th of visibleThreads) {
			const bucket = grouped.get(th.answer);
			if (bucket) bucket.push(th);
			else grouped.set(th.answer, [th]);
		}
		const sortedAnswers = [...grouped.keys()].sort((a, b) => a - b);

		const focusedAnswers = new Set<number>();
		for (const th of visibleThreads) {
			if (expandedSet.has(`thread:${th.conversation}`)) focusedAnswers.add(th.answer);
		}

		const rootExpanded = expandedSet.has("main");
		const rootDefW = rootExpanded ? EXPANDED_W : isFocusMode ? ROOT_COMPACT_W : ROOT_W;
		const rootDefH = rootExpanded ? EXPANDED_H : isFocusMode ? ROOT_COMPACT_H : ROOT_H;
		const rootSize = customSizes.root && !isFocusMode ? customSizes.root : customSizes["root:exp"] && rootExpanded ? customSizes["root:exp"] : { width: rootDefW, height: rootDefH };
		const rootPos = !isFocusMode && customPos.root ? customPos.root : { x: PAD_X, y: PAD_Y };

		const outNodes: Node[] = [
			{
				id: "root",
				type: "mainNode",
				position: rootPos,
				style: { width: rootSize.width, height: rootSize.height },
				data: {
					session,
					main,
					writtenTotal,
					groupCount: sortedAnswers.length,
					expanded: rootExpanded,
					compact: isFocusMode && !rootExpanded,
					canSend,
					onOpen: () => onOpenKey({ kind: "main" }),
					onClose: () => onCloseKey("main"),
					onForkLatest,
					onResizeEnd: (s) => saveSize(rootExpanded ? "root:exp" : "root", s),
				} satisfies MainNodeData,
			},
		];

		const outEdges: Edge[] = [];
		const col0W = rootExpanded ? Math.max(rootSize.width, anchorSpec.anchorW) : anchorSpec.anchorW;
		const branchX = PAD_X + col0W + branchSpec.colGap;
		let cursorY = PAD_Y + rootSize.height + ROOT_GAP_Y;
		let prevTrunkId = "root";
		let firstAnchorCenter: Point = { x: rootPos.x + rootSize.width / 2, y: rootPos.y + rootSize.height / 2 };
		let lastAnchorCenter: Point = firstAnchorCenter;

		for (let gi = 0; gi < sortedAnswers.length; gi += 1) {
			const answer = sortedAnswers[gi];
			const list = [...(grouped.get(answer) ?? [])].sort((a, b) => a.startedAt - b.startedAt);
			const isCollapsed = collapsedAnchors.has(answer);
			const isFocusedGroup = focusedAnswers.has(answer);
			const aCompact = isFocusMode && !isFocusedGroup;
			const aId = `anchor:${answer}`;
			const preview = anchorPreviews.get(answer);
			const customA = customSizes[aId];
			const aW = aCompact ? ANCHOR_COMPACT_W : (customA?.width ?? anchorSpec.anchorW);
			const aH = aCompact
				? ANCHOR_COMPACT_H
				: (customA?.height ?? (anchorDensity === "full" ? Math.max(anchorSpec.anchorH, 280) : anchorSpec.anchorH));

			const branchItems = isCollapsed ? [] : list;
			const branchRects = branchItems.map((th) => {
				const bId = `thread:${th.conversation}`;
				const bExpanded = expandedSet.has(bId);
				const bCompact = isFocusMode && !bExpanded;
				const sizeKey = bExpanded ? `${bId}:exp` : bId;
				const cs = customSizes[sizeKey];
				const w = bExpanded ? (cs?.width ?? EXPANDED_W) : bCompact ? BRANCH_COMPACT_W : (cs?.width ?? branchSpec.branchW);
				const h = bExpanded
					? (cs?.height ?? EXPANDED_H)
					: bCompact
						? BRANCH_COMPACT_H
						: (cs?.height ?? (branchDensity === "full" ? Math.max(branchSpec.branchH, 260) : branchSpec.branchH));
				return { th, bId, bExpanded, bCompact, sizeKey, w, h };
			});

			const bGap = isFocusMode ? 12 : branchSpec.branchGapY;
			const totalBranchH = branchRects.reduce((acc, s, idx) => acc + s.h + (idx > 0 ? bGap : 0), 0);
			const groupH = Math.max(aH, totalBranchH);
			const aPos = !isFocusMode && customPos[aId] ? customPos[aId] : { x: PAD_X, y: cursorY + Math.round((groupH - aH) / 2) };

			const anchorHit =
				!normalizedQuery ||
				(preview?.question ?? "").toLowerCase().includes(normalizedQuery) ||
				(preview?.reply ?? "").toLowerCase().includes(normalizedQuery) ||
				list.some(
					(th) => th.title.toLowerCase().includes(normalizedQuery) || th.by.name.toLowerCase().includes(normalizedQuery),
				);

			outNodes.push({
				id: aId,
				type: "anchorNode",
				position: aPos,
				style: { width: aW, height: aH },
				data: {
					answer,
					branchCount: list.length,
					collapsed: isCollapsed,
					compact: aCompact,
					density: anchorDensity,
					preview,
					workspace,
					canSend,
					dimmed: Boolean(normalizedQuery) && !anchorHit,
					highlighted: isFocusedGroup,
					onToggleCollapse: () => onToggleAnchorBranches(answer),
					onFork: onForkFromAnswer ? () => onForkFromAnswer(answer) : undefined,
					onResizeEnd: (s) => saveSize(aId, s),
				} satisfies AnchorNodeData,
			});

			const centerPt = { x: aPos.x + (branchX - PAD_X + branchSpec.branchW) / 2, y: aPos.y + aH / 2 };
			if (gi === 0) firstAnchorCenter = centerPt;
			lastAnchorCenter = centerPt;

			outEdges.push({
				id: `trunk:${prevTrunkId}->${aId}`,
				source: prevTrunkId,
				sourceHandle: "bottom",
				target: aId,
				targetHandle: "top",
				type: "smoothstep",
				markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: isFocusedGroup ? "#2563eb" : "#94a3b8" },
				style: { stroke: isFocusedGroup ? "#2563eb" : "#94a3b8", strokeWidth: isFocusedGroup ? 2.2 : 1.75 },
			});
			prevTrunkId = aId;

			let branchY = cursorY + Math.round((groupH - totalBranchH) / 2);
			for (const { th, bId, bExpanded, bCompact, sizeKey, w, h } of branchRects) {
				const bPos = !isFocusMode && customPos[bId] ? customPos[bId] : { x: branchX, y: branchY };
				const modelName = th.model ? (infoOf(th.model.provider, th.model.model)?.name ?? th.model.model) : undefined;
				const match =
					!normalizedQuery ||
					th.title.toLowerCase().includes(normalizedQuery) ||
					th.by.name.toLowerCase().includes(normalizedQuery) ||
					(preview?.question ?? "").toLowerCase().includes(normalizedQuery) ||
					(preview?.reply ?? "").toLowerCase().includes(normalizedQuery);
				const active = bExpanded;

				outNodes.push({
					id: bId,
					type: "branchNode",
					position: bPos,
					style: { width: w, height: h },
					data: {
						session,
						main,
						held,
						thread: th,
						modelName,
						expanded: bExpanded,
						compact: bCompact,
						density: branchDensity,
						showPreview: branchSpec.showPreview,
						previewEnabled: previewEnabledSet.has(th.conversation),
						showMetaBy: branchSpec.showMetaBy,
						titleWrap: branchSpec.titleClamp > 1,
						dimmed: Boolean(normalizedQuery) && !match,
						canSend,
						onOpen: () => onOpenKey({ kind: "thread", conversation: th.conversation }),
						onClose: () => onCloseKey(bId),
						onFork: onForkFromAnswer ? () => onForkFromAnswer(th.answer) : undefined,
						onResizeEnd: (s) => saveSize(sizeKey, s),
					} satisfies BranchNodeData,
				});

				outEdges.push({
					id: `edge:${aId}->${bId}`,
					source: aId,
					sourceHandle: "right",
					target: bId,
					targetHandle: "left",
					type: "default",
					markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: active ? "#2563eb" : "#94a3b8" },
					style: {
						stroke: active ? "#2563eb" : "#94a3b8",
						strokeWidth: active ? 2.4 : 1.6,
						strokeDasharray: th.closed ? "5 4" : undefined,
						opacity: isFocusMode && !active && !isFocusedGroup ? 0.28 : 1,
					},
				});
				branchY += h + bGap;
			}

			cursorY += groupH + Math.max(anchorSpec.groupGapY, branchSpec.groupGapY);
		}

		return {
			computedNodes: outNodes,
			computedEdges: outEdges,
			oldestCenter: firstAnchorCenter,
			newestCenter: lastAnchorCenter,
		};
	}, [
		visibleThreads,
		expandedSet,
		isFocusMode,
		customPos,
		customSizes,
		anchorSpec,
		branchSpec,
		anchorDensity,
		branchDensity,
		collapsedAnchors,
		anchorPreviews,
		normalizedQuery,
		session,
		main,
		held,
		writtenTotal,
		workspace,
		canSend,
		previewEnabledSet,
		infoOf,
		onOpenKey,
		onCloseKey,
		onToggleAnchorBranches,
		onForkLatest,
		onForkFromAnswer,
		saveSize,
	]);

	// Keep React Flow's live internal nodes synchronized whenever computed structure or data changes.
	useEffect(() => {
		setNodes(computedNodes);
	}, [computedNodes]);

	// Center on newest group once on mount.
	useEffect(() => {
		if (initialCenteredRef.current || computedNodes.length === 0) return;
		initialCenteredRef.current = true;
		window.requestAnimationFrame(() => {
			void setCenter(newestCenter.x, newestCenter.y, { zoom: 0.92, duration: 0 });
		});
	}, [computedNodes.length, newestCenter, setCenter]);

	// Smoothly fly camera to the most recently expanded card at 100% scale so it never sits off-screen.
	const prevExpandedLenRef = useRef(0);
	const prevLatestExpRef = useRef("");
	useEffect(() => {
		const latest = expandedKeys.length > 0 ? expandedKeys[expandedKeys.length - 1] : undefined;
		const latestId = latest ? (latest.kind === "main" ? "root" : `thread:${latest.conversation}`) : "";
		const grew = expandedKeys.length > prevExpandedLenRef.current;
		prevExpandedLenRef.current = expandedKeys.length;
		if (!latestId || latestId === prevLatestExpRef.current) {
			prevLatestExpRef.current = latestId;
			return;
		}
		prevLatestExpRef.current = latestId;
		if (!grew && expandedKeys.length > 1) return;
		const target = computedNodes.find((n) => n.id === latestId);
		if (!target) return;
		const w = typeof target.style?.width === "number" ? target.style.width : EXPANDED_W;
		const h = typeof target.style?.height === "number" ? target.style.height : EXPANDED_H;
		window.requestAnimationFrame(() => {
			void setCenter(target.position.x + w / 2 - 90, target.position.y + h / 2, { zoom: 1, duration: 240 });
		});
	}, [expandedKeys, computedNodes, setCenter]);

	return (
		<div className={styles.root} data-wb-viewport="">
			<ReactFlow
				className={styles.flow}
				edges={computedEdges}
				maxZoom={1.8}
				minZoom={0.2}
				nodeTypes={NODE_TYPES}
				nodes={nodes}
				onNodeDragStop={(_e, node) => {
					if (!isFocusMode) savePos(node.id, node.position);
				}}
				onNodesChange={onNodesChange}
				onlyRenderVisibleElements
				panOnDrag
				panOnScroll
				proOptions={{ hideAttribution: true }}
				zoomOnScroll={false}
			>
				<Background gap={22} size={1} variant={BackgroundVariant.Dots} />
				<Controls showInteractive />
				<MiniMap
					nodeColor={(n) => {
						if (n.type === "mainNode") return "#2563eb";
						if (n.type === "anchorNode") return "#64748b";
						const d = n.data as BranchNodeData | undefined;
						if (d?.expanded) return "#2563eb";
						return d?.thread?.closed ? "#cbd5e1" : "#16a34a";
					}}
					pannable
					zoomable
				/>
			</ReactFlow>

			<div className={styles.jumpBar}>
				<button
					className={styles.jumpBtn}
					data-wb-jump-oldest=""
					onClick={() => void setCenter(oldestCenter.x, oldestCenter.y, { zoom: 0.92, duration: 240 })}
					type="button"
				>
					↑ {t("deskJumpOldest")}
				</button>
				<button
					className={styles.jumpBtn}
					data-wb-jump-newest=""
					onClick={() => void setCenter(newestCenter.x, newestCenter.y, { zoom: 0.92, duration: 240 })}
					type="button"
				>
					↓ {t("deskJumpNewest")}
				</button>
				<span className={styles.jumpHint}>{t("rfCanvasHint")}</span>
			</div>
		</div>
	);
}

export function FlowCanvasDesk(props: FlowCanvasDeskProps) {
	return (
		<ReactFlowProvider>
			<FlowCanvasInner {...props} />
		</ReactFlowProvider>
	);
}
