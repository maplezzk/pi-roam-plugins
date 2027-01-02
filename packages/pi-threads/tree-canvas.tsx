// P1 Thread Tree Canvas: visualizes a session's main conversation spine and forked side threads
// as an interactive pan/zoom tree with smooth Bezier connectors, worker-backed anchor Q/A previews,
// and a persisted low/medium/high information density switch.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type Held, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { Thread, Threads } from "./contract.ts";
import { messages } from "./messages.ts";
import { useOffered } from "./shared/model-names.ts";
import styles from "./tree-canvas.module.css";
import {
	type DensitySpec,
	loadTreeDensity,
	saveTreeDensity,
	TREE_DENSITIES,
	TREE_PANE_SPECS,
	type TreeDensity,
} from "./tree-density.ts";
import { ThreadPreviewText, useAnchorPreviews } from "./whiteboard-desk.tsx";

type HeldThreads = Held<typeof Threads, readonly ["threads"]>;

// Spatial layout constants (4px grid)
const PAD_X = 40;
const PAD_Y = 36;
const ROOT_W = 240;
const ROOT_H = 64;
const ROOT_GAP_Y = 36;
const LATEST_PREVIEW_LIMIT = 30;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.75;

type Camera = { readonly x: number; readonly y: number; readonly scale: number };

type AnchorGroup = {
	readonly answer: number;
	readonly threads: readonly Thread[];
	readonly anchorX: number;
	readonly anchorY: number;
	readonly branchNodes: readonly { readonly thread: Thread; readonly x: number; readonly y: number }[];
};

type Layout = {
	readonly width: number;
	readonly height: number;
	readonly rootX: number;
	readonly rootY: number;
	readonly groups: readonly AnchorGroup[];
};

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

