// Pure communication graph builder & arc layout ported from feishu-codex-bridge/src/card/swarm-graph.ts.
// Supports frame-by-frame replay slicing and active-edge highlighting.

import { assignWorkerPaletteIndices } from "./bee-palette.ts";
import type { SwarmMember, SwarmMessage } from "./contract.ts";

export interface SwarmGraphNode {
	readonly name: string;
	readonly state: string;
	readonly isCoordinator: boolean;
	readonly hasActivity: boolean;
	readonly paletteIndex?: number;
	readonly conversation?: string;
}

export interface SwarmGraphEdge {
	readonly from: string;
	readonly to: string;
	readonly count: number;
	readonly allBroadcast: boolean;
	readonly isActiveFrame: boolean;
}

export interface SwarmGraphSpec {
	readonly nodes: SwarmGraphNode[];
	readonly edges: SwarmGraphEdge[];
	readonly latestMessage?: SwarmMessage;
	readonly activeTargets: string[];
}

export interface PositionedGraphNode extends SwarmGraphNode {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
	readonly av: number;
	readonly shortLabel: string;
}

export interface EdgeGeometry {
	readonly edge: SwarmGraphEdge;
	readonly pathD: string;
	readonly midX: number;
	readonly midY: number;
	readonly strokeWidth: number;
	readonly arrowPoints: string;
}

export const GRAPH_VIEW_W = 800;
export const GRAPH_VIEW_H = 440;

/** Build a graph snapshot from members + messages up to a replay frame (defaults to all messages). */
export function buildSwarmGraphSpec(
	members: readonly SwarmMember[],
	messages: readonly SwarmMessage[],
	swarmActive: boolean,
): SwarmGraphSpec {
	const nodeMap = new Map<string, { -readonly [K in keyof SwarmGraphNode]: SwarmGraphNode[K] }>();
	nodeMap.set("coordinator", {
		name: "coordinator",
		state: swarmActive ? "working" : "done",
		isCoordinator: true,
		hasActivity: false,
	});

	const paletteMap = assignWorkerPaletteIndices(members);
	for (const m of members.slice(0, 14)) {
		nodeMap.set(m.name, {
			name: m.name,
			state: m.state,
			isCoordinator: false,
			hasActivity: false,
			paletteIndex: paletteMap.get(m.name),
			...(m.conversation ? { conversation: m.conversation } : {}),
		});
	}

	const edgeMap = new Map<string, { from: string; to: string; count: number; allBroadcast: boolean; isActiveFrame: boolean }>();
	const latestMessage = messages.length > 0 ? messages[messages.length - 1] : undefined;
	const activeKeys = new Set<string>();
	const activeTargets: string[] = [];

	for (let i = 0; i < messages.length; i += 1) {
		const msg = messages[i]!;
		const isLatest = i === messages.length - 1;
		const from = msg.author;
		if (!from || from === "user") continue;

		if (!nodeMap.has(from)) {
			nodeMap.set(from, { name: from, state: "killed", isCoordinator: false, hasActivity: true });
		} else {
			nodeMap.get(from)!.hasActivity = true;
		}

		const targets: Array<{ to: string; allBroadcast: boolean }> = [];
		if (msg.mentions?.all) {
			for (const n of nodeMap.values()) {
				if (n.name !== from && !n.isCoordinator) targets.push({ to: n.name, allBroadcast: true });
			}
		} else {
			for (const rawTarget of msg.mentions?.members ?? []) {
				if (!rawTarget || rawTarget === from) continue;
				if (!nodeMap.has(rawTarget)) {
					nodeMap.set(rawTarget, { name: rawTarget, state: "killed", isCoordinator: false, hasActivity: true });
				}
				nodeMap.get(rawTarget)!.hasActivity = true;
				targets.push({ to: rawTarget, allBroadcast: false });
			}
		}

		for (const { to, allBroadcast } of targets) {
			const key = `${from}\0${to}\0${allBroadcast ? "1" : "0"}`;
			if (isLatest) {
				activeKeys.add(key);
				if (!activeTargets.includes(to)) activeTargets.push(to);
			}
			const existing = edgeMap.get(key);
			if (existing) existing.count += 1;
			else edgeMap.set(key, { from, to, count: 1, allBroadcast, isActiveFrame: false });
		}
	}

	for (const key of activeKeys) {
		const e = edgeMap.get(key);
		if (e) e.isActiveFrame = true;
	}

	const nodes = [...nodeMap.values()].slice(0, 15);
	const valid = new Set(nodes.map((n) => n.name));
	const edges = [...edgeMap.values()].filter((e) => valid.has(e.from) && valid.has(e.to));
	return { nodes, edges, latestMessage, activeTargets };
}

