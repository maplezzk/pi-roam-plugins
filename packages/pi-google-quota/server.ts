// Server facet for zzk.google-quota:
// - Track 1: Calls Google's real `GET https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota`
//   using the connected `google-ai-ultra` ModelProvider's server-side OAuth authorization.
// - Track 2: Independently runs local `agy usage --json` (no shell, stripped API-key env) for Antigravity quota.
// Credentials never leave the server and are never logged.

import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
	allow,
	arr,
	bool,
	constant,
	defineFacet,
	deny,
	type EpochMs,
	int,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, ProviderId, type RequestAuth } from "@earendil-works/pi-roam/v1/providers";
import { callerOfPrincipal, givesTo, ServerRuntime, thingAs } from "@earendil-works/pi-roam/v1/server";
import {
	type AgyBucket,
	type AgyGroup,
	type AgyQuota,
	GoogleQuotaApi,
	type GoogleUltraQuota,
	QuotaSnapshot,
	type UltraModelUsage,
} from "./contract.ts";
import { googleQuotaPlugin } from "./plugin.ts";

const execFileAsync = promisify(execFile);

const ULTRA_USAGE_URL = "https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota";
const ULTRA_CACHE_MS = 60_000;
const ULTRA_FORCE_MIN_MS = 5_000;
const AGY_CACHE_MS = 120_000;
const AGY_FORCE_MIN_MS = 10_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const HTTP_TIMEOUT_MS = 10_000;

const VisibleProvider = obj({
	thing: ProviderId,
	name: str(),
	depth: int(),
});

const QuotaService = googleQuotaPlugin.local("service", {
	version: 1,
	params: {},
	members: {
		check: method(
			obj({
				workspace: WorkspaceId,
				providers: arr(VisibleProvider),
				force: opt(bool()),
			}),
			QuotaSnapshot,
		),
	},
});

function clampPct(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
	return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

function extractBearer(requestAuth: RequestAuth): string | undefined {
	const direct = requestAuth.auth.apiKey?.trim();
	if (direct) return direct;
	const headers = requestAuth.auth.headers;
	if (!headers) return undefined;
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() !== "authorization" || typeof v !== "string") continue;
		const match = /^Bearer\s+(.+)$/i.exec(v.trim());
		if (match?.[1]) return match[1].trim();
	}
	return undefined;
}

function sanitizedAgyEnv(homeDir: string): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	const allowExact = new Set(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "ALL_PROXY", "all_proxy"]);
	for (const [k, v] of Object.entries(process.env)) {
		if (v === undefined) continue;
		if (allowExact.has(k)) env[k] = v;
	}
	const localBin = join(homeDir, ".local", "bin");
	const basePath = env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
	if (!basePath.split(":").includes(localBin)) {
		env.PATH = `${localBin}:${basePath}`;
	}
	return env;
}

async function resolveAgyBinary(homeDir: string): Promise<string | undefined> {
	const custom = process.env.PI_QUOTA_AGY_BIN?.trim();
	const candidates = [
		...(custom ? [custom] : []),
		join(homeDir, ".local", "bin", "agy"),
		"/opt/homebrew/bin/agy",
		"/usr/local/bin/agy",
	];
	for (const candidate of candidates) {
		try {
			await access(candidate);
			return candidate;
		} catch {
			// try next
		}
	}
	return "agy";
}

function parseAgyJson(raw: unknown): AgyGroup[] {
	const payload = (typeof raw === "object" && raw !== null ? raw : {}) as {
		command?: { data?: { groups?: unknown } };
	};
	const list = payload.command?.data?.groups;
	if (!Array.isArray(list)) return [];
	const groups: AgyGroup[] = [];
	for (const item of list) {
		if (typeof item !== "object" || item === null) continue;
		const g = item as { name?: unknown; description?: unknown; buckets?: unknown };
		const name = typeof g.name === "string" && g.name.trim() ? g.name.trim() : "Models";
		const description =
			typeof g.description === "string" && g.description.trim()
				? g.description.replace(/^Models within this group:\s*/i, "").trim()
				: undefined;
		const buckets: AgyBucket[] = [];
		if (Array.isArray(g.buckets)) {
			for (const bRaw of g.buckets) {
				if (typeof bRaw !== "object" || bRaw === null) continue;
				const b = bRaw as {
					id?: unknown;
					name?: unknown;
					window?: unknown;
					remaining_fraction?: unknown;
					disabled?: unknown;
					reset_time?: unknown;
				};
				if (typeof b.remaining_fraction !== "number" || !Number.isFinite(b.remaining_fraction)) continue;
				const remainingPercentage = clampPct(b.remaining_fraction * 100) ?? 0;
				const id = typeof b.id === "string" && b.id.trim() ? b.id.trim() : `${name}-${buckets.length}`;
				const win = typeof b.window === "string" && b.window.trim() ? b.window.trim() : "";
				const bName = typeof b.name === "string" && b.name.trim() ? b.name.trim() : win || id;
				const disabled = b.disabled === true;
				const resetTime = typeof b.reset_time === "string" && b.reset_time.trim() ? b.reset_time.trim() : undefined;
				buckets.push({
					id,
					name: bName,
					window: win,
					remainingPercentage,
					...(disabled ? { disabled: true } : {}),
					...(resetTime ? { resetTime } : {}),
				});
			}
		}
		if (buckets.length > 0) {
			groups.push({ name, ...(description ? { description } : {}), buckets });
		}
	}
	return groups;
}

