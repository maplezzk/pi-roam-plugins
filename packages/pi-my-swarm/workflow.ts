// Pure workflow metadata normalization, monotonic merge, URL sanitization, and preset seeding.
// Ported from feishu-codex-bridge/src/card/swarm-workflow.ts with zero host coupling.

export const SWARM_LIMITS = {
	maxGates: 12,
	maxArtifacts: 10,
	maxMessages: 500,
	maxLabelChars: 48,
	maxSummaryChars: 120,
	maxIdChars: 48,
	maxUrlChars: 500,
	maxPathChars: 240,
	maxMessageChars: 8000,
	maxWakePreviewChars: 220,
} as const;

export const VALID_GATE_STATUSES = [
	"pending",
	"running",
	"passed",
	"blocked",
	"failed",
	"skipped",
	"not_applicable",
] as const;

export type SwarmGateStatus = (typeof VALID_GATE_STATUSES)[number];

export const VALID_ARTIFACT_KINDS = ["doc", "mr", "plan", "evidence", "other"] as const;

export type SwarmArtifactKind = (typeof VALID_ARTIFACT_KINDS)[number];

export interface SwarmWorkflowGate {
	id: string;
	label: string;
	status: SwarmGateStatus;
	summary?: string;
	owner?: string;
	updatedAt: number;
}

export interface SwarmWorkflowArtifact {
	id: string;
	label: string;
	url?: string;
	path?: string;
	kind?: SwarmArtifactKind;
	updatedAt: number;
}

export interface SwarmWorkflowMeta {
	workflow?: string;
	phase?: string;
	preset?: string;
	gates: SwarmWorkflowGate[];
	artifacts: SwarmWorkflowArtifact[];
}

export interface SwarmPresetRole {
	name: string;
	workspace?: "inherit" | "share" | "branch";
	mode?: "read" | "write";
	responsibility: string;
}

export interface SwarmPresetGateSeed {
	id: string;
	label: string;
	owner?: string;
}

export interface SwarmPreset {
	id: string;
	label: string;
	description?: string;
	briefHint?: string;
	roles: SwarmPresetRole[];
	defaultGates: SwarmPresetGateSeed[];
}

export interface SwarmWorkflowPatch {
	workflow?: string;
	phase?: string;
	preset?: string;
	gates?: Array<{
		id: string;
		label?: string;
		status: SwarmGateStatus;
		summary?: string;
		owner?: string;
		updatedAt?: number;
	}>;
	artifacts?: Array<{
		id: string;
		label?: string;
		url?: string;
		path?: string;
		kind?: SwarmArtifactKind;
		updatedAt?: number;
	}>;
}

const GATE_STATUS_SET = new Set<string>(VALID_GATE_STATUSES);
const ARTIFACT_KIND_SET = new Set<string>(VALID_ARTIFACT_KINDS);

