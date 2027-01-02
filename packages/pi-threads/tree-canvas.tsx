// P1 Thread Tree Canvas: visualizes a session's main conversation spine and forked side threads
// as an interactive pan/zoom tree with smooth Bezier connectors and lazy main-answer excerpts.
import type { EntryId, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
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
import type { Thread } from "./contract.ts";
import { messages } from "./messages.ts";
import { useOffered } from "./shared/model-names.ts";
import styles from "./tree-canvas.module.css";

const VIEW_READ = ["view"] as const;
const MAX_SNIPPET_PAGES = 6;
const PAGE_LIMIT = 80;

// Spatial layout constants (4px grid)
const PAD_X = 40;
const PAD_Y = 36;
const ROOT_W = 240;
const ROOT_H = 64;
const ANCHOR_W = 248;
const ANCHOR_H = 76;
const BRANCH_W = 276;
const BRANCH_H = 78;
const COL_GAP = 104;
const BRANCH_GAP_Y = 12;
const GROUP_GAP_Y = 28;
const ROOT_GAP_Y = 36;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.75;

type Camera = { readonly x: number; readonly y: number; readonly scale: number };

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

function cleanExcerpt(raw: string): string {
	return raw
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/[#>*_`~]+/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 96);
}

function useMainAnswerSnippets(session: SessionId, main: ConversationKey, answers: readonly number[]) {
	const hold = useHeld(AgentConversation, { session, conversation: main }, VIEW_READ);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const action = useAction(reader);
	const [snippets, setSnippets] = useState<ReadonlyMap<number, string>>(() => new Map());
	const fetchedForRef = useRef<string>("");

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
							limit: PAGE_LIMIT,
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
						if (typeof msg.timestamp === "number" && msg.timestamp < oldestTs) {
							oldestTs = msg.timestamp;
						}
						if (msg.role === "assistant" && typeof msg.timestamp === "number" && wanted.has(msg.timestamp)) {
							const text = Array.isArray(msg.content)
								? msg.content
										.filter((p) => p?.type === "text" && typeof p.text === "string")
										.map((p) => p.text ?? "")
										.join(" ")
								: "";
							const snippet = cleanExcerpt(text);
							if (snippet) found.set(msg.timestamp, snippet);
						}
					}
				}
				if (found.size > 0 && !cancelled) {
					setSnippets(new Map(found));
				}
				if (items.length < PAGE_LIMIT || oldestTs < earliest || nextMax === undefined || nextMax < 0) break;
				maxEntry = nextMax;
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [reader, action.overlap, session, main, answersKey, answers]);

	return snippets;
}