function buildLayout(threads: readonly Thread[], spec: DensitySpec): Layout {
	const grouped = new Map<number, Thread[]>();
	for (const thread of threads) {
		const bucket = grouped.get(thread.answer);
		if (bucket) bucket.push(thread);
		else grouped.set(thread.answer, [thread]);
	}

	const sortedAnswers = [...grouped.keys()].sort((a, b) => a - b);
	const rootX = PAD_X + Math.round((spec.anchorW - ROOT_W) / 2);
	const rootY = PAD_Y;
	const anchorX = PAD_X;
	const branchX = PAD_X + spec.anchorW + spec.colGap;

	let cursorY = rootY + ROOT_H + ROOT_GAP_Y;
	const groups: AnchorGroup[] = [];

	for (const answer of sortedAnswers) {
		const list = [...(grouped.get(answer) ?? [])].sort((a, b) => a.startedAt - b.startedAt);
		const branchTotalH = list.length * spec.branchH + Math.max(0, list.length - 1) * spec.branchGapY;
		const groupH = Math.max(spec.anchorH, branchTotalH);
		const anchorY = cursorY + Math.round((groupH - spec.anchorH) / 2);
		const branchStartY = cursorY + Math.round((groupH - branchTotalH) / 2);

		const branchNodes = list.map((thread, idx) => ({
			thread,
			x: branchX,
			y: branchStartY + idx * (spec.branchH + spec.branchGapY),
		}));

		groups.push({ answer, threads: list, anchorX, anchorY, branchNodes });
		cursorY += groupH + spec.groupGapY;
	}

	const width = branchX + spec.branchW + PAD_X;
	const height = Math.max(cursorY - spec.groupGapY + PAD_Y, rootY + ROOT_H + PAD_Y);
	return { width, height, rootX, rootY, groups };
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
	const midX = x1 + (x2 - x1) * 0.5;
	return `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
}

export function ThreadTreeCanvas({
	session,
	held,
	threads,
	onOpenThread,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly held: HeldThreads;
	readonly threads: readonly Thread[];
	readonly onOpenThread: (conversation: ConversationKey) => void;
}) {
	const { t } = useMessages(messages);
	const { infoOf } = useOffered(session);
	const [query, setQuery] = useState("");
	const [hideClosed, setHideClosed] = useState(false);
	const [density, setDensity] = useState<TreeDensity>(() => loadTreeDensity());
	const [selectedAnchor, setSelectedAnchor] = useState<number | undefined>();
	const [hoveredAnchor, setHoveredAnchor] = useState<number | undefined>();
	const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
	const [dragging, setDragging] = useState(false);

	const viewportRef = useRef<HTMLDivElement>(null);
	const dragRef = useRef<{ pointerId: number; startX: number; startY: number; camX: number; camY: number } | undefined>(
		undefined,
	);
	const autoFittedRef = useRef(false);
	const prevDensityRef = useRef<TreeDensity>(density);
	const prevLayoutRef = useRef<{ readonly width: number; readonly height: number } | undefined>(undefined);

	const spec = TREE_PANE_SPECS[density];
	const selectDensity = (next: TreeDensity) => {
		if (next === density) return;
		prevLayoutRef.current = { width: layout.width, height: layout.height };
		setDensity(next);
		saveTreeDensity(next);
	};

	const visibleThreads = useMemo(() => {
		const written = threads.filter((each) => each.title !== "");
		return hideClosed ? written.filter((each) => !each.closed) : written;
	}, [threads, hideClosed]);

	const previewEnabledSet = useMemo(() => {
		if (!spec.showPreview) return new Set<string>();
		const sortedOpen = [...visibleThreads]
			.filter((th) => !th.closed && th.title !== "")
			.sort((a, b) => b.startedAt - a.startedAt);
		return new Set(sortedOpen.slice(0, LATEST_PREVIEW_LIMIT).map((th) => th.conversation));
	}, [visibleThreads, spec.showPreview]);

	const layout = useMemo(() => buildLayout(visibleThreads, spec), [visibleThreads, spec]);
	const distinctAnswerCount = useMemo(() => new Set(threads.map((th) => th.answer)).size, [threads]);
	const anchorPreviews = useAnchorPreviews(held, distinctAnswerCount);
	const snippetOf = (answer: number) => {
		const p = anchorPreviews.get(answer);
		return p ? `${p.question} ${p.reply}`.trim() : "";
	};

	const normalizedQuery = query.trim().toLowerCase();
	const activeAnchor = hoveredAnchor ?? selectedAnchor;

	const fitToView = useCallback(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		if (vw <= 0 || vh <= 0 || layout.width <= 0 || layout.height <= 0) return;
		const scaleX = (vw - 24) / layout.width;
		const scaleY = (vh - 24) / layout.height;
		const scale = Math.max(MIN_ZOOM, Math.min(1, Math.min(scaleX, scaleY)));
		const x = Math.round((vw - layout.width * scale) / 2);
		const y = Math.round(Math.max(16, (vh - layout.height * scale) / 2));
		setCamera({ x, y, scale });
	}, [layout.width, layout.height]);

	useLayoutEffect(() => {
		if (autoFittedRef.current || visibleThreads.length === 0) return;
		const vp = viewportRef.current;
		if (!vp || vp.clientWidth === 0) return;
		autoFittedRef.current = true;
		fitToView();
	}, [fitToView, visibleThreads.length]);

	// Keep the user anchored on the same relative region of the tree when switching density levels.
	useLayoutEffect(() => {
		if (prevDensityRef.current === density) return;
		prevDensityRef.current = density;
		const prev = prevLayoutRef.current;
		const vp = viewportRef.current;
		if (!prev || !vp || vp.clientWidth === 0 || vp.clientHeight === 0) return;
		const vw = vp.clientWidth;
		const vh = vp.clientHeight;
		setCamera((cam) => {
			const ratioY = Math.max(0, Math.min(1, (vh / 2 - cam.y) / Math.max(1, prev.height * cam.scale)));
			const x = Math.round((vw - layout.width * cam.scale) / 2);
			const y = Math.round(vh / 2 - ratioY * layout.height * cam.scale);
			return { ...cam, x, y };
		});
	}, [density, layout.width, layout.height]);

	const zoomBy = useCallback((factor: number) => {
		const vp = viewportRef.current;
		const cx = vp ? vp.clientWidth / 2 : 0;
		const cy = vp ? vp.clientHeight / 2 : 0;
		setCamera((prev) => {
			const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.scale * factor));
			const ratio = nextScale / prev.scale;
			return {
				scale: nextScale,
				x: cx - (cx - prev.x) * ratio,
				y: cy - (cy - prev.y) * ratio,
			};
		});
	}, []);

	// Attach non-passive wheel listener so zooming never leaks scroll to outer panels.
	useEffect(() => {
		const vp = viewportRef.current;
		if (!vp) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const rect = vp.getBoundingClientRect();
			if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) >= 4) {
				const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
				const mx = event.clientX - rect.left;
				const my = event.clientY - rect.top;
				setCamera((prev) => {
					const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.scale * factor));
					const ratio = nextScale / prev.scale;
					return {
						scale: nextScale,
						x: mx - (mx - prev.x) * ratio,
						y: my - (my - prev.y) * ratio,
					};
				});
			} else {
				setCamera((prev) => ({
					...prev,
					x: prev.x - event.deltaX,
					y: prev.y - event.deltaY,
				}));
			}
		};
		vp.addEventListener("wheel", onWheel, { passive: false });
		return () => vp.removeEventListener("wheel", onWheel);
	}, []);

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		const target = event.target as HTMLElement;
		if (target.closest("button")) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		dragRef.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			camX: camera.x,
			camY: camera.y,
		};
		setDragging(true);
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		setCamera((prev) => ({
			...prev,
			x: drag.camX + (event.clientX - drag.startX),
			y: drag.camY + (event.clientY - drag.startY),
		}));
	};

	const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		dragRef.current = undefined;
		setDragging(false);
		try {
			event.currentTarget.releasePointerCapture(event.pointerId);
		} catch {
			// ignore if already released
		}
	};

	if (threads.filter((each) => each.title !== "").length === 0) {
		return <div className={styles.empty}>{t("none")}</div>;
	}

	const closedTotal = threads.filter((each) => each.title !== "" && each.closed).length;
	const trunkX = layout.rootX + Math.round(ROOT_W / 2);
	const densityLabel = (level: TreeDensity) =>
		level === "low"
			? t("densityLow")
			: level === "high"
				? t("densityHigh")
				: level === "full"
					? t("densityFull")
					: t("densityMedium");

	return (
		<div className={styles.root} data-threads-tree="" data-threads-tree-density={density}>
			<div className={styles.toolbar}>
				<input
					aria-label={t("treeSearchPlaceholder")}
					className={styles.search}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={t("treeSearchPlaceholder")}
					type="search"
					value={query}
				/>
				<div aria-label={t("densityAria")} className={styles.densitySeg} data-threads-tree-density-control="" role="group">
					{TREE_DENSITIES.map((level) => (
						<button
							aria-pressed={density === level}
							className={styles.densityBtn}
							data-threads-tree-density-btn={level}
							key={level}
							onClick={() => selectDensity(level)}
							type="button"
						>
							{densityLabel(level)}
						</button>
					))}
				</div>
				{closedTotal > 0 ? (
					<button
						aria-pressed={hideClosed}
						className={styles.toolBtn}
						data-threads-tree-hide-closed=""
						onClick={() => {
							setHideClosed((v) => !v);
							autoFittedRef.current = false;
						}}
						type="button"
					>
						{t("treeHideClosed", closedTotal)}
					</button>
				) : null}
				<span className={styles.spacer} />
				<div className={styles.zoomGroup}>
					<button
						aria-label={t("treeZoomOut")}
						className={styles.toolBtn}
						onClick={() => zoomBy(1 / 1.2)}
						type="button"
					>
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
					<button
						aria-label={t("treeZoomIn")}
						className={styles.toolBtn}
						onClick={() => zoomBy(1.2)}
						type="button"
					>
						+
					</button>
					<button className={styles.toolBtn} data-threads-tree-fit="" onClick={fitToView} type="button">
						{t("treeFit")}
					</button>
				</div>
			</div>

			{visibleThreads.length === 0 ? (
				<div className={styles.empty}>{t("treeAllClosed")}</div>
			) : (
				<div
					className={`${styles.viewport} ${dragging ? styles.viewportDragging : ""}`}
					data-threads-tree-viewport=""
					onClick={(e) => {
						if (!(e.target as HTMLElement).closest("button")) setSelectedAnchor(undefined);
					}}
					onPointerCancel={endDrag}
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onPointerUp={endDrag}
					ref={viewportRef}
				>
					<div
						className={styles.stage}
						style={{
							inlineSize: `${layout.width}px`,
							blockSize: `${layout.height}px`,
							transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`,
						}}
					>
						<svg aria-hidden="true" className={styles.edges} height={layout.height} width={layout.width}>
							{layout.groups.length > 0 ? (
								<line
									className={`${styles.edgeTrunk} ${activeAnchor !== undefined ? styles.edgeDimmed : ""}`}
									x1={trunkX}
									x2={trunkX}
									y1={layout.rootY + ROOT_H}
									y2={layout.groups[layout.groups.length - 1].anchorY}
								/>
							) : null}
							{layout.groups.map((group) =>
								group.branchNodes.map(({ thread, x, y }) => {
									const matchQuery =
										!normalizedQuery ||
										thread.title.toLowerCase().includes(normalizedQuery) ||
										thread.by.name.toLowerCase().includes(normalizedQuery) ||
										snippetOf(group.answer).toLowerCase().includes(normalizedQuery);
									const isActive = activeAnchor === group.answer;
									const isDimmed =
										(activeAnchor !== undefined && !isActive) || (Boolean(normalizedQuery) && !matchQuery);
									const d = bezierPath(
										group.anchorX + spec.anchorW,
										group.anchorY + spec.anchorH / 2,
										x,
										y + spec.branchH / 2,
									);
									return (
										<path
											className={`${styles.edgeBranch} ${isActive ? styles.edgeActive : ""} ${
												thread.closed ? styles.edgeClosed : ""
											} ${isDimmed ? styles.edgeDimmed : ""}`}
											d={d}
											key={thread.conversation}
										/>
									);
								}),
							)}
						</svg>

						{/* Main session root node */}
						<div
							className={styles.nodeWrap}
							style={{
								insetInlineStart: `${layout.rootX}px`,
								insetBlockStart: `${layout.rootY}px`,
								inlineSize: `${ROOT_W}px`,
								blockSize: `${ROOT_H}px`,
							}}
						>
							<div className={styles.rootCard} data-threads-tree-root="">
								<div className={styles.rootTitle}>
									<span aria-hidden="true" className={styles.rootDot} />
									<span>{t("treeMainNode")}</span>
								</div>
								<div className={styles.rootMeta}>
									{t("treeRootMeta", visibleThreads.length, layout.groups.length)}
								</div>
							</div>
						</div>

						{/* Anchor & branch cards */}
						{layout.groups.map((group) => {
							const preview = anchorPreviews.get(group.answer);
							const snippet = snippetOf(group.answer);
							const anchorMatch =
								!normalizedQuery ||
								snippet.toLowerCase().includes(normalizedQuery) ||
								group.threads.some(
									(th) =>
										th.title.toLowerCase().includes(normalizedQuery) ||
										th.by.name.toLowerCase().includes(normalizedQuery),
								);
							const anchorDimmed =
								(activeAnchor !== undefined && activeAnchor !== group.answer) ||
								(Boolean(normalizedQuery) && !anchorMatch);

							return (
								<div key={group.answer}>
									<div
										className={styles.nodeWrap}
										style={{
											insetInlineStart: `${group.anchorX}px`,
											insetBlockStart: `${group.anchorY}px`,
											inlineSize: `${spec.anchorW}px`,
											blockSize: `${spec.anchorH}px`,
										}}
									>
										<button
											aria-pressed={selectedAnchor === group.answer}
											className={`${styles.anchorCard} ${anchorDimmed ? styles.dimmed : ""}`}
											data-threads-tree-anchor={group.answer}
											onClick={() =>
												setSelectedAnchor((cur) => (cur === group.answer ? undefined : group.answer))
											}
											onMouseEnter={() => setHoveredAnchor(group.answer)}
											onMouseLeave={() => setHoveredAnchor(undefined)}
											type="button"
										>
											<div className={styles.anchorHead}>
												<span className={styles.anchorTime}>{formatAnchorTime(group.answer)}</span>
												<span className={styles.anchorCount}>{t("treeBranchCount", group.threads.length)}</span>
											</div>
											{preview?.question ? (
												<div className={`${styles.anchorQ} ${density === "high" || density === "full" ? styles.anchorQHigh : ""}`}>
													{t("treePromptPrefix")} {preview.question}
												</div>
											) : null}
											{spec.anchorAClamp > 0 ? (
												<div
													className={
														preview?.reply
															? `${styles.anchorA} ${density === "high" || density === "full" ? styles.anchorAHigh : ""}`
															: styles.anchorEmpty
													}
												>
													{preview?.reply ? `${t("treeReplyPrefix")} ${preview.reply}` : t("treeMainReply")}
												</div>
											) : !preview?.question ? (
												<div className={styles.anchorEmpty}>{preview?.reply || t("treeMainReply")}</div>
											) : null}
										</button>
									</div>

									{group.branchNodes.map(({ thread, x, y }) => {
										const modelName = thread.model
											? (infoOf(thread.model.provider, thread.model.model)?.name ?? thread.model.model)
											: undefined;
										const matches =
											!normalizedQuery ||
											thread.title.toLowerCase().includes(normalizedQuery) ||
											thread.by.name.toLowerCase().includes(normalizedQuery) ||
											snippet.toLowerCase().includes(normalizedQuery);
										const isActive = activeAnchor === group.answer;
										const isDimmed =
											(activeAnchor !== undefined && !isActive) || (Boolean(normalizedQuery) && !matches);
										const dotClass = thread.busy
											? styles.dotBusy
											: thread.closed
												? styles.dotClosed
												: styles.dotOpen;
										const metaText = thread.busy
											? t("replying")
											: spec.showMetaBy && modelName
												? `${modelName} · ${t("startedBy", thread.by.name)}`
												: (modelName ?? t("startedBy", thread.by.name));

										return (
											<div
												className={styles.nodeWrap}
												key={thread.conversation}
												style={{
													insetInlineStart: `${x}px`,
													insetBlockStart: `${y}px`,
													inlineSize: `${spec.branchW}px`,
													blockSize: `${spec.branchH}px`,
												}}
											>
												<button
													className={`${styles.branchCard} ${thread.closed ? styles.branchClosed : ""} ${
														isActive ? styles.branchActive : ""
													} ${isDimmed ? styles.dimmed : ""}`}
													data-threads-tree-node={thread.conversation}
													onClick={() => onOpenThread(thread.conversation)}
													onMouseEnter={() => setHoveredAnchor(group.answer)}
													onMouseLeave={() => setHoveredAnchor(undefined)}
													title={thread.title}
													type="button"
												>
													<div className={styles.branchTop}>
														<span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} />
														<span
															className={`${styles.branchTitle} ${spec.titleClamp === 1 ? styles.branchTitleOne : ""}`}
														>
															{thread.title}
														</span>
													</div>
													{spec.showPreview ? (
														<ThreadPreviewText
															className={styles.branchPreview}
															conversation={thread.conversation}
															enabled={previewEnabledSet.has(thread.conversation)}
															fallback={t("deskClickToChat")}
															mutedClassName={styles.branchPreviewMuted}
															session={session}
														/>
													) : null}
													<div className={styles.branchMeta}>
														<span className={styles.branchMetaTrunc}>{metaText}</span>
														<TimeAgo at={thread.startedAt} />
														<span aria-hidden="true" className={styles.branchChevron}>
															›
														</span>
													</div>
												</button>
											</div>
										);
									})}
								</div>
							);
						})}
					</div>

					<div className={styles.hintBar}>{t("treeHint")}</div>
				</div>
			)}
		</div>
	);
}