/** Built-in preset aligned with ~/.ai-global/skills/local/my-swarm/swarm-preset.json. */
export const BUILTIN_PRESETS: Readonly<Record<string, SwarmPreset>> = {
	"dev-e2e": {
		id: "dev-e2e",
		label: "My Swarm · 开发与 E2E 交付",
		description: "建区与计划 → 并行切片 → 单次代码审查 → 单点本地 E2E → 独立结果审查 → 交付报告。",
		roles: [
			{
				name: "slice-*",
				workspace: "share",
				mode: "write",
				responsibility: "仅修改 brief 指定无冲突范围，按 simple-design 实现并跑定向测试后本地提交",
			},
			{
				name: "review-*",
				workspace: "inherit",
				mode: "read",
				responsibility:
					"按 code-reviewer prepare 分组 1:1 派生的新上下文只读审查员（累计 ≤8，含高风险命中时最多 3 个独立对抗视角）；严禁合并为单人肉眼看 diff",
			},
			{
				name: "e2e-runner",
				workspace: "inherit",
				mode: "write",
				responsibility: "全局唯一验证角色，串行执行 local-e2e-verify、停栈清理与证据发布",
			},
			{
				name: "e2e-reviewer",
				workspace: "inherit",
				mode: "read",
				responsibility: "非执行者核对原始截图与接口响应并写入唯一一次 reviews.result",
			},
		],
		defaultGates: [
			{ id: "plan", label: "建区与计划", owner: "coordinator" },
			{ id: "implement", label: "并行实现", owner: "slice-*" },
			{ id: "code-review", label: "代码审查", owner: "coordinator" },
			{ id: "e2e", label: "本地 E2E", owner: "e2e-runner" },
			{ id: "result-review", label: "结果审查", owner: "e2e-reviewer" },
			{ id: "delivery", label: "收尾交付", owner: "coordinator" },
		],
		briefHint:
			"请先读取并严格遵循 Skill `my-swarm`；在阶段切换、门禁状态变更及产生 Plan/MR/E2E 报告时调用 `zzk__my_swarm__swarm__meta` 同步。code-review 必须由 coordinator 按 Skill `code-reviewer` 执行 `prepare` → 1:1 并发只读 `review-*`（累计 ≤8 含最多 3 个对抗视角）→ `finalize`，严禁合并单人肉眼审查或将有代码变更标成 skipped/not_applicable。禁止二次复审；合并 MR/PR 与生产写入/部署仍需用户明确指令。",
	},
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clipText(value: unknown, max: number): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Allow only http/https URLs within the length bound. */
export function sanitizeWorkflowUrl(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > SWARM_LIMITS.maxUrlChars) return undefined;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
		return parsed.toString();
	} catch {
		return undefined;
	}
}

function normalizeGate(
	raw: unknown,
	now: number,
): (Omit<SwarmWorkflowGate, "label" | "updatedAt"> & { label?: string; updatedAt?: number }) | undefined {
	if (!isRecord(raw)) return undefined;
	const id = clipText(raw.id, SWARM_LIMITS.maxIdChars);
	if (!id) return undefined;
	const label = clipText(raw.label, SWARM_LIMITS.maxLabelChars);
	const status =
		typeof raw.status === "string" && GATE_STATUS_SET.has(raw.status) ? (raw.status as SwarmGateStatus) : "pending";
	const summary = clipText(raw.summary, SWARM_LIMITS.maxSummaryChars);
	const owner = clipText(raw.owner, SWARM_LIMITS.maxIdChars);
	const updatedAt =
		typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0 ? raw.updatedAt : now;
	return {
		id,
		...(label !== undefined ? { label } : {}),
		status,
		...(summary !== undefined ? { summary } : {}),
		...(owner !== undefined ? { owner } : {}),
		updatedAt,
	};
}

function normalizeArtifact(raw: unknown, now: number): SwarmWorkflowArtifact | undefined {
	if (!isRecord(raw)) return undefined;
	const id = clipText(raw.id, SWARM_LIMITS.maxIdChars);
	const label = clipText(raw.label, SWARM_LIMITS.maxLabelChars) ?? id;
	if (!id || !label) return undefined;
	const url = sanitizeWorkflowUrl(raw.url);
	const path = clipText(raw.path, SWARM_LIMITS.maxPathChars);
	if (!url && !path) return undefined;
	const kind =
		typeof raw.kind === "string" && ARTIFACT_KIND_SET.has(raw.kind) ? (raw.kind as SwarmArtifactKind) : undefined;
	const updatedAt =
		typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0 ? raw.updatedAt : now;
	return {
		id,
		label,
		...(url !== undefined ? { url } : {}),
		...(path !== undefined ? { path } : {}),
		...(kind !== undefined ? { kind } : {}),
		updatedAt,
	};
}