async function boundedReadJson(response: Response): Promise<unknown> {
	const reader = response.body?.getReader();
	if (!reader) return {};
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		if (!value) continue;
		total += value.byteLength;
		if (total > MAX_RESPONSE_BYTES) {
			await reader.cancel().catch(() => {});
			throw new Error("response too large");
		}
		chunks.push(value);
	}
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	const text = new TextDecoder().decode(merged).trim();
	return text ? JSON.parse(text) : {};
}

export default defineFacet((host) => {
	host.serve(QuotaService, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const asProvider = thingAs(self, ModelProvider);

		let ultraCache: { value: GoogleUltraQuota; at: number } | undefined;
		let ultraInFlight: Promise<GoogleUltraQuota> | undefined;
		let ultraRetryAfter = 0;

		let agyCache: { value: AgyQuota; at: number } | undefined;
		let agyInFlight: Promise<AgyQuota> | undefined;

		async function fetchUltra(
			workspace: WorkspaceId,
			providers: readonly { thing: ProviderId; name: string; depth: number }[],
			force: boolean,
			ctx: Parameters<typeof withAbortSignal>[1],
		): Promise<GoogleUltraQuota> {
			const now = Date.now();
			if (ultraRetryAfter > now && ultraCache) return ultraCache.value;
			if (ultraCache && !force && now - ultraCache.at < ULTRA_CACHE_MS) return ultraCache.value;
			if (ultraCache && force && now - ultraCache.at < ULTRA_FORCE_MIN_MS) return ultraCache.value;
			if (ultraInFlight) return ultraInFlight;

			const run = (async (): Promise<GoogleUltraQuota> => {
				const fetchedAt = Date.now() as EpochMs;
				let matched:
					| {
							name: string;
							needsSignIn: boolean;
							held: Awaited<ReturnType<typeof asProvider>>;
							authorize: NonNullable<Awaited<ReturnType<typeof asProvider>>["authorize"]>;
					  }
					| undefined;

				for (const item of providers) {
					const held = await asProvider({ workspace, thing: item.thing }, ctx);
					const info = held.info?.value;
					if (info?.providerType === "google-ai-ultra" && held.authorize) {
						matched = {
							name: item.name || info.providerName,
							needsSignIn: info.status === "signInAgain",
							held,
							authorize: held.authorize,
						};
						break;
					}
					held.release();
				}

				if (!matched) {
					const val: GoogleUltraQuota = { status: "missing", modelUsages: [], fetchedAt };
					ultraCache = { value: val, at: Date.now() };
					return val;
				}
				if (matched.needsSignIn) {
					matched.held.release();
					const val: GoogleUltraQuota = {
						status: "error",
						providerName: matched.name,
						modelUsages: [],
						message: "signInAgain",
						fetchedAt,
					};
					ultraCache = { value: val, at: Date.now() };
					return val;
				}

				try {
					const signal = AbortSignal.any([
						...(ctx.abortSignal ? [ctx.abortSignal] : []),
						AbortSignal.timeout(HTTP_TIMEOUT_MS),
					]);
					const requestAuth = await matched.authorize({}, withAbortSignal(signal, ctx));
					const token = extractBearer(requestAuth);
					if (!token) {
						throw new Error("no bearer token");
					}
					const response = await fetch(ULTRA_USAGE_URL, {
						method: "GET",
						headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
						redirect: "error",
						signal,
					});
					if (response.status === 429) {
						const retryHdr = Number(response.headers.get("retry-after") ?? NaN);
						const waitMs = Number.isFinite(retryHdr) && retryHdr > 0 ? Math.min(retryHdr * 1000, 3_600_000) : 120_000;
						ultraRetryAfter = Date.now() + waitMs;
						if (ultraCache?.value.status === "ready") return ultraCache.value;
						return {
							status: "error",
							providerName: matched.name,
							modelUsages: [],
							message: "HTTP 429",
							fetchedAt,
						};
					}
					if (!response.ok) {
						throw new Error(`HTTP ${response.status}`);
					}
					const body = (await boundedReadJson(response)) as {
						remainingPercentage?: unknown;
						resetTime?: unknown;
						modelUsages?: unknown;
					};
					const remainingPercentage = clampPct(body?.remainingPercentage);
					if (remainingPercentage === undefined) {
						throw new Error("missing remainingPercentage");
					}
					const resetTime = typeof body.resetTime === "string" && body.resetTime.trim() ? body.resetTime.trim() : undefined;
					const modelUsages: UltraModelUsage[] = [];
					if (Array.isArray(body.modelUsages)) {
						for (const entry of body.modelUsages) {
							if (typeof entry !== "object" || entry === null) continue;
							const e = entry as { modelId?: unknown; usedPercentage?: unknown };
							const usedPercentage = clampPct(e.usedPercentage);
							if (typeof e.modelId === "string" && e.modelId.trim() && usedPercentage !== undefined) {
								modelUsages.push({ modelId: e.modelId.trim(), usedPercentage });
							}
						}
						modelUsages.sort((a, b) => b.usedPercentage - a.usedPercentage);
					}
					const val: GoogleUltraQuota = {
						status: "ready",
						providerName: matched.name,
						remainingPercentage,
						...(resetTime ? { resetTime } : {}),
						modelUsages,
						fetchedAt: Date.now() as EpochMs,
					};
					ultraCache = { value: val, at: Date.now() };
					return val;
				} catch (err) {
					const msg = err instanceof Error ? err.message : "unknown error";
					const val: GoogleUltraQuota = {
						status: "error",
						providerName: matched.name,
						modelUsages: [],
						message: msg.slice(0, 120),
						fetchedAt: Date.now() as EpochMs,
					};
					// Keep previous good reading on transient failure
					if (ultraCache?.value.status === "ready") {
						return { ...ultraCache.value, message: val.message };
					}
					ultraCache = { value: val, at: Date.now() };
					return val;
				} finally {
					matched.held.release();
				}
			})();

			ultraInFlight = run;
			try {
				return await run;
			} finally {
				ultraInFlight = undefined;
			}
		}

		async function fetchAgy(force: boolean, signal?: AbortSignal): Promise<AgyQuota> {
			const now = Date.now();
			if (agyCache && !force && now - agyCache.at < AGY_CACHE_MS) return agyCache.value;
			if (agyCache && force && now - agyCache.at < AGY_FORCE_MIN_MS) return agyCache.value;
			if (agyInFlight) return agyInFlight;

			const run = (async (): Promise<AgyQuota> => {
				const homeDir = runtime.value.home;
				try {
					const binary = await resolveAgyBinary(homeDir);
					if (!binary) {
						const val: AgyQuota = { status: "missing", groups: [], fetchedAt: Date.now() as EpochMs };
						agyCache = { value: val, at: Date.now() };
						return val;
					}
					const combined = AbortSignal.any([
						...(signal ? [signal] : []),
						AbortSignal.timeout(HTTP_TIMEOUT_MS),
					]);
					const { stdout } = await execFileAsync(binary, ["usage", "--json"], {
						cwd: homeDir,
						env: sanitizedAgyEnv(homeDir),
						timeout: HTTP_TIMEOUT_MS,
						maxBuffer: MAX_RESPONSE_BYTES,
						signal: combined,
					});
					const parsed = JSON.parse(stdout);
					const groups = parseAgyJson(parsed);
					const val: AgyQuota = {
						status: groups.length > 0 ? "ready" : "missing",
						groups,
						fetchedAt: Date.now() as EpochMs,
					};
					agyCache = { value: val, at: Date.now() };
					return val;
				} catch (err) {
					const code = (err as { code?: unknown } | undefined)?.code;
					if (code === "ENOENT") {
						const val: AgyQuota = { status: "missing", groups: [], fetchedAt: Date.now() as EpochMs };
						agyCache = { value: val, at: Date.now() };
						return val;
					}
					if (agyCache?.value.status === "ready") return agyCache.value;
					const msg = err instanceof Error ? err.message.split("\n")[0] ?? "unavailable" : "unavailable";
					const val: AgyQuota = {
						status: "error",
						groups: [],
						message: msg.slice(0, 120),
						fetchedAt: Date.now() as EpochMs,
					};
					agyCache = { value: val, at: Date.now() };
					return val;
				}
			})();

			agyInFlight = run;
			try {
				return await run;
			} finally {
				agyInFlight = undefined;
			}
		}

		return {
			check: async ({ workspace, providers, force }, ctx): Promise<QuotaSnapshot> => {
				const isForce = force === true;
				const [ultra, agy] = await Promise.all([
					fetchUltra(workspace, providers, isForce, ctx),
					fetchAgy(isForce, ctx.abortSignal),
				]);
				return {
					ultra,
					agy,
					fetchedAt: Date.now() as EpochMs,
				};
			},
		};
	});

	host.serve(
		GoogleQuotaApi,
		({ workspace }, principal, _admitted, self) => {
			const answers = givesTo(self, workspace, callerOfPrincipal(principal));
			const service = self.get(QuotaService, {});
			return {
				snapshot: async ({ force }, ctx): Promise<QuotaSnapshot> => {
					const visible: { thing: ProviderId; name: string; depth: number }[] = [];
					for (const [id, entry] of Object.entries(answers.value)) {
						if (entry.implements !== ModelProvider.name) continue;
						if (!entry.ticks.includes("read")) continue;
						visible.push({ thing: id as ProviderId, name: entry.name, depth: entry.depth });
					}
					visible.sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name));
					return await service.check({ workspace, providers: visible, ...(force ? { force: true } : {}) }, ctx);
				},
			};
		},
		{ admit: admitPerson },
	);
});

function admitPerson(_params: object, principal: PiRoamPrincipal) {
	return constant(principal.kind === "person" ? allow({}) : deny("google-quota: signed-in person only"));
}
