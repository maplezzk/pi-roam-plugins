// Crisp inline SVG pixel-bee avatar component backed by `bee-palette.ts`.
// Zero Pillow/network dependencies; works standalone in HTML rows and nested inside SVG graph nodes.

import { useMemo } from "react";
import { getBeePalette, hashBeeSeed, MINI_BEE_GRID, SWARM_BEE_GRID } from "./bee-palette.ts";

export { assignWorkerPaletteIndices, AVATAR_PALETTE_COUNT, SWARM_BEE_GRID, SWARM_BEE_PALETTES } from "./bee-palette.ts";

const WING_TINTS = ["#FFFFFF", "#F8FAFC", "#F0F9FF", "#FFFBEB"] as const;

const STATUS_DOT_COLORS: Readonly<Record<string, string>> = {
	working: "#2563EB",
	idle: "#16A34A",
	waiting: "#16A34A",
	done: "#10B981",
	planned: "#F59E0B",
	stopped: "#EA580C",
	killed: "#94A3B8",
};

interface PixelRect {
	readonly x: number;
	readonly y: number;
	readonly fill: string;
}

function gridRects(
	grid: readonly string[],
	colorMap: Readonly<Record<string, string>>,
	ox: number,
	oy: number,
	scale: number,
): PixelRect[] {
	const out: PixelRect[] = [];
	for (let r = 0; r < grid.length; r += 1) {
		const row = grid[r]!;
		for (let c = 0; c < row.length; c += 1) {
			const fill = colorMap[row[c]!];
			if (!fill) continue;
			out.push({ x: ox + c * scale, y: oy + r * scale, fill });
		}
	}
	return out;
}

export interface BeeAvatarProps {
	readonly kind: "coordinator" | "worker" | "all" | "user";
	readonly seed: string;
	readonly state?: string;
	readonly paletteIndex?: number;
	readonly size?: number;
	readonly showStatusDot?: boolean;
	readonly x?: number;
	readonly y?: number;
	readonly className?: string;
}

/** Crisp SVG pixel-bee avatar (128×128 logical box, exact parity with Bridge PNG avatars). */
export function BeeAvatar({
	kind,
	seed,
	state,
	paletteIndex,
	size = 28,
	showStatusDot = true,
	x,
	y,
	className,
}: BeeAvatarProps) {
	const rendered = useMemo(() => {
		if (kind === "coordinator") {
			const cmap: Record<string, string> = {
				W: "#E2E8F0",
				H: "#FFFFFF",
				B: "#F59E0B",
				S: "#451A03",
				E: "#09090B",
				O: "#78350F",
				A: "#FCD34D",
			};
			return {
				bg: "#18181B",
				border: "#D97706",
				borderWidth: 3.5,
				glows: [
					{ cx: 64, cy: 66, r: 48, fill: "#2B2112" },
					{ cx: 64, cy: 66, r: 36, fill: "#3D2D15" },
				],
				rects: gridRects(SWARM_BEE_GRID, cmap, 15, 22, 7),
				scale: 7,
			};
		}
		if (kind === "all") {
			const left = { W: "#E2E8F0", B: "#FB7185", S: "#881337", E: "#0F172A", O: "#4C0519", A: "#BE123C" };
			const right = { W: "#E2E8F0", B: "#38BDF8", S: "#0C4A6E", E: "#0F172A", O: "#082F49", A: "#0284C7" };
			return {
				bg: "#FFFFFF",
				border: "#1E293B",
				borderWidth: 5,
				glows: [],
				rects: [...gridRects(MINI_BEE_GRID, left, 14, 34, 5), ...gridRects(MINI_BEE_GRID, right, 56, 56, 5)],
				scale: 5,
			};
		}
		if (kind === "user") {
			return { bg: "#EEF2FF", border: "#A5B4FC", borderWidth: 3, glows: [], rects: [], scale: 7 };
		}
		const h = hashBeeSeed(seed);
		const [bg, border, body, dark] = getBeePalette(seed, paletteIndex);
		const flip = Boolean((h >> 8) & 1);
		const wingTint = WING_TINTS[(h >> 10) % WING_TINTS.length]!;
		const cmap: Record<string, string> = { W: wingTint, H: "#FFFFFF", B: body, S: dark, E: "#0F172A", O: dark, A: dark };
		const sprite = flip ? SWARM_BEE_GRID.map((row) => [...row].reverse().join("")) : SWARM_BEE_GRID;
		return {
			bg,
			border: state === "killed" ? "#CBD5E1" : border,
			borderWidth: 3.5,
			glows: [{ cx: 64, cy: 110, r: 52, fill: "#FFFFFF", opacity: 0.42 }],
			rects: gridRects(sprite, cmap, 15, 26, 7),
			scale: 7,
		};
	}, [kind, seed, state, paletteIndex]);

	const dotColor = showStatusDot && kind === "worker" && state ? STATUS_DOT_COLORS[state] : undefined;
	const clipId = `bee-clip-${kind}-${hashBeeSeed(seed)}`;

	return (
		<svg
			x={x}
			y={y}
			width={size}
			height={size}
			viewBox="0 0 128 128"
			className={className}
			aria-hidden="true"
			style={{ display: "block", flexShrink: 0, overflow: "visible" }}
		>
			<defs>
				<clipPath id={clipId}>
					<rect x="2" y="2" width="124" height="124" rx="28" ry="28" />
				</clipPath>
			</defs>
			<g clipPath={`url(#${clipId})`}>
				<rect x="0" y="0" width="128" height="128" fill={rendered.bg} />
				{rendered.glows.map((g, i) => (
					<circle key={i} cx={g.cx} cy={g.cy} r={g.r} fill={g.fill} opacity={"opacity" in g ? g.opacity : 1} />
				))}
				{kind === "user" ? (
					<g fill="#4F46E5">
						<circle cx="64" cy="48" r="19" />
						<path d="M28 106c0-20 16-33 36-33s36 13 36 33" />
					</g>
				) : (
					<g shapeRendering="crispEdges">
						{rendered.rects.map((px, idx) => (
							<rect key={idx} x={px.x} y={px.y} width={rendered.scale} height={rendered.scale} fill={px.fill} />
						))}
					</g>
				)}
				{state === "killed" && kind === "worker" && (
					<rect x="0" y="0" width="128" height="128" fill="#FFFFFF" opacity="0.24" />
				)}
			</g>
			<rect
				x="2"
				y="2"
				width="124"
				height="124"
				rx="28"
				ry="28"
				fill="none"
				stroke={rendered.border}
				strokeWidth={rendered.borderWidth}
			/>
			{dotColor && (
				<g>
					<circle cx="106" cy="22" r="15" fill="#FFFFFF" />
					<circle cx="106" cy="22" r="10.5" fill={dotColor} />
				</g>
			)}
		</svg>
	);
}