function buildLayout(threads: readonly Thread[]): Layout {
	const grouped = new Map<number, Thread[]>();
	for (const thread of threads) {
		const bucket = grouped.get(thread.answer);
		if (bucket) bucket.push(thread);
		else grouped.set(thread.answer, [thread]);
	}

	const sortedAnswers = [...grouped.keys()].sort((a, b) => a - b);
	const rootX = PAD_X + Math.round((ANCHOR_W - ROOT_W) / 2);
	const rootY = PAD_Y;
	const anchorX = PAD_X;
	const branchX = PAD_X + ANCHOR_W + COL_GAP;

	let cursorY = rootY + ROOT_H + ROOT_GAP_Y;
	const groups: AnchorGroup[] = [];

	for (const answer of sortedAnswers) {
		const list = [...(grouped.get(answer) ?? [])].sort((a, b) => a.startedAt - b.startedAt);
		const branchTotalH = list.length * BRANCH_H + Math.max(0, list.length - 1) * BRANCH_GAP_Y;
		const groupH = Math.max(ANCHOR_H, branchTotalH);
		const anchorY = cursorY + Math.round((groupH - ANCHOR_H) / 2);
		const branchStartY = cursorY + Math.round((groupH - branchTotalH) / 2);

		const branchNodes = list.map((thread, idx) => ({
			thread,
			x: branchX,
			y: branchStartY + idx * (BRANCH_H + BRANCH_GAP_Y),
		}));

		groups.push({ answer, threads: list, anchorX, anchorY, branchNodes });
		cursorY += groupH + GROUP_GAP_Y;
	}

	const width = branchX + BRANCH_W + PAD_X;
	const height = Math.max(cursorY - GROUP_GAP_Y + PAD_Y, rootY + ROOT_H + PAD_Y);
	return { width, height, rootX, rootY, groups };
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
	const midX = x1 + (x2 - x1) * 0.5;
	return `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
}

export function ThreadTreeCanvas({
	session,
	main,
	threads,
	onOpenThread,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly threads: readonly Thread[];
	readonly onOpenThread: (conversation: ConversationKey) => void;
}) {
	const { t } = useMessages(messages);
	const { infoOf } = useOffered(session);
	const [query, setQuery] = useState("");
	const [hideClosed, setHideClosed] = useState(false);
	const [selectedAnchor, setSelectedAnchor] = useState<number | undefined>();
	const [hoveredAnchor, setHoveredAnchor] = useState<number | undefined>();
	const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
	const [dragging, setDragging] = useState(false);

	const viewportRef = useRef<HTMLDivElement>(null);
	const dragRef = useRef<{ pointerId: number; startX: number; startY: number; camX: number; camY: number } | undefined>(
		undefined,
	);
	const autoFittedRef = useRef(false);

	const visibleThreads = useMemo(() => {
		const written = threads.filter((each) => each.title !== "");
		return hideClosed ? written.filter((each) => !each.closed) : written;
	}, [threads, hideClosed]);

	const layout = useMemo(() => buildLayout(visibleThreads), [visibleThreads]);
	const anchorAnswers = useMemo(() => layout.groups.map((g) => g.answer), [layout.groups]);
	const snippets = useMainAnswerSnippets(session, main, anchorAnswers);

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

	return (
		<div className={styles.root} data-threads-tree="">
			<div className={styles.toolbar}>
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
						<svg
							aria-hidden="true"
							className={styles.edges}
							height={layout.height}
							width={layout.width}
						>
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
										(snippets.get(group.answer) ?? "").toLowerCase().includes(normalizedQuery);
									const isActive = activeAnchor === group.answer;
									const isDimmed =
										(activeAnchor !== undefined && !isActive) || (Boolean(normalizedQuery) && !matchQuery);
									const d = bezierPath(
										group.anchorX + ANCHOR_W,
										group.anchorY + ANCHOR_H / 2,
										x,
										y + BRANCH_H / 2,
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
							const snippet = snippets.get(group.answer);
							const anchorMatch =
								!normalizedQuery ||
								(snippet ?? "").toLowerCase().includes(normalizedQuery) ||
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
											inlineSize: `${ANCHOR_W}px`,
											blockSize: `${ANCHOR_H}px`,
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
											<div className={styles.anchorSnippet}>{snippet ?? t("treeMainReply")}</div>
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
											(snippet ?? "").toLowerCase().includes(normalizedQuery);
										const isActive = activeAnchor === group.answer;
										const isDimmed =
											(activeAnchor !== undefined && !isActive) || (Boolean(normalizedQuery) && !matches);
										const dotClass = thread.busy
											? styles.dotBusy
											: thread.closed
												? styles.dotClosed
												: styles.dotOpen;

										return (
											<div
												className={styles.nodeWrap}
												key={thread.conversation}
												style={{
													insetInlineStart: `${x}px`,
													insetBlockStart: `${y}px`,
													inlineSize: `${BRANCH_W}px`,
													blockSize: `${BRANCH_H}px`,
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
														<span className={styles.branchTitle}>{thread.title}</span>
													</div>
													<div className={styles.branchMeta}>
														<span className={styles.branchMetaTrunc}>
															{thread.busy
																? t("replying")
																: modelName
																	? `${modelName}`
																	: t("startedBy", thread.by.name)}
														</span>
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
