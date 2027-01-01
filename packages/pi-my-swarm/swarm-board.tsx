// My Swarm board implementing rules/visual-design.md (proposal-multi-module-review golden layout):
// cool alabaster canvas, white 1px-bordered cards, honest KPI capsules, proportional segmented ledger bar
// with hatched N/A slices (no strikethrough), pill-based timeline feed, and docked composer.

import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowUpwardIcon,
	CheckIcon,
	DescriptionIcon,
	ErrorLine,
	type HeldThing,
	LinkIcon,
	SubdirectoryArrowRightIcon,
	useAction,
	useMessages,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useMemo, useState } from "react";
import { isAlertOrDoneMessage } from "./board.ts";
import { assignWorkerPaletteIndices, BeeAvatar } from "./bee-avatar.tsx";
import { getBeePalette } from "./bee-palette.ts";
import type { SwarmKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./swarm.module.css";
import { SwarmGraphView } from "./swarm-graph-view.tsx";
import { countGateProgress, type SwarmGateStatus, sanitizeWorkflowUrl } from "./workflow.ts";

export const SWARM_READ_FIELDS = [
	"title",
	"active",
	"head",
	"cwd",
	"sessionId",
	"channels",
	"plan",
	"members",
	"messages",
	"workflow",
	"summary",
	"updatedAt",
] as const;

type TabKey = "board" | "graph" | "members" | "plan";

function segClass(status: SwarmGateStatus): string {
	switch (status) {
		case "passed":
			return `${styles.seg} ${styles.segPassed}`;
		case "running":
			return `${styles.seg} ${styles.segRunning}`;
		case "failed":
		case "blocked":
			return `${styles.seg} ${styles.segFailed}`;
		case "skipped":
		case "not_applicable":
			return `${styles.seg} ${styles.segSkipped}`;
		default:
			return styles.seg;
	}
}

function gateTileClass(status: SwarmGateStatus): string {
	switch (status) {
		case "passed":
			return `${styles.gateTile} ${styles.gateTilePassed}`;
		case "running":
			return `${styles.gateTile} ${styles.gateTileRunning}`;
		case "failed":
		case "blocked":
			return `${styles.gateTile} ${styles.gateTileFailed}`;
		case "skipped":
		case "not_applicable":
			return `${styles.gateTile} ${styles.gateTileSkipped}`;
		default:
			return styles.gateTile;
	}
}

function authorBadgeStyle(
	author: string,
	paletteIndex: number | undefined,
): { backgroundColor: string; color: string; borderColor?: string } | undefined {
	if (author === "coordinator" || author === "user") return undefined;
	const [bg, border, , dark] = getBeePalette(author, paletteIndex);
	return { backgroundColor: bg, color: dark, borderColor: border };
}

function formatClock(ms: number): string {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function shortPathTail(fullPath: string): string {
	const cleaned = fullPath.replace(/\s*\(sha256:\s*([a-f0-9]+)\)\s*$/i, "").trim();
	const parts = cleaned.split("/").filter(Boolean);
	return parts.at(-1) ?? cleaned;
}

function shortArtifactSha(fullPath: string): string | undefined {
	const m = /\(sha256:\s*([a-f0-9]{6,})\)/i.exec(fullPath);
	return m ? m[1].slice(0, 8) : undefined;
}

function shouldShowPhase(active: boolean, phase: string | undefined): boolean {
	if (!phase?.trim()) return false;
	if (!active && /^(done|ended|stopped|finished|已结束)$/i.test(phase.trim())) return false;
	return true;
}

function isMemberDone(state: string | undefined): boolean {
	return state === "finished" || state === "killed" || state === "done" || state === "stopped";
}

function isMemberActive(state: string | undefined): boolean {
	return state === "working" || state === "running" || state === "busy";
}

function gateIconGlyph(status: SwarmGateStatus): string {
	switch (status) {
		case "passed":
			return "✓";
		case "running":
			return "●";
		case "failed":
		case "blocked":
			return "!";
		case "skipped":
		case "not_applicable":
			return "—";
		default:
			return "";
	}
}

/**
 * Render message text cleanly:
 * - Only highlight real `@mentions` outside quotes and code calls (prevents `"@worker-b"` inside JSON briefs turning into blue pills).
 * - Render inline backtick spans & `zzk__my_swarm__...(...)` tool invocations as subtle monospace chips.
 */
function renderMessageText(text: string): ReactNode {
	const chunks = text.split(/(`[^`]+`|zzk__my_swarm__[a-z_]+\([^)]*\)|\[(?:done|stopped|brief)\])/g);
	return chunks.map((chunk, i) => {
		if (!chunk) return null;
		if (chunk === "[done]") {
			return (
				<span key={`${i}-done`} className={styles.tokenDone}>
					{chunk}
				</span>
			);
		}
		if (chunk === "[stopped]") {
			return (
				<span key={`${i}-stop`} className={styles.tokenStopped}>
					{chunk}
				</span>
			);
		}
		if (chunk === "[brief]") {
			return (
				<span key={`${i}-brief`} className={styles.tokenBrief}>
					{chunk}
				</span>
			);
		}
		if (chunk.startsWith("`") && chunk.endsWith("`")) {
			return (
				<code key={`${i}-code`} className={styles.inlineCode}>
					{chunk.slice(1, -1)}
				</code>
			);
		}
		if (chunk.startsWith("zzk__my_swarm__")) {
			return (
				<code key={`${i}-call`} className={styles.inlineCode}>
					{chunk}
				</code>
			);
		}
		const parts: ReactNode[] = [];
		const re = /(^|\s)(@[a-zA-Z0-9#._-]+)/g;
		let last = 0;
		for (const match of chunk.matchAll(re)) {
			const start = match.index ?? 0;
			const lead = match[1] ?? "";
			const mention = match[2] ?? "";
			if (start > last) parts.push(chunk.slice(last, start));
			if (lead) parts.push(lead);
			parts.push(
				<span key={`${i}-${start}`} className={styles.mention}>
					{mention}
				</span>,
			);
			last = start + lead.length + mention.length;
		}
		if (last < chunk.length) parts.push(chunk.slice(last));
		return parts.length === 1 ? parts[0] : <span key={`${i}-txt`}>{parts}</span>;
	});
}

export function SwarmBoard({ held }: { readonly held: HeldThing<typeof SwarmKind, typeof SWARM_READ_FIELDS> }) {
	const { t } = useMessages(messages);
	const openConversation = useOpenConversation();
	const action = useAction(held);
	const [tab, setTab] = useState<TabKey>("board");
	const [channelFilter, setChannelFilter] = useState("*");
	const [memberFilter, setMemberFilter] = useState("");
	const [alertsOnly, setAlertsOnly] = useState(false);
	const [draft, setDraft] = useState("");
	const [confirmingFinish, setConfirmingFinish] = useState(false);
	const [copiedArtifact, setCopiedArtifact] = useState<string | null>(null);

	const data = held.data;
	const write = held.can.write;
	const edit = held.can.edit;
	const progress = countGateProgress(data.workflow);
	const paletteMap = useMemo(() => assignWorkerPaletteIndices(data.members), [data.members]);
	const memberByName = useMemo(() => new Map(data.members.map((m) => [m.name, m])), [data.members]);
	const memberStateMap = useMemo(() => new Map(data.members.map((m) => [m.name, m.state])), [data.members]);
	const hasGates = (data.workflow?.gates.length ?? 0) > 0;
	const hasArtifacts = (data.workflow?.artifacts.length ?? 0) > 0;
	const showPhase = shouldShowPhase(data.active, data.workflow?.phase);

	const phaseLabel = (raw: string | undefined): string => {
		const key = raw?.trim().toLowerCase() ?? "";
		switch (key) {
			case "plan":
			case "planning":
				return t("phasePlan");
			case "implement":
			case "implementing":
				return t("phaseImplement");
			case "code-review":
			case "review":
				return t("phaseCodeReview");
			case "e2e":
			case "verify":
				return t("phaseE2e");
			case "result-review":
				return t("phaseResultReview");
			case "delivery":
			case "finish":
				return t("phaseDelivery");
			default:
				return raw?.trim() ?? "";
		}
	};

	const memberStateLabel = (state: string | undefined): string => {
		switch (state) {
			case "working":
			case "running":
			case "busy":
				return t("stateWorking");
			case "idle":
				return t("stateIdle");
			case "finished":
			case "done":
				return t("stateFinished");
			case "killed":
			case "stopped":
				return t("stateKilled");
			default:
				return state || t("statePending");
		}
	};

	const gateLabel = (status: SwarmGateStatus): string => {
		switch (status) {
			case "passed":
				return t("gatePassed");
			case "running":
				return t("gateRunning");
			case "failed":
				return t("gateFailed");
			case "blocked":
				return t("gateBlocked");
			case "skipped":
				return t("gateSkipped");
			case "not_applicable":
				return t("gateNA");
			default:
				return t("gatePending");
		}
	};

	const highlightedGate = data.workflow?.gates.find(
		(g) => (g.status === "failed" || g.status === "blocked" || g.status === "running") && g.summary,
	);

	const showFilterBar = tab === "board" && (data.channels.length > 1 || data.members.length > 0);

	const filteredMessages = useMemo(() => {
		const reversed = [...data.messages].reverse();
		return reversed.filter((msg) => {
			if (channelFilter !== "*" && msg.channel !== channelFilter) return false;
			if (memberFilter && msg.author !== memberFilter) return false;
			if (alertsOnly && !isAlertOrDoneMessage(msg.text)) return false;
			return true;
		});
	}, [data.messages, channelFilter, memberFilter, alertsOnly]);

	const sendPost = async () => {
		if (!write) return;
		const text = draft.trim();
		if (!text) return;
		const res = await action.run((ctx) =>
			write.post(
				{
					author: "user",
					channel: channelFilter === "*" ? "main" : channelFilter,
					text,
				},
				ctx,
			),
		);
		if (res.kind === "done") setDraft("");
	};

	const finishSwarm = async () => {
		if (!edit) return;
		const res = await action.run((ctx) => edit.finish({ reason: "done" }, ctx));
		if (res.kind === "done") setConfirmingFinish(false);
	};

	const copyPath = (id: string, value: string) => {
		void navigator.clipboard?.writeText(value).then(() => {
			setCopiedArtifact(id);
			window.setTimeout(() => {
				setCopiedArtifact((prev) => (prev === id ? null : prev));
			}, 1400);
		});
	};

	const ledgerSummaryText = hasGates
		? progress.skipped > 0
			? `${progress.passed} ${t("gatePassed")} · ${progress.skipped} ${t("gateNA")}`
			: `${progress.passed} / ${progress.total}`
		: "";

	return (
		<div className={styles.shell} data-my-swarm-board="">
			<div className={styles.scrollArea}>
				{/* Top Hero Banner: Title left, compact KPI capsules right */}
				<header className={styles.hero}>
					<div className={styles.heroLeft}>
						<div className={styles.contextRow}>
							<span className={styles.contextPill}>
								{data.workflow?.preset ? `My Swarm · ${data.workflow.preset}` : "My Swarm"}
							</span>
							<span className={`${styles.statePill} ${data.active ? styles.statePillActive : styles.statePillEnded}`}>
								<span className={styles.stateDot} />
								<span>{data.active ? t("active") : t("ended")}</span>
							</span>
						</div>
						<div className={styles.titleLine}>
							<h2 className={styles.title}>{data.title}</h2>
						</div>
						{showPhase && <div className={styles.subtitle}>{phaseLabel(data.workflow?.phase)}</div>}
					</div>

					<div className={styles.heroRight}>
						<div className={styles.kpiRow}>
							{hasGates ? (
								<>
									<div className={`${styles.kpiCard} ${styles.kpiGreen}`}>
										<span className={styles.kpiValue}>{`${progress.passed}/${progress.applicable}`}</span>
										<span className={styles.kpiLabel}>{t("kpiPassed")}</span>
									</div>
									{progress.failed > 0 ? (
										<div className={`${styles.kpiCard} ${styles.kpiRed}`}>
											<span className={styles.kpiValue}>{progress.failed}</span>
											<span className={styles.kpiLabel}>{t("kpiFailed")}</span>
										</div>
									) : (
										<div className={`${styles.kpiCard} ${styles.kpiBlue}`}>
											<span className={styles.kpiValue}>{data.messages.length}</span>
											<span className={styles.kpiLabel}>{t("kpiMessages")}</span>
										</div>
									)}
									<div className={styles.kpiCard}>
										<span className={styles.kpiValue}>{data.members.length}</span>
										<span className={styles.kpiLabel}>{t("kpiMembers")}</span>
									</div>
								</>
							) : (
								<>
									<div className={`${styles.kpiCard} ${styles.kpiBlue}`}>
										<span className={styles.kpiValue}>{data.members.length}</span>
										<span className={styles.kpiLabel}>{t("kpiMembers")}</span>
									</div>
									<div className={styles.kpiCard}>
										<span className={styles.kpiValue}>{data.messages.length}</span>
										<span className={styles.kpiLabel}>{t("kpiMessages")}</span>
									</div>
									<div className={styles.kpiCard}>
										<span className={styles.kpiValue}>{data.channels.length}</span>
										<span className={styles.kpiLabel}>频道</span>
									</div>
								</>
							)}
						</div>

						{edit && data.active && (
							<div className={styles.heroActions}>
								{confirmingFinish ? (
									<>
										<button
											type="button"
											className={styles.dangerBtn}
											disabled={action.pending}
											onClick={finishSwarm}
										>
											{t("confirmFinish")}
										</button>
										<button
											type="button"
											className={styles.ghostBtn}
											disabled={action.pending}
											onClick={() => setConfirmingFinish(false)}
										>
											{t("cancel")}
										</button>
									</>
								) : (
									<button type="button" className={styles.ghostBtn} onClick={() => setConfirmingFinish(true)}>
										{t("finish")}
									</button>
								)}
							</div>
						)}
					</div>
				</header>

				{/* Workflow Ledger Card (only shown when gates or artifacts exist) */}
				{(hasGates || hasArtifacts || data.summary) && (
					<section className={styles.card}>
						{hasGates && (
							<>
								<div className={styles.cardHead}>
									<div className={styles.cardTitleGroup}>
										<span className={styles.darkPill}>{t("gatesTitle")}</span>
										{data.workflow?.workflow && (
											<span className={styles.cardTitle}>{data.workflow.workflow}</span>
										)}
									</div>
									<span className={styles.cardMeta}>{ledgerSummaryText}</span>
								</div>

								<div className={styles.ledgerBar} aria-label={ledgerSummaryText}>
									{data.workflow!.gates.map((gate) => (
										<span
											key={gate.id}
											className={segClass(gate.status)}
											title={`${gate.label} · ${gateLabel(gate.status)}${gate.summary ? ` · ${gate.summary}` : ""}`}
										/>
									))}
								</div>

								<div className={styles.gateGrid}>
									{data.workflow!.gates.map((gate, idx) => (
										<div
											key={gate.id}
											className={gateTileClass(gate.status)}
											title={[gate.label, gateLabel(gate.status), gate.owner, gate.summary].filter(Boolean).join(" · ")}
										>
											<div className={styles.gateTileTop}>
												<span className={styles.gateIndex}>{String(idx + 1).padStart(2, "0")}</span>
												<span className={styles.gateIconCircle}>{gateIconGlyph(gate.status)}</span>
											</div>
											<span className={styles.gateTileLabel}>{gate.label}</span>
											<span className={styles.gateBadge}>{gateLabel(gate.status)}</span>
										</div>
									))}
								</div>

								{highlightedGate && (
									<div className={styles.activeNoteBar}>
										<strong>{highlightedGate.label}</strong>
										<span>{highlightedGate.summary}</span>
									</div>
								)}
							</>
						)}

						{hasArtifacts && (
							<div className={styles.artifactStrip}>
								<div className={styles.artifactRow}>
									<span className={styles.artifactLabelLead}>{t("artifactsTitle")}</span>
									{data.workflow!.artifacts.map((art) => {
										const safeUrl = sanitizeWorkflowUrl(art.url);
										if (safeUrl) {
											return (
												<a
													key={art.id}
													className={styles.artifactChip}
													href={safeUrl}
													target="_blank"
													rel="noreferrer"
													title={safeUrl}
												>
													<LinkIcon />
													<span>{art.label}</span>
												</a>
											);
										}
										if (!art.path) return null;
										const copied = copiedArtifact === art.id;
										return (
											<button
												key={art.id}
												type="button"
												className={styles.artifactChip}
												title={art.path}
												onClick={() => copyPath(art.id, art.path!)}
											>
												{copied ? <CheckIcon /> : <DescriptionIcon />}
												<span>{art.label}</span>
												<span className={styles.artifactHint}>{shortPathTail(art.path)}</span>
												{shortArtifactSha(art.path) && (
													<span className={styles.artifactSha}>{shortArtifactSha(art.path)}</span>
												)}
											</button>
										);
									})}
								</div>
							</div>
						)}

						{data.summary && (
							<div className={styles.conclusionBar}>
								<span className={styles.conclusionIcon}>✓</span>
								<span>{data.summary}</span>
							</div>
						)}
					</section>
				)}

				{/* Main White Content Card (Tabs + Board / Members / Plan) */}
				<section className={`${styles.card} ${styles.cardflush}`}>
					<div className={styles.tabBar}>
						<div className={styles.segTabs} role="tablist">
							<button
								type="button"
								role="tab"
								aria-selected={tab === "plan"}
								className={`${styles.tab} ${tab === "plan" ? styles.tabActive : ""}`}
								onClick={() => setTab("plan")}
							>
								<span>{t("tabPlan")}</span>
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={tab === "board"}
								className={`${styles.tab} ${tab === "board" ? styles.tabActive : ""}`}
								onClick={() => setTab("board")}
							>
								<span>{t("tabBoard")}</span>
								<span className={styles.tabCount}>{data.messages.length}</span>
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={tab === "members"}
								className={`${styles.tab} ${tab === "members" ? styles.tabActive : ""}`}
								onClick={() => setTab("members")}
							>
								<span>{t("tabMembers")}</span>
								<span className={styles.tabCount}>{data.members.length}</span>
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={tab === "graph"}
								className={`${styles.tab} ${tab === "graph" ? styles.tabActive : ""}`}
								onClick={() => setTab("graph")}
							>
								<span>{t("tabGraph")}</span>
							</button>
						</div>

						{tab === "board" && (
							<button
								type="button"
								className={`${styles.filterToggle} ${alertsOnly ? styles.filterToggleActive : ""}`}
								onClick={() => setAlertsOnly((prev) => !prev)}
							>
								{t("alertsOnly")}
							</button>
						)}
					</div>

					{showFilterBar && (
						<div className={styles.pillBar}>
							{data.channels.length > 1 && (
								<>
									<button
										type="button"
										className={`${styles.pill} ${channelFilter === "*" ? styles.pillActive : ""}`}
										onClick={() => setChannelFilter("*")}
									>
										{t("filterAllChannels")}
									</button>
									{data.channels.map((ch) => (
										<button
											key={ch.name}
											type="button"
											className={`${styles.pill} ${channelFilter === ch.name ? styles.pillActive : ""}`}
											onClick={() => setChannelFilter(ch.name)}
										>
											{`#${ch.name}`}
										</button>
									))}
									{data.members.length > 0 && <span className={styles.pillDivider} />}
								</>
							)}
							{data.members.length > 0 && (
								<>
									<button
										type="button"
										className={`${styles.pill} ${memberFilter === "" ? styles.pillActive : ""}`}
										onClick={() => setMemberFilter("")}
									>
										{t("filterAllMembers")}
									</button>
									{["coordinator", ...data.members.map((m) => m.name)].map((name) => (
										<button
											key={name}
											type="button"
											className={`${styles.pill} ${memberFilter === name ? styles.pillActive : ""}`}
											onClick={() => setMemberFilter(memberFilter === name ? "" : name)}
										>
											{name}
										</button>
									))}
								</>
							)}
						</div>
					)}

					{tab === "board" &&
						(filteredMessages.length === 0 ? (
							<div className={styles.empty}>{t("noMessages")}</div>
						) : (
							filteredMessages.map((msg) => {
								const isDone = /^\s*(?:@[^\s]+\s+)*\[done\]/i.test(msg.text);
								const isWarn = !isDone && isAlertOrDoneMessage(msg.text);
								return (
									<article
										key={msg.seq}
										className={`${styles.feedRow} ${isDone ? styles.feedRowDone : isWarn ? styles.feedRowWarn : ""}`}
									>
										<BeeAvatar
											kind={
												msg.author === "coordinator"
													? "coordinator"
													: msg.author === "user"
														? "user"
														: "worker"
											}
											seed={msg.author}
											state={memberStateMap.get(msg.author)}
											paletteIndex={paletteMap.get(msg.author)}
											size={34}
											showStatusDot={false}
											className={styles.avatarLift}
										/>
										<div className={styles.feedRowMain}>
											<div className={styles.feedMeta}>
												<div className={styles.feedAuthorLine}>
													<span
														className={`${styles.authorBadge} ${msg.author === "user" ? styles.authorAmber : ""}`}
														style={authorBadgeStyle(msg.author, paletteMap.get(msg.author))}
													>
														{msg.author}
													</span>
													<span className={styles.seqPill}>{`#${msg.seq}`}</span>
													{msg.channel !== "main" && <span className={styles.seqPill}>{`#${msg.channel}`}</span>}
												</div>
												<time className={styles.feedTime}>{formatClock(msg.timestamp)}</time>
											</div>
											<div className={styles.feedText}>{renderMessageText(msg.text)}</div>
										</div>
									</article>
								);
							})
						))}

					{tab === "graph" && (
						<SwarmGraphView
							members={data.members}
							messages={data.messages}
							active={data.active}
							onOpenConversation={openConversation}
						/>
					)}

					{tab === "members" &&
						(data.members.length === 0 ? (
							<div className={styles.empty}>{t("noMembers")}</div>
						) : (
							data.members.map((m) => (
								<div key={m.name} className={styles.memberRow}>
									<BeeAvatar
										kind="worker"
										seed={m.name}
										state={m.state}
										paletteIndex={paletteMap.get(m.name)}
										size={36}
										showStatusDot={true}
										className={styles.memberAvatar}
									/>
									<div className={styles.memberInfo}>
										<div className={styles.memberHead}>
											<span className={styles.memberName}>{m.name}</span>
											<span className={styles.wsPill}>{m.state}</span>
											<span className={styles.wsPill}>{m.workspaceMode}</span>
											{m.workspaceBranch && <span className={styles.wsPill}>{m.workspaceBranch}</span>}
											{m.model && <span className={styles.wsPill}>{m.model}</span>}
										</div>
										<div className={styles.memberPath} title={m.workspacePath}>
											{m.workspacePath}
										</div>
										{m.dirtyWarning && (
											<div className={styles.memberWarn}>
												<WarningIcon />
												<span>{`${t("dirtyWarning")}: ${m.dirtyWarning}`}</span>
											</div>
										)}
									</div>
									{m.conversation && openConversation ? (
										<button
											type="button"
											className={styles.chatBtn}
											onClick={() => openConversation(m.conversation as ConversationKey)}
										>
											<span>{t("openChat")}</span>
											<SubdirectoryArrowRightIcon />
										</button>
									) : (
										<span className={styles.wsPill}>{t("noConversation")}</span>
									)}
								</div>
							))
						))}

					{tab === "plan" &&
						(!data.plan ? (
							<div className={styles.empty}>{t("noPlan")}</div>
						) : (
							<>
								<div className={styles.planBlock}>
									<div className={styles.planGoalRow}>
										<div>
											<h3 className={styles.planGoalTitle}>{data.plan.goal.title}</h3>
											<div className={styles.planGoalLine}>{data.plan.goal.line}</div>
										</div>
										{data.members.length > 0 && (
											<span className={styles.wsPill}>
												{t(
													"threadProgress",
													data.members.filter((m) => isMemberDone(m.state)).length,
													data.members.filter((m) => isMemberActive(m.state)).length,
													data.members.length,
												)}
											</span>
										)}
									</div>
								</div>
								{data.plan.threads.length > 0 && (
									<div className={styles.planBlock}>
										<div className={styles.sectionEyebrow}>{t("threads")}</div>
										{data.plan.threads.map((th, i) => {
											const threadMembers = th.tasks
												.map((name) => ({ name, member: memberByName.get(name) }))
												.filter((item) => item.name.length > 0);
											const doneCount = threadMembers.filter((it) => isMemberDone(it.member?.state)).length;
											const activeCount = threadMembers.filter((it) => isMemberActive(it.member?.state)).length;
											const total = threadMembers.length || 1;
											const donePct = Math.round((doneCount / total) * 100);
											const activePct = Math.round((activeCount / total) * 100);
											return (
												<div key={th.id} className={styles.threadRow}>
													<div className={styles.threadHead}>
														<div className={styles.cardTitleGroup}>
															<span className={styles.darkPill}>{String(i + 1).padStart(2, "0")}</span>
															<span className={styles.memberName}>{th.title}</span>
														</div>
														{threadMembers.length > 0 ? (
															<span className={styles.wsPill}>
																{t("threadProgress", doneCount, activeCount, threadMembers.length)}
															</span>
														) : (
															<span className={styles.memberPath}>{th.id}</span>
														)}
													</div>
													<div className={styles.taskDesc}>{th.goal}</div>
													{threadMembers.length > 0 && (
														<div className={styles.threadProgressTrack} aria-hidden="true">
															<span
																className={styles.threadProgressDone}
																style={{ inlineSize: `${donePct}%` }}
															/>
															<span
																className={styles.threadProgressActive}
																style={{ inlineSize: `${activePct}%` }}
															/>
														</div>
													)}
													<div className={styles.threadChipRow}>
														{threadMembers.map(({ name, member }) => {
															const canOpen = Boolean(member?.conversation && openConversation);
															const stateTone = isMemberDone(member?.state)
																? styles.stateDotDone
																: isMemberActive(member?.state)
																	? styles.stateDotActive
																	: styles.stateDotIdle;
															return (
																<button
																	key={name}
																	type="button"
																	disabled={!canOpen}
																	className={styles.threadMemberChip}
																	title={member ? `${name} · ${memberStateLabel(member.state)}` : name}
																	onClick={() => {
																		if (member?.conversation && openConversation) {
																			openConversation(member.conversation as ConversationKey);
																		}
																	}}
																>
																	<span className={`${styles.stateDot} ${stateTone}`} />
																	<span>{name}</span>
																</button>
															);
														})}
													</div>
												</div>
											);
										})}
									</div>
								)}
								{data.plan.tasks.length > 0 && (
									<div className={styles.planBlock}>
										<div className={styles.sectionEyebrow}>{t("tasks")}</div>
										<div className={styles.liveTaskList}>
											{data.plan.tasks.map((tk) => {
												const member = memberByName.get(tk.worker);
												const isDuplicate = tk.task.trim() === tk.worker.trim();
												const desc = isDuplicate
													? member?.workspaceBranch ?? member?.workspacePath ?? tk.task
													: tk.task;
												const badgeTone = isMemberActive(member?.state)
													? styles.stateBadgeActive
													: isMemberDone(member?.state)
														? styles.stateBadgeDone
														: "";
												return (
													<div key={tk.worker} className={styles.liveTaskRow}>
														<BeeAvatar
															kind="worker"
															seed={tk.worker}
															state={member?.state}
															paletteIndex={paletteMap.get(tk.worker)}
															size={28}
															showStatusDot={true}
															className={styles.memberAvatar}
														/>
														<div className={styles.liveTaskBody}>
															<div className={styles.liveTaskHead}>
																<span className={styles.taskWorker}>{tk.worker}</span>
																<span className={`${styles.wsPill} ${badgeTone}`}>
																	{memberStateLabel(member?.state)}
																</span>
																{member?.workspaceBranch && !isDuplicate && (
																	<span className={styles.branchPill} title={member.workspaceBranch}>
																		{shortPathTail(member.workspaceBranch)}
																	</span>
																)}
															</div>
															<div className={styles.taskDesc}>{desc}</div>
														</div>
														{member?.conversation && openConversation ? (
															<button
																type="button"
																className={styles.chatBtn}
																onClick={() => openConversation(member.conversation as ConversationKey)}
															>
																<span>{t("openChat")}</span>
																<SubdirectoryArrowRightIcon />
															</button>
														) : (
															<span className={styles.wsPill}>{t("noConversation")}</span>
														)}
													</div>
												);
											})}
										</div>
									</div>
								)}
							</>
						))}
				</section>
			</div>

			{action.error && (
				<div className={styles.errorDock}>
					<ErrorLine text={action.error} />
				</div>
			)}

			{tab === "board" && write && (
				<footer className={styles.composerDock}>
					<div className={styles.composerBox}>
						<input
							className={styles.composerInput}
							type="text"
							aria-label={t(data.active ? "composerPlaceholder" : "composerEndedPlaceholder")}
							placeholder={t(data.active ? "composerPlaceholder" : "composerEndedPlaceholder")}
							value={draft}
							disabled={action.pending}
							onChange={(e) => setDraft(e.currentTarget.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && !e.shiftKey) {
									e.preventDefault();
									void sendPost();
								}
							}}
						/>
						<button
							type="button"
							className={styles.sendBtn}
							aria-label={t("send")}
							disabled={!draft.trim() || action.pending}
							onClick={sendPost}
						>
							<ArrowUpwardIcon />
						</button>
					</div>
				</footer>
			)}
		</div>
	);
}
