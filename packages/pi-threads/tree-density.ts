// Shared information density levels for side-pane Tree Canvas, Multi-column Desk, and Infinite Canvas.
export type TreeDensity = "low" | "medium" | "high" | "full";

export const TREE_DENSITIES: readonly TreeDensity[] = ["low", "medium", "high", "full"];
export const DEFAULT_DENSITY: TreeDensity = "medium";
export const DENSITY_STORAGE_KEY = "ultimate.threads.tree.density.v1";
export const LAYER_DENSITY_STORAGE_KEY = "ultimate.threads.tree.layerDensity.v1";

export type LayerDensity = {
	readonly anchor: TreeDensity;
	readonly branch: TreeDensity;
};

export function loadLayerDensity(): LayerDensity {
	const fallback = loadTreeDensity();
	try {
		const raw = localStorage.getItem(LAYER_DENSITY_STORAGE_KEY);
		if (!raw) return { anchor: fallback, branch: fallback };
		const parsed = JSON.parse(raw) as Partial<Record<keyof LayerDensity, unknown>>;
		const valid = (v: unknown): TreeDensity =>
			v === "low" || v === "medium" || v === "high" || v === "full" ? v : fallback;
		return { anchor: valid(parsed.anchor), branch: valid(parsed.branch) };
	} catch {
		return { anchor: fallback, branch: fallback };
	}
}

export function saveLayerDensity(value: LayerDensity): void {
	try {
		localStorage.setItem(LAYER_DENSITY_STORAGE_KEY, JSON.stringify(value));
	} catch {
		// ignore quota errors
	}
}

export type DensitySpec = {
	readonly anchorW: number;
	readonly anchorH: number;
	readonly branchW: number;
	readonly branchH: number;
	readonly colGap: number;
	readonly branchGapY: number;
	readonly groupGapY: number;
	readonly anchorQClamp: number;
	readonly anchorAClamp: number;
	readonly titleClamp: number;
	readonly showPreview: boolean;
	readonly previewClamp: number;
	readonly previewMaxLen: number;
	readonly showMetaBy: boolean;
};

export const TREE_PANE_SPECS: Readonly<Record<TreeDensity, DensitySpec>> = {
	low: {
		anchorW: 224,
		anchorH: 64,
		branchW: 252,
		branchH: 58,
		colGap: 88,
		branchGapY: 8,
		groupGapY: 20,
		anchorQClamp: 1,
		anchorAClamp: 0,
		titleClamp: 1,
		showPreview: false,
		previewClamp: 0,
		previewMaxLen: 0,
		showMetaBy: false,
	},
	medium: {
		anchorW: 268,
		anchorH: 112,
		branchW: 288,
		branchH: 84,
		colGap: 104,
		branchGapY: 12,
		groupGapY: 28,
		anchorQClamp: 1,
		anchorAClamp: 2,
		titleClamp: 2,
		showPreview: false,
		previewClamp: 0,
		previewMaxLen: 0,
		showMetaBy: true,
	},
	high: {
		anchorW: 344,
		anchorH: 204,
		branchW: 348,
		branchH: 184,
		colGap: 108,
		branchGapY: 16,
		groupGapY: 32,
		anchorQClamp: 3,
		anchorAClamp: 5,
		titleClamp: 2,
		showPreview: true,
		previewClamp: 4,
		previewMaxLen: 260,
		showMetaBy: true,
	},
	full: {
		anchorW: 364,
		anchorH: 240,
		branchW: 368,
		branchH: 216,
		colGap: 108,
		branchGapY: 18,
		groupGapY: 36,
		anchorQClamp: 0,
		anchorAClamp: 99,
		titleClamp: 4,
		showPreview: true,
		previewClamp: 0,
		previewMaxLen: 12_000,
		showMetaBy: true,
	},
};

export const DESK_SPECS: Readonly<Record<TreeDensity, DensitySpec>> = {
	low: {
		anchorW: 236,
		anchorH: 76,
		branchW: 268,
		branchH: 72,
		colGap: 88,
		branchGapY: 12,
		groupGapY: 24,
		anchorQClamp: 1,
		anchorAClamp: 0,
		titleClamp: 1,
		showPreview: false,
		previewClamp: 0,
		previewMaxLen: 0,
		showMetaBy: false,
	},
	medium: {
		anchorW: 280,
		anchorH: 128,
		branchW: 304,
		branchH: 144,
		colGap: 104,
		branchGapY: 18,
		groupGapY: 36,
		anchorQClamp: 1,
		anchorAClamp: 3,
		titleClamp: 1,
		showPreview: true,
		previewClamp: 3,
		previewMaxLen: 140,
		showMetaBy: false,
	},
	high: {
		anchorW: 364,
		anchorH: 236,
		branchW: 380,
		branchH: 244,
		colGap: 112,
		branchGapY: 20,
		groupGapY: 40,
		anchorQClamp: 3,
		anchorAClamp: 6,
		titleClamp: 2,
		showPreview: true,
		previewClamp: 6,
		previewMaxLen: 360,
		showMetaBy: true,
	},
	full: {
		anchorW: 400,
		anchorH: 220,
		branchW: 400,
		branchH: 200,
		colGap: 116,
		branchGapY: 22,
		groupGapY: 42,
		anchorQClamp: 0,
		anchorAClamp: 99,
		titleClamp: 4,
		showPreview: true,
		previewClamp: 0,
		previewMaxLen: 12_000,
		showMetaBy: true,
	},
};

export function loadTreeDensity(): TreeDensity {
	try {
		const raw = localStorage.getItem(DENSITY_STORAGE_KEY);
		if (raw === "low" || raw === "medium" || raw === "high" || raw === "full") return raw;
		return DEFAULT_DENSITY;
	} catch {
		return DEFAULT_DENSITY;
	}
}

export function saveTreeDensity(value: TreeDensity): void {
	try {
		localStorage.setItem(DENSITY_STORAGE_KEY, value);
	} catch {
		// ignore quota errors
	}
}
