// Pure pixel-bee sprite grid, 8 macaron palettes, and deterministic assignment
// ported 1:1 from feishu-codex-bridge/src/card/swarm-avatars.ts.

export const AVATAR_PALETTE_COUNT = 8;

/** Shared 8-palette macaron tones: [bg, border, body, dark]. */
export const SWARM_BEE_PALETTES: ReadonlyArray<readonly [string, string, string, string]> = [
	["#DBEAFE", "#93C5FD", "#3B82F6", "#1D4ED8"], // sky
	["#DCFCE7", "#86EFAC", "#10B981", "#047857"], // mint
	["#FCE7F3", "#F9A8D4", "#EC4899", "#BE185D"], // pink
	["#FFEDD5", "#FDBA74", "#F97316", "#C2410C"], // peach
	["#EDE9FE", "#C4B5FD", "#8B5CF6", "#6D28D9"], // lavender
	["#CFFAFE", "#67E8F9", "#06B6D4", "#0E7490"], // cyan
	["#FEE2E2", "#FCA5A5", "#EF4444", "#B91C1C"], // rose
	["#FEF9C3", "#FDE047", "#EAB308", "#A16207"], // butter
];

/** Crisp 14x12 chubby horizontal pixel-bee sprite. */
export const SWARM_BEE_GRID: readonly string[] = [
	"..............",
	"........A.A...",
	"...OOO..OOO...",
	"..OWWWOOWHWO..",
	"..OWWWOOWWWO..",
	"...OOOBBOOO...",
	"..OOBSBBSBBOO.",
	".OBBSBBSBSBEWO",
	".OBBSBBSBSBEEO",
	"..OOBSBBSBBOO.",
	"...OOOBBBOOO..",
	"....OO...OO...",
];

export const MINI_BEE_GRID: readonly string[] = [
	"........A.A.",
	"..OWO.OWO...",
	".OBBSBBBE...",
	"OBBSSBBEE...",
	".OBBSBBBE...",
	"..OOOOOO....",
];

/** Deterministic sorted palette assignment matching Bridge `assignWorkerPaletteIndices`. */
export function assignWorkerPaletteIndices(members: readonly { name: string }[]): Map<string, number> {
	const uniqueSorted = [...new Set(members.map((m) => m.name))].sort((a, b) => a.localeCompare(b));
	return new Map(uniqueSorted.map((name, i) => [name, i % AVATAR_PALETTE_COUNT]));
}

export function hashBeeSeed(seed: string): number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i += 1) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

export function getBeePalette(seed: string, paletteIndex?: number): readonly [string, string, string, string] {
	const h = hashBeeSeed(seed);
	const idx =
		typeof paletteIndex === "number"
			? ((paletteIndex % AVATAR_PALETTE_COUNT) + AVATAR_PALETTE_COUNT) % AVATAR_PALETTE_COUNT
			: h % AVATAR_PALETTE_COUNT;
	return SWARM_BEE_PALETTES[idx]!;
}