/** Normalize an untrusted workflow object or patch into a bounded `SwarmWorkflowMeta`. */
export function normalizeWorkflowMeta(raw: unknown, now = Date.now()): SwarmWorkflowMeta | undefined {
	if (!isRecord(raw)) return undefined;
	const workflow = clipText(raw.workflow, SWARM_LIMITS.maxLabelChars);
	const phase = clipText(raw.phase, SWARM_LIMITS.maxLabelChars);
	const preset = clipText(raw.preset, SWARM_LIMITS.maxIdChars);

	const gates: SwarmWorkflowGate[] = [];
	const seenGates = new Set<string>();
	if (Array.isArray(raw.gates)) {
		for (const item of raw.gates) {
			const gate = normalizeGate(item, now);
			if (!gate || seenGates.has(gate.id)) continue;
			seenGates.add(gate.id);
			gates.push({ ...gate, label: gate.label ?? gate.id, updatedAt: gate.updatedAt ?? now });
			if (gates.length >= SWARM_LIMITS.maxGates) break;
		}
	}

	const artifacts: SwarmWorkflowArtifact[] = [];
	const seenArtifacts = new Set<string>();
	if (Array.isArray(raw.artifacts)) {
		for (const item of raw.artifacts) {
			const art = normalizeArtifact(item, now);
			if (!art || seenArtifacts.has(art.id)) continue;
			seenArtifacts.add(art.id);
			artifacts.push(art);
			if (artifacts.length >= SWARM_LIMITS.maxArtifacts) break;
		}
	}

	if (!workflow && !phase && !preset && gates.length === 0 && artifacts.length === 0) return undefined;
	return {
		...(workflow !== undefined ? { workflow } : {}),
		...(phase !== undefined ? { phase } : {}),
		...(preset !== undefined ? { preset } : {}),
		gates,
		artifacts,
	};
}

/**
 * Monotonic merge for workflow gates and artifacts:
 * older `updatedAt` entries never overwrite newer ones, and omitting `label` preserves the previous label.
 */
export function mergeWorkflowMeta(
	prev: SwarmWorkflowMeta | null | undefined,
	patch: SwarmWorkflowPatch | null | undefined,
	now = Date.now(),
): SwarmWorkflowMeta | null {
	const base = prev ? normalizeWorkflowMeta(prev, now) : undefined;
	const inc = patch ? normalizeWorkflowMeta(patch, now) : undefined;
	if (!base && !inc) return null;
	if (!inc) return base ?? null;
	if (!base) return inc;

	const incomingLabels = new Map<string, string>();
	if (Array.isArray(patch?.gates)) {
		for (const item of patch.gates) {
			const g = normalizeGate(item, now);
			if (g?.label) incomingLabels.set(g.id, g.label);
		}
	}

	const gateMap = new Map<string, SwarmWorkflowGate>(base.gates.map((g) => [g.id, g]));
	for (const incoming of inc.gates) {
		const existing = gateMap.get(incoming.id);
		if (!existing || incoming.updatedAt >= existing.updatedAt) {
			const explicitLabel = incomingLabels.get(incoming.id);
			gateMap.set(incoming.id, {
				...existing,
				...incoming,
				label: explicitLabel ?? existing?.label ?? incoming.id,
			});
		}
	}

	const artifactMap = new Map<string, SwarmWorkflowArtifact>(base.artifacts.map((a) => [a.id, a]));
	for (const incoming of inc.artifacts) {
		const existing = artifactMap.get(incoming.id);
		if (!existing || incoming.updatedAt >= existing.updatedAt) {
			artifactMap.set(incoming.id, {
				...existing,
				...incoming,
				label: incoming.label || existing?.label || incoming.id,
			});
		}
	}

	const workflow = inc.workflow ?? base.workflow;
	const phase = inc.phase ?? base.phase;
	const preset = inc.preset ?? base.preset;
	return {
		...(workflow !== undefined ? { workflow } : {}),
		...(phase !== undefined ? { phase } : {}),
		...(preset !== undefined ? { preset } : {}),
		gates: [...gateMap.values()].slice(0, SWARM_LIMITS.maxGates),
		artifacts: [...artifactMap.values()].slice(0, SWARM_LIMITS.maxArtifacts),
	};
}

/** Seed a workflow meta snapshot from a preset definition. */
export function buildPresetInitialWorkflow(preset: SwarmPreset, now = Date.now()): SwarmWorkflowMeta {
	return {
		workflow: preset.label,
		preset: preset.id,
		gates: preset.defaultGates.slice(0, SWARM_LIMITS.maxGates).map((g) => ({
			id: g.id,
			label: g.label,
			status: "pending",
			...(g.owner !== undefined ? { owner: g.owner } : {}),
			updatedAt: now,
		})),
		artifacts: [],
	};
}

