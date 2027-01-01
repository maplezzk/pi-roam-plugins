// Interactive communication topology + step-by-step replay view for My Swarm.
// Mirrors Bridge's `renderGraphBody` + `swarm-graph.ts`, upgraded with live SVG animation, scrubbing, and click-to-chat.

import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { assignWorkerPaletteIndices, BeeAvatar } from "./bee-avatar.tsx";
import type { SwarmMember, SwarmMessage } from "./contract.ts";
import { buildSwarmGraphSpec, GRAPH_VIEW_H, GRAPH_VIEW_W, layoutSwarmGraph } from "./graph.ts";
import { messages as i18n } from "./messages.ts";
import styles from "./swarm.module.css";

function formatClock(ms: number): string {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export interface SwarmGraphViewProps {
	readonly members: readonly SwarmMember[];
	readonly messages: readonly SwarmMessage[];
	readonly active: boolean;
	readonly onOpenConversation?: (conversation: ConversationKey) => void;
}

export function SwarmGraphView({ members, messages, active, onOpenConversation }: SwarmGraphViewProps) {
	const { t } = useMessages(i18n);
	const total = messages.length;
	const [frameIndex, setFrameIndex] = useState<number>(Math.max(0, total - 1));
	const [playing, setPlaying] = useState(false);

	// Follow live messages when already on the latest frame.
	useEffect(() => {
		if (total === 0) {
			setFrameIndex(0);
			setPlaying(false);
			return;
		}
		setFrameIndex((prev) => {
			if (prev >= total - 2) return total - 1;
			return Math.min(prev, total - 1);
		});
	}, [total]);

	useEffect(() => {
		if (!playing || total === 0) return;
		const timer = window.setInterval(() => {
			setFrameIndex((prev) => {
				if (prev >= total - 1) {
					setPlaying(false);
					return prev;
				}
				return prev + 1;
			});
		}, 1200);
		return () => window.clearInterval(timer);
	}, [playing, total]);

	const safeIdx = total === 0 ? -1 : Math.min(Math.max(0, frameIndex), total - 1);
	const isLatest = total > 0 && safeIdx >= total - 1;
	const sliced = useMemo(() => (safeIdx >= 0 ? messages.slice(0, safeIdx + 1) : []), [messages, safeIdx]);

	const paletteMap = useMemo(() => assignWorkerPaletteIndices(members), [members]);
	const spec = useMemo(() => buildSwarmGraphSpec(members, sliced, active), [members, sliced, active]);
	const layout = useMemo(() => layoutSwarmGraph(spec), [spec]);

	const togglePlay = () => {
		if (total === 0) return;
		if (!playing && isLatest) setFrameIndex(0);
		setPlaying((prev) => !prev);
	};

	const latest = spec.latestMessage;
	const targetLabel = latest
		? latest.mentions.all
			? "@all"
			: latest.mentions.members.length > 0
				? latest.mentions.members.map((n) => `@${n}`).join(" ")
				: ""
		: "";

	return (
		<div className={styles.graphWrap}>
			{total > 0 && (
				<div className={styles.replayBar}>
					<div className={styles.replayBtns}>
						<button
							type="button"
							className={styles.replayBtn}
							title="First"
							disabled={safeIdx <= 0}
							onClick={() => {
								setPlaying(false);
								setFrameIndex(0);
							}}
						>
							«
						</button>
						<button
							type="button"
							className={styles.replayBtn}
							title="Prev"
							disabled={safeIdx <= 0}
							onClick={() => {
								setPlaying(false);
								setFrameIndex((i) => Math.max(0, i - 1));
							}}
						>
							‹
						</button>
						<button
							type="button"
							className={`${styles.replayBtn} ${styles.replayPlayBtn}`}
							onClick={togglePlay}
						>
							{playing ? t("graphPause") : t("graphPlay")}
						</button>
						<button
							type="button"
							className={styles.replayBtn}
							title="Next"
							disabled={isLatest}
							onClick={() => {
								setPlaying(false);
								setFrameIndex((i) => Math.min(total - 1, i + 1));
							}}
						>
							›
						</button>
						<button
							type="button"
							className={styles.replayBtn}
							title="Latest"
							disabled={isLatest}
							onClick={() => {
								setPlaying(false);
								setFrameIndex(total - 1);
							}}
						>
							»
						</button>
					</div>
					<span className={`${styles.replayMeta} ${isLatest ? "" : styles.replayMetaLive}`}>
						{`${safeIdx + 1}/${total} · #${latest?.seq ?? 0}${latest ? ` · ${formatClock(latest.timestamp)}` : ""}${isLatest ? ` · ${t("graphLatest")}` : ""}`}
					</span>
				</div>
			)}

			{total > 1 && (
				<input
					type="range"
					className={styles.replaySlider}
					min={0}
					max={total - 1}
					value={Math.max(0, safeIdx)}
					aria-label="Replay step"
					onChange={(e) => {
						setPlaying(false);
						setFrameIndex(Number(e.currentTarget.value));
					}}
				/>
			)}

			<div className={styles.graphCanvas}>
				<svg
					viewBox={`0 0 ${GRAPH_VIEW_W} ${GRAPH_VIEW_H}`}
					className={styles.graphSvg}
					role="img"
					aria-label={t("tabGraph")}
				>
					{/* Directed curved mention edges */}
					{layout.edges.map((g, i) => {
						const { edge } = g;
						const activeEdge = edge.isActiveFrame;
						const stroke = activeEdge
							? "var(--sw-blue)"
							: edge.allBroadcast
								? "var(--sw-text-3)"
								: edge.count >= 2
									? "var(--sw-text-2)"
									: "var(--sw-border-strong)";
						const dash = edge.allBroadcast ? "6 5" : undefined;
						return (
							<g key={`${edge.from}-${edge.to}-${edge.allBroadcast}-${i}`}>
								<path
									d={g.pathD}
									fill="none"
									stroke={stroke}
									strokeWidth={activeEdge ? Math.max(3, g.strokeWidth + 0.8) : g.strokeWidth}
									strokeDasharray={dash}
									opacity={activeEdge ? 1 : 0.78}
									className={activeEdge && !edge.allBroadcast ? styles.activeEdgePath : undefined}
								/>
								<polygon points={g.arrowPoints} fill={stroke} opacity={activeEdge ? 1 : 0.85} />
								<g transform={`translate(${g.midX}, ${g.midY})`}>
									<circle
										r={11}
										fill={activeEdge ? "var(--sw-blue-bg)" : "var(--sw-card)"}
										stroke={activeEdge ? "var(--sw-blue)" : "var(--sw-border)"}
										strokeWidth={1.2}
									/>
									<text
										textAnchor="middle"
										dominantBaseline="central"
										fontSize="10.5"
										fontWeight="650"
										fill={activeEdge ? "var(--sw-blue-fg)" : "var(--sw-text-2)"}
									>
										{edge.count}
									</text>
								</g>
							</g>
						);
					})}

					{/* Node pills with matching pixel-bee SVG avatars (nested SVG, zero foreignObject for WebKit parity) */}
					{layout.nodes.map((n) => {
						const clickable = Boolean(n.conversation && onOpenConversation);
						const activeSender = latest?.author === n.name;
						const activeReceiver = spec.activeTargets.includes(n.name);
						const fill = activeSender || activeReceiver
							? "var(--sw-blue-bg)"
							: n.isCoordinator
								? "var(--sw-amber-bg)"
								: n.hasActivity
									? "var(--sw-card)"
									: "var(--sw-subtle)";
						const stroke = activeSender
							? "var(--sw-blue)"
							: activeReceiver
								? "var(--sw-blue-bd)"
								: n.isCoordinator
									? "var(--sw-amber)"
									: n.state === "working"
										? "var(--sw-text-2)"
										: "var(--sw-border-strong)";
						const dash = !n.hasActivity && !n.isCoordinator ? "5 4" : undefined;
						const x = n.x - n.w / 2;
						const y = n.y - n.h / 2;
						return (
							<g
								key={n.name}
								transform={`translate(${x}, ${y})`}
								style={{ cursor: clickable ? "pointer" : "default" }}
								onClick={() => {
									if (n.conversation && onOpenConversation) onOpenConversation(n.conversation as ConversationKey);
								}}
							>
								<rect
									width={n.w}
									height={n.h}
									rx={n.h / 2}
									ry={n.h / 2}
									fill={fill}
									stroke={stroke}
									strokeWidth={activeSender || activeReceiver || n.isCoordinator ? 2.2 : 1.5}
									strokeDasharray={dash}
								/>
								<BeeAvatar
									kind={n.isCoordinator ? "coordinator" : "worker"}
									seed={n.name}
									state={n.state}
									paletteIndex={n.paletteIndex}
									size={n.av}
									x={10}
									y={(n.h - n.av) / 2}
									showStatusDot={!n.isCoordinator}
								/>
								<text
									x={10 + n.av + 10}
									y={n.h / 2}
									dominantBaseline="central"
									fontSize="13.5"
									fontWeight="620"
									fill="var(--sw-text)"
								>
									{n.shortLabel}
								</text>
							</g>
						);
					})}
				</svg>
			</div>

			<div className={styles.graphLegend}>{t("graphLegend")}</div>

			{latest ? (
				<div className={styles.replayCard}>
					<BeeAvatar
						kind={
							latest.author === "coordinator"
								? "coordinator"
								: latest.author === "user"
									? "user"
									: "worker"
						}
						seed={latest.author}
						paletteIndex={paletteMap.get(latest.author)}
						size={32}
						showStatusDot={false}
					/>
					<div className={styles.replayCardBody}>
						<div className={styles.feedMeta}>
							<span className={styles.replayCardRoute}>
								<strong>{`@${latest.author}`}</strong>
								{targetLabel && <span className={styles.replayArrow}>{`→ ${targetLabel}`}</span>}
							</span>
							<span className={styles.feedTime}>{`#${latest.seq} · ${formatClock(latest.timestamp)}`}</span>
						</div>
						<div className={styles.feedText}>{latest.text}</div>
					</div>
				</div>
			) : (
				<div className={styles.empty}>{t("graphEmpty")}</div>
			)}
		</div>
	);
}
