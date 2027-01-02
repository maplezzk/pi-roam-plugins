// Direction A: Fork Timeline Spine + Horizontal Multi-Column Live Session Deck.
// Keeps full Markdown + real uploaded image thumbnails in the left spine (zero truncation in High density)
// and opens 1..maxOpen (default 5) real 100%-scale Pi Roam Transcript + SessionComposer columns side-by-side.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ArrowBackIcon, ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./columns-desk.module.css";
import type { AnchorPreview, Thread } from "./contract.ts";
import { messages } from "./messages.ts";
import { RichPreview, useSessionWorkspaceId } from "./rich-preview.tsx";
import type { TreeDensity } from "./tree-density.ts";
import deskStyles from "./whiteboard-desk.module.css";
import {
	ExpandedMainCard,
	ExpandedThreadCard,
	formatAnchorTime,
	type ExpandedKey,
	type HeldThreads,
	keyId,
} from "./whiteboard-desk.tsx";

export function ColumnsDesk({
	session,
	main,
	held,
	anchorDensity,
	branchDensity,
	onSelectAnchorDensity,
	onSelectBranchDensity,
	collapsedAnchors,
	allBranchesCollapsed,
	onToggleAnchorBranches,
	onToggleAllBranches,
	deskModeBar,
	maxOpen,
	onStepMaxOpen,
	expandedKeys,
	onOpenKey,
	onCloseKey,
	onCollapseAll,
	hideClosed,
	onToggleHideClosed,
	query,
	onQueryChange,
	anchorPreviews,
	topInset,
	onForkLatest,
	onForkFromAnswer,
	forkPending,
	forkError,
	onCloseDesk,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly held: HeldThreads;
	readonly anchorDensity: TreeDensity;
	readonly branchDensity: TreeDensity;
	readonly onSelectAnchorDensity: (d: TreeDensity) => void;
	readonly onSelectBranchDensity: (d: TreeDensity) => void;
	readonly collapsedAnchors: ReadonlySet<number>;
	readonly allBranchesCollapsed: boolean;
	readonly onToggleAnchorBranches: (answer: number) => void;
	readonly onToggleAllBranches: () => void;
	readonly deskModeBar: React.ReactNode;
	readonly maxOpen: number;
	readonly onStepMaxOpen: (delta: number) => void;
	readonly expandedKeys: readonly ExpandedKey[];
	readonly onOpenKey: (key: ExpandedKey) => void;
	readonly onCloseKey: (id: string) => void;
	readonly onCollapseAll: () => void;
	readonly hideClosed: boolean;
	readonly onToggleHideClosed: () => void;
	readonly query: string;
	readonly onQueryChange: (q: string) => void;
	readonly anchorPreviews: ReadonlyMap<number, AnchorPreview>;
	readonly topInset: number;
	readonly onForkLatest: (() => void) | undefined;
	readonly onForkFromAnswer: ((answer: number) => void) | undefined;
	readonly forkPending: boolean;
	readonly forkError: string | undefined;
	readonly onCloseDesk: () => void;
}) {
	const { t } = useMessages(messages);
	const workspace = useSessionWorkspaceId(session);
	const { threads } = held.data;
	const [flashAnswer, setFlashAnswer] = useState<number | undefined>();
	const [newestFirst, setNewestFirst] = useState(true);
	const [statusFilter, setStatusFilter] = useState<"all" | "open" | "closed">(() =>
		hideClosed ? "open" : "all",
	);
	const groupRefs = useRef(new Map<number, HTMLDivElement>());
	const colRefs = useRef(new Map<string, HTMLDivElement>());

	const expandedSet = useMemo(() => new Set(expandedKeys.map(keyId)), [expandedKeys]);
	const latestId = expandedKeys.length > 0 ? keyId(expandedKeys[expandedKeys.length - 1]) : "";
	const closedTotal = threads.filter((each) => each.title !== "" && each.closed).length;
	const writtenTotal = threads.filter((each) => each.title !== "").length;
	const openTotal = writtenTotal - closedTotal;
	const normalizedQuery = query.trim().toLowerCase();

	const groups = useMemo(() => {
		const visible = threads.filter((each) => {
			const openHere = expandedSet.has(`thread:${each.conversation}`);
			if (each.title === "" && !openHere) return false;
			if (statusFilter === "open" && each.closed && !openHere) return false;
			if (statusFilter === "closed" && !each.closed && !openHere) return false;
			if (statusFilter === "all" && hideClosed && each.closed && !openHere) return false;
			return true;
		});
		const byAnswer = new Map<number, Thread[]>();
		for (const th of visible) {
			const bucket = byAnswer.get(th.answer);
			if (bucket) bucket.push(th);
			else byAnswer.set(th.answer, [th]);
		}
		return [...byAnswer.entries()]
			.sort(([a], [b]) => (newestFirst ? b - a : a - b))
			.map(([answer, list]) => ({
				answer,
				threads: [...list].sort((a, b) => (newestFirst ? b.startedAt - a.startedAt : a.startedAt - b.startedAt)),
			}))
			.filter(({ answer, threads: list }) => {
				if (!normalizedQuery) return true;
				const p = anchorPreviews.get(answer);
				return (
					(p?.question ?? "").toLowerCase().includes(normalizedQuery) ||
					(p?.reply ?? "").toLowerCase().includes(normalizedQuery) ||
					list.some(
						(th) =>
							th.title.toLowerCase().includes(normalizedQuery) ||
							th.by.name.toLowerCase().includes(normalizedQuery),
					)
				);
			});
	}, [threads, expandedSet, hideClosed, statusFilter, newestFirst, normalizedQuery, anchorPreviews]);

	// Scroll newly focused column smoothly into view inside the horizontal deck.
	useEffect(() => {
		if (!latestId) return;
		const el = colRefs.current.get(latestId);
		el?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
	}, [latestId]);

	const jumpToAnchor = (answer: number) => {
		const el = groupRefs.current.get(answer);
		if (!el) return;
		el.scrollIntoView({ behavior: "smooth", block: "center" });
		setFlashAnswer(answer);
		window.setTimeout(() => setFlashAnswer((cur) => (cur === answer ? undefined : cur)), 1600);
	};

	const previewMode = anchorDensity === "low" ? "compact" : anchorDensity === "full" ? "full" : "clamped";
	const densityText = (level: TreeDensity) =>
		t(
			level === "low"
				? "densityLow"
				: level === "medium"
					? "densityMedium"
					: level === "high"
						? "densityHigh"
						: "densityFull",
		);
	const latestThread = useMemo(() => {
		const open = threads.filter((th) => th.title !== "" && !th.closed);
		open.sort((a, b) => b.startedAt - a.startedAt);
		return open[0];
	}, [threads]);

	return (
		<div
			className={styles.root}
			data-columns-desk=""
			data-whiteboard-desk=""
			role="dialog"
			aria-label={t("deskModeColumns")}
			aria-modal="true"
			style={topInset > 0 ? { insetBlockStart: `${topInset}px` } : undefined}
		>
			<header className={deskStyles.topbar}>
				<button className={deskStyles.backBtn} data-wb-close="" onClick={onCloseDesk} type="button">
					<ArrowBackIcon />
					<span>{t("deskBack")}</span>
				</button>
				{deskModeBar}
				<span className={deskStyles.brandMeta}>{t("treeRootMeta", writtenTotal, groups.length)}</span>
				<span className={deskStyles.spacer} />
				<input
					aria-label={t("treeSearchPlaceholder")}
					className={deskStyles.search}
					onChange={(e) => onQueryChange(e.target.value)}
					placeholder={t("treeSearchPlaceholder")}
					type="search"
					value={query}
				/>
				<div aria-label={t("densityLayerAnchor")} className={deskStyles.densitySeg} data-wb-density-anchor="" role="group">
					<span className={deskStyles.densityLayerLabel}>{t("densityLayerAnchor")}</span>
					{(["low", "medium", "high", "full"] as const).map((level) => (
						<button
							aria-pressed={anchorDensity === level}
							className={deskStyles.densityBtn}
							data-wb-density-option={`anchor-${level}`}
							key={level}
							onClick={() => onSelectAnchorDensity(level)}
							type="button"
						>
							{densityText(level)}
						</button>
					))}
				</div>
				<div aria-label={t("densityLayerBranch")} className={deskStyles.densitySeg} data-wb-density-branch="" role="group">
					<span className={deskStyles.densityLayerLabel}>{t("densityLayerBranch")}</span>
					{(["low", "medium", "high", "full"] as const).map((level) => (
						<button
							aria-pressed={branchDensity === level}
							className={deskStyles.densityBtn}
							data-wb-density-option={`branch-${level}`}
							key={level}
							onClick={() => onSelectBranchDensity(level)}
							type="button"
						>
							{densityText(level)}
						</button>
					))}
				</div>
				<button
					aria-pressed={allBranchesCollapsed}
					className={deskStyles.toolBtn}
					data-wb-toggle-all-branches=""
					onClick={onToggleAllBranches}
					type="button"
				>
					{allBranchesCollapsed ? t("branchesExpandAll") : t("branchesCollapseAll")}
				</button>
				<div aria-label={t("deskMaxOpenAria")} className={deskStyles.limitGroup} data-wb-limit-control="">
					<span className={deskStyles.limitLabel}>{t("deskOpenLimit", expandedKeys.length, maxOpen)}</span>
					<button
						aria-label={t("deskMaxOpenDec")}
						className={deskStyles.limitStepBtn}
						data-wb-limit-dec=""
						disabled={maxOpen <= 1}
						onClick={() => onStepMaxOpen(-1)}
						type="button"
					>
						−
					</button>
					<span className={deskStyles.limitValue} data-wb-limit-value="">
						{maxOpen}
					</span>
					<button
						aria-label={t("deskMaxOpenInc")}
						className={deskStyles.limitStepBtn}
						data-wb-limit-inc=""
						disabled={maxOpen >= 12}
						onClick={() => onStepMaxOpen(1)}
						type="button"
					>
						+
					</button>
				</div>
				{expandedKeys.length > 0 ? (
					<button className={deskStyles.toolBtn} data-wb-collapse-all="" onClick={onCollapseAll} type="button">
						{t("deskCollapseAll")}
					</button>
				) : null}
			{closedTotal > 0 ? (
					<button
						aria-pressed={hideClosed}
						className={deskStyles.toolBtn}
						data-wb-hide-closed=""
						onClick={onToggleHideClosed}
						type="button"
					>
						{t("treeHideClosed", closedTotal)}
					</button>
				) : null}
				{onForkLatest ? (
					<button
						className={deskStyles.primaryBtn}
						data-wb-new-branch=""
						disabled={forkPending}
						onClick={onForkLatest}
						type="button"
					>
						+ {t("deskNewBranch")}
					</button>
				) : null}
			</header>

			<ErrorLine text={forkError} />

			<div className={styles.body}>
				{/* Left pinned Fork Timeline Spine */}
				<aside
					className={`${styles.spine} ${anchorDensity === "high" || anchorDensity === "full" ? styles.spineWide : ""}`}
					data-col-spine=""
				>
					<div className={styles.spineControls}>
						<div className={styles.filterTabs} role="group" aria-label={t("colFilterAria")}>
							<button
								aria-pressed={statusFilter === "all"}
								className={styles.filterTab}
								onClick={() => setStatusFilter("all")}
								type="button"
							>
								{t("colFilterAll", writtenTotal)}
							</button>
							<button
								aria-pressed={statusFilter === "open"}
								className={styles.filterTab}
								onClick={() => setStatusFilter("open")}
								type="button"
							>
								{t("colFilterOpen", openTotal)}
							</button>
							<button
								aria-pressed={statusFilter === "closed"}
								className={styles.filterTab}
								onClick={() => setStatusFilter("closed")}
								type="button"
							>
								{t("colFilterClosed", closedTotal)}
							</button>
						</div>
						<button
							className={styles.sortBtn}
							data-col-sort=""
							onClick={() => setNewestFirst((v) => !v)}
							type="button"
						>
							{newestFirst ? t("colSortNewest") : t("colSortOldest")}
						</button>
					</div>
					<div className={styles.spineScroll}>
						<button
							className={styles.mainBtn}
							data-col-open-main=""
							onClick={() => onOpenKey({ kind: "main" })}
							type="button"
						>
							<div className={styles.mainLeft}>
								<span className={styles.mainTitle}>
									<span aria-hidden="true" className={styles.rootDot} />
									{t("treeMainNode")}
								</span>
								<span className={styles.mainSub}>{t("treeRootMeta", writtenTotal, groups.length)}</span>
							</div>
							{onForkLatest ? (
								<span
									className={styles.miniPlus}
									onClick={(e) => {
										e.stopPropagation();
										onForkLatest();
									}}
									role="button"
									tabIndex={0}
									title={t("deskNewBranch")}
								>
									+
								</span>
							) : null}
						</button>

						{groups.map((group) => {
							const preview = anchorPreviews.get(group.answer);
							const flashing = flashAnswer === group.answer;
							const branchCollapsed = collapsedAnchors.has(group.answer);
							return (
								<section
									className={`${styles.group} ${flashing ? styles.groupFlash : ""}`}
									data-col-anchor={group.answer}
									key={group.answer}
									ref={(el) => {
										if (el) groupRefs.current.set(group.answer, el);
										else groupRefs.current.delete(group.answer);
									}}
								>
									<div className={styles.anchorHead}>
										<span className={styles.anchorTime}>{formatAnchorTime(group.answer)}</span>
										<button
											aria-expanded={!branchCollapsed}
											aria-label={t("branchesToggleOne", group.threads.length, branchCollapsed)}
											className={`${styles.anchorCount} ${branchCollapsed ? styles.anchorCountCollapsed : ""}`}
											data-wb-toggle-branch={group.answer}
											onClick={() => onToggleAnchorBranches(group.answer)}
											title={t("branchesToggleOne", group.threads.length, branchCollapsed)}
											type="button"
										>
											<span>{branchCollapsed ? "▸" : "▾"}</span>
											<span>{t("treeBranchCount", group.threads.length)}</span>
										</button>
										<span className={styles.headSpacer} />
										{onForkFromAnswer ? (
											<button
												aria-label={t("deskForkFromHere")}
												className={styles.miniPlus}
												disabled={forkPending}
												onClick={() => onForkFromAnswer(group.answer)}
												title={t("deskForkFromHere")}
												type="button"
											>
												+
											</button>
										) : null}
									</div>

									{preview?.question?.trim() || (preview?.images && preview.images.length > 0) ? (
										<div className={styles.anchorQ}>
											{anchorDensity !== "low" && preview?.question?.trim() && !(preview.images?.length && /^@\S+$/.test(preview.question.trim())) ? (
												<span className={styles.qaLabel}>{t("treePromptPrefix")}</span>
											) : null}
											<RichPreview
												clampLines={anchorDensity === "medium" ? 2 : anchorDensity === "high" ? 4 : undefined}
												images={preview?.images}
												mode={previewMode}
												text={preview?.question ?? ""}
												workspace={workspace}
											/>
										</div>
									) : null}

									{anchorDensity !== "low" && preview?.reply ? (
										<div className={styles.anchorA}>
											<span className={styles.qaLabel}>{t("treeReplyPrefix")}</span>
											<RichPreview
												clampLines={anchorDensity === "medium" ? 3 : anchorDensity === "high" ? 6 : undefined}
												mode={previewMode}
												text={preview.reply}
												workspace={workspace}
											/>
										</div>
									) : null}

									{branchCollapsed ? null : (
									<div className={styles.branchList}>
										{group.threads.map((thread) => {
											const id = `thread:${thread.conversation}`;
											const isOpen = expandedSet.has(id);
											const dotClass = thread.busy
												? styles.dotBusy
												: thread.closed
													? styles.dotClosed
													: styles.dotOpen;
											return (
												<div className={styles.branchRow} key={thread.conversation}>
													<span aria-hidden="true" className={styles.branchArrow}>
														→
													</span>
													<button
														className={`${styles.branchChip} ${isOpen ? styles.branchChipOpen : ""} ${
															thread.closed ? styles.branchChipClosed : ""
														}`}
														data-col-thread={thread.conversation}
														onClick={() => onOpenKey({ kind: "thread", conversation: thread.conversation })}
														type="button"
													>
														<span aria-hidden="true" className={`${styles.statusDot} ${dotClass}`} />
														<span className={styles.branchTextCol}>
															<span className={styles.branchTitle}>{thread.title || t("untitled")}</span>
															{branchDensity !== "low" ? (
																<span className={styles.branchMeta}>
																	{thread.busy ? t("replying") : thread.by.name}
																	<span>·</span>
																	<TimeAgo at={thread.startedAt} />
																	{isOpen ? <span>· {t("colOpenedTag")}</span> : null}
																</span>
															) : null}
														</span>
													</button>
													{onForkFromAnswer ? (
														<button
															aria-label={t("deskForkSibling")}
															className={styles.miniPlus}
															disabled={forkPending}
															onClick={() => onForkFromAnswer(thread.answer)}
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
									)}
								</section>
							);
						})}
					</div>
				</aside>

				{/* Right horizontal scrollable deck of 100%-scale live session columns */}
				<main className={styles.deck} data-col-deck="">
					{expandedKeys.length === 0 ? (
						<div className={styles.emptyDeck}>
							<div className={styles.emptyTitle}>{t("colEmptyTitle")}</div>
							<div>{t("colEmptyHint", maxOpen)}</div>
							<div className={styles.emptyActions}>
								<button
									className={deskStyles.toolBtn}
									onClick={() => onOpenKey({ kind: "main" })}
									type="button"
								>
									{t("colOpenMain")}
								</button>
								{latestThread ? (
									<button
										className={deskStyles.primaryBtn}
										onClick={() => onOpenKey({ kind: "thread", conversation: latestThread.conversation })}
										type="button"
									>
										{t("colOpenLatest")}
									</button>
								) : null}
							</div>
						</div>
					) : (
						expandedKeys.map((key) => {
							const id = keyId(key);
							const active = id === latestId;
							const single = expandedKeys.length === 1;
							if (key.kind === "main") {
								return (
									<div
										className={`${styles.column} ${single ? styles.columnSingle : ""} ${
											active ? styles.columnActive : ""
										}`}
										data-col-panel="main"
										key={id}
										onPointerDown={() => onOpenKey(key)}
										ref={(el) => {
											if (el) colRefs.current.set(id, el);
											else colRefs.current.delete(id);
										}}
									>
										<div className={styles.colBody}>
											<ExpandedMainCard
												main={main}
												onCollapse={() => onCloseKey(id)}
												onForkLatest={onForkLatest}
												session={session}
											/>
										</div>
									</div>
								);
							}
							const thread = threads.find((th) => th.conversation === key.conversation);
							if (!thread) return null;
							return (
								<div
									className={`${styles.column} ${single ? styles.columnSingle : ""} ${
										active ? styles.columnActive : ""
									}`}
									data-col-panel={thread.conversation}
									key={id}
									onPointerDown={() => onOpenKey(key)}
									ref={(el) => {
										if (el) colRefs.current.set(id, el);
										else colRefs.current.delete(id);
									}}
								>
									<div className={styles.colHeadOrigin}>
										<button
											className={styles.originBtn}
											onClick={() => jumpToAnchor(thread.answer)}
											type="button"
										>
											← {t("colFromAnchor", formatAnchorTime(thread.answer))}
										</button>
									</div>
									<div className={styles.colBody}>
										<ExpandedThreadCard
											held={held}
											main={main}
											onCollapse={() => onCloseKey(id)}
											onForkSibling={onForkFromAnswer ? () => onForkFromAnswer(thread.answer) : undefined}
											session={session}
											thread={thread}
										/>
									</div>
								</div>
							);
						})
					)}
				</main>
			</div>
		</div>
	);
}