/** Parse a `swarm-presets.json` document into normalized presets. */
export function parsePresetDocument(parsed: unknown): Record<string, SwarmPreset> {
	const out: Record<string, SwarmPreset> = {};
	const rawPresets = isRecord(parsed) && isRecord(parsed.presets) ? parsed.presets : undefined;
	if (!rawPresets) return out;
	for (const [rawId, rawDef] of Object.entries(rawPresets)) {
		const id = clipText(rawId, SWARM_LIMITS.maxIdChars);
		if (!id || !isRecord(rawDef)) continue;
		const label = clipText(rawDef.label, SWARM_LIMITS.maxLabelChars) ?? id;
		const description = clipText(rawDef.description, 200);
		const briefHint = clipText(rawDef.briefHint, 2000);
		const roles: SwarmPresetRole[] = [];
		if (Array.isArray(rawDef.roles)) {
			for (const r of rawDef.roles) {
				if (!isRecord(r)) continue;
				const name = clipText(r.name, 32);
				const responsibility = clipText(r.responsibility, 240);
				if (!name || !responsibility) continue;
				const workspace =
					r.workspace === "inherit" || r.workspace === "share" || r.workspace === "branch" ? r.workspace : undefined;
				const mode = r.mode === "read" || r.mode === "write" ? r.mode : undefined;
				roles.push({
					name,
					responsibility,
					...(workspace !== undefined ? { workspace } : {}),
					...(mode !== undefined ? { mode } : {}),
				});
			}
		}
		const defaultGates: SwarmPresetGateSeed[] = [];
		const seen = new Set<string>();
		if (Array.isArray(rawDef.defaultGates)) {
			for (const g of rawDef.defaultGates) {
				if (!isRecord(g)) continue;
				const gId = clipText(g.id, SWARM_LIMITS.maxIdChars);
				const gLabel = clipText(g.label, SWARM_LIMITS.maxLabelChars) ?? gId;
				if (!gId || !gLabel || seen.has(gId)) continue;
				seen.add(gId);
				const owner = clipText(g.owner, SWARM_LIMITS.maxIdChars);
				defaultGates.push({ id: gId, label: gLabel, ...(owner !== undefined ? { owner } : {}) });
				if (defaultGates.length >= SWARM_LIMITS.maxGates) break;
			}
		}
		out[id] = {
			id,
			label,
			...(description !== undefined ? { description } : {}),
			...(briefHint !== undefined ? { briefHint } : {}),
			roles,
			defaultGates,
		};
	}
	return out;
}

/** Format a compact preset preamble appended to a swarm's initial brief/prompt. */
export function hasWorkflowContent(meta: SwarmWorkflowMeta | null | undefined): meta is SwarmWorkflowMeta {
	return Boolean(meta && (meta.phase || meta.gates.length > 0 || meta.artifacts.length > 0));
}

export interface GateProgressSummary {
	passed: number;
	running: number;
	failed: number;
	skipped: number;
	pending: number;
	applicable: number;
	total: number;
}

/** Count gate statuses honestly without folding skipped/not_applicable into passed. */
export function countGateProgress(meta: SwarmWorkflowMeta | null | undefined): GateProgressSummary {
	const summary: GateProgressSummary = {
		passed: 0,
		running: 0,
		failed: 0,
		skipped: 0,
		pending: 0,
		applicable: 0,
		total: 0,
	};
	if (!meta || meta.gates.length === 0) return summary;
	summary.total = meta.gates.length;
	for (const g of meta.gates) {
		if (g.status === "passed") summary.passed += 1;
		else if (g.status === "running") summary.running += 1;
		else if (g.status === "failed" || g.status === "blocked") summary.failed += 1;
		else if (g.status === "skipped" || g.status === "not_applicable") summary.skipped += 1;
		else summary.pending += 1;
	}
	summary.applicable = summary.total - summary.skipped;
	return summary;
}