function boxEdgePoint(box: PositionedGraphNode, tx: number, ty: number): [number, number] {
	const dx = tx - box.x;
	const dy = ty - box.y;
	if (dx === 0 && dy === 0) return [box.x, box.y];
	const hw = box.w / 2 + 6;
	const hh = box.h / 2 + 6;
	const sx = dx !== 0 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
	const sy = dy !== 0 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
	const t = Math.min(sx, sy);
	return [box.x + dx * t, box.y + dy * t];
}

/** Compute balanced arc positions (coordinator top-center, workers along lower arc) and quadratic Bezier edges. */
export function layoutSwarmGraph(spec: SwarmGraphSpec): {
	readonly nodes: PositionedGraphNode[];
	readonly edges: EdgeGeometry[];
} {
	const cx = GRAPH_VIEW_W / 2;
	const cy = 220;
	const rx = 285;
	const ry = 142;

	const workers = spec.nodes.filter((n) => !n.isCoordinator);
	const positioned: PositionedGraphNode[] = [];
	const nodeByName = new Map<string, PositionedGraphNode>();

	for (const n of spec.nodes) {
		let x = cx;
		let y = 66;
		if (!n.isCoordinator) {
			const i = workers.indexOf(n);
			const m = workers.length;
			if (m === 1) {
				x = cx;
				y = 286;
			} else if (m === 2) {
				x = i === 0 ? cx - 185 : cx + 185;
				y = 278;
			} else if (m === 3) {
				const xs = [cx - 230, cx, cx + 230];
				const ys = [235, 340, 235];
				x = xs[i]!;
				y = ys[i]!;
			} else {
				const startDeg = 200;
				const endDeg = -20;
				const span = startDeg - endDeg;
				const t = i / (m - 1);
				const angle = ((startDeg - span * t) * Math.PI) / 180;
				x = cx + rx * Math.cos(angle);
				y = cy + ry * Math.sin(angle) + (t > 0.2 && t < 0.8 ? 20 : 0);
			}
		}

		const shortLabel = n.name.length <= 14 ? n.name : `${n.name.slice(0, 13)}…`;
		const av = n.isCoordinator ? 36 : 32;
		const h = n.isCoordinator ? 54 : 48;
		const estTextW = shortLabel.length * 9.5;
		const w = Math.max(n.isCoordinator ? 168 : 146, av + estTextW + 38);
		const placed: PositionedGraphNode = { ...n, x, y, w, h, av, shortLabel };
		positioned.push(placed);
		nodeByName.set(n.name, placed);
	}

	const pairSet = new Set(spec.edges.map((e) => `${e.from}\0${e.to}`));
	const maxCnt = Math.max(1, ...spec.edges.map((e) => e.count));

	const edgeGeoms: EdgeGeometry[] = [];
	const sorted = [...spec.edges].sort((a, b) => Number(a.isActiveFrame) - Number(b.isActiveFrame) || a.count - b.count);

	for (const e of sorted) {
		const fromNode = nodeByName.get(e.from);
		const toNode = nodeByName.get(e.to);
		if (!fromNode || !toNode) continue;

		const [sx, sy] = boxEdgePoint(fromNode, toNode.x, toNode.y);
		const [ex, ey] = boxEdgePoint(toNode, fromNode.x, fromNode.y);
		const dx = ex - sx;
		const dy = ey - sy;
		const dist = Math.hypot(dx, dy) || 1;
		const nx = -dy / dist;
		const ny = dx / dist;
		const hasReverse = pairSet.has(`${e.to}\0${e.from}`);
		const curve = hasReverse ? 42 : 14;
		const mx = (sx + ex) / 2 + nx * curve;
		const my = (sy + ey) / 2 + ny * curve;

		const midX = 0.25 * sx + 0.5 * mx + 0.25 * ex;
		const midY = 0.25 * sy + 0.5 * my + 0.25 * ey;

		// Tangent near the endpoint t=0.92 for arrow orientation.
		const t = 0.92;
		const px = (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * mx + t * t * ex;
		const py = (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * my + t * t * ey;
		const adx = ex - px;
		const ady = ey - py;
		const alen = Math.hypot(adx, ady) || 1;
		const ux = adx / alen;
		const uy = ady / alen;
		const vx = -uy;
		const vy = ux;
		const strokeWidth = e.count === 1 ? 2 : Math.min(5, 2 + Math.round((e.count / maxCnt) * 3));
		const headLen = 9 + strokeWidth * 1.1;
		const headW = 5 + strokeWidth * 0.6;
		const arrowPoints = [
			`${ex.toFixed(1)},${ey.toFixed(1)}`,
			`${(ex - ux * headLen + vx * headW).toFixed(1)},${(ey - uy * headLen + vy * headW).toFixed(1)}`,
			`${(ex - ux * headLen - vx * headW).toFixed(1)},${(ey - uy * headLen - vy * headW).toFixed(1)}`,
		].join(" ");

		edgeGeoms.push({
			edge: e,
			pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
			midX,
			midY,
			strokeWidth,
			arrowPoints,
		});
	}

	return { nodes: positioned, edges: edgeGeoms };
}
