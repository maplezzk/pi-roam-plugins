import { defineFacet, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import { createPortal, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GoogleQuotaApi, type QuotaSnapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import { googleQuotaPlugin } from "./plugin.ts";
import styles from "./quota.module.css";

const NO_READ = [] as const;
const POLL_MS = 120_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const RING_R = 6;
const RING_C = 2 * Math.PI * RING_R;

type Tone = "idle" | "ok" | "warn" | "low";

function toneOf(remaining: number | undefined): Tone {
	if (remaining === undefined) return "idle";
	if (remaining <= 10) return "low";
	if (remaining <= 25) return "warn";
	return "ok";
}

function formatPct(value: number): string {
	const rounded = Math.round(value * 10) / 10;
	return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function formatIntPct(value: number): string {
	return `${Math.round(Math.abs(value))}%`;
}

function formatAgo(at: number, now: number): string | undefined {
	const sec = Math.max(0, Math.floor((now - at) / 1000));
	if (sec < 10) return undefined;
	if (sec < 60) return `${sec}s`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	return `${Math.floor(min / 60)}h`;
}

type PaceInfo = {
	readonly remainingMs: number;
	readonly idealRemainingPct: number;
	readonly paceDelta: number; // positive = burning faster than even pace ("超前")
	readonly totalDays: number;
	readonly currentDay: number;
	readonly dailyBudgetPct: number;
	readonly runwayDays?: number;
};

function computePace(
	remainingPct: number,
	resetTime: string | undefined,
	windowMs: number,
	now: number,
): PaceInfo | undefined {
	if (!resetTime) return undefined;
	const target = Date.parse(resetTime);
	if (!Number.isFinite(target)) return undefined;
	const remainingMs = Math.max(0, target - now);
	const effectiveWindowMs = Math.max(windowMs, remainingMs);
	const elapsedMs = Math.max(0, effectiveWindowMs - remainingMs);
	const idealRemainingPct = Math.min(100, Math.max(0, (remainingMs / effectiveWindowMs) * 100));
	const usedPct = Math.max(0, 100 - remainingPct);
	const idealUsedPct = 100 - idealRemainingPct;
	const paceDelta = usedPct - idealUsedPct;

	const totalDays = Math.max(1, Math.round(effectiveWindowMs / DAY_MS));
	const elapsedDays = elapsedMs / DAY_MS;
	const currentDay = Math.min(totalDays, Math.max(1, Math.floor(elapsedDays) + 1));
	const daysLeft = Math.max(0.05, remainingMs / DAY_MS);
	const dailyBudgetPct = remainingPct / daysLeft;

	let runwayDays: number | undefined;
	if (remainingPct <= 0) {
		runwayDays = 0;
	} else if (usedPct > 0.1 && elapsedDays > 0.05) {
		const burnPerDay = usedPct / elapsedDays;
		runwayDays = remainingPct / burnPerDay;
	}

	return {
		remainingMs,
		idealRemainingPct,
		paceDelta,
		totalDays,
		currentDay,
		dailyBudgetPct,
		runwayDays,
	};
}

function QuotaRing({ remaining }: { readonly remaining: number | undefined }) {
	const pct = remaining === undefined ? 0 : Math.min(100, Math.max(0, remaining));
	const offset = RING_C * (1 - pct / 100);
	return (
		<svg aria-hidden="true" className={styles.ring} viewBox="0 0 16 16">
			<circle className={styles.ringTrack} cx="8" cy="8" fill="none" r={RING_R} strokeWidth="1.8" />
			{remaining !== undefined ? (
				<circle
					className={styles.ringFill}
					cx="8"
					cy="8"
					fill="none"
					r={RING_R}
					strokeDasharray={RING_C}
					strokeDashoffset={offset}
					strokeLinecap="round"
					strokeWidth="1.8"
					transform="rotate(-90 8 8)"
				/>
			) : null}
			<path d="M8.7 4.2 5.6 8.6h2.2l-.5 3.2 3.1-4.4H8.2l.5-3.2Z" fill="currentColor" />
		</svg>
	);
}

function RefreshGlyph({ spinning }: { readonly spinning: boolean }) {
	return (
		<svg
			aria-hidden="true"
			className={spinning ? styles.spin : undefined}
			fill="none"
			height="16"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.75"
			viewBox="0 0 16 16"
			width="16"
		>
			<path d="M13.2 8a5.2 5.2 0 1 1-1.52-3.68" />
			<path d="M13.2 3.2v2.9h-2.9" />
		</svg>
	);
}

function shortGroupName(raw: string): string {
	const lower = raw.toLowerCase();
	if (lower.includes("gemini")) return "Gemini";
	if (lower.includes("claude") && lower.includes("gpt")) return "Claude/GPT";
	return raw.replace(/\s+models$/i, "").trim();
}

function formatCountdownText(
	ms: number,
	t: ReturnType<typeof useMessages<typeof messages>>["t"],
): string {
	const totalMin = Math.max(0, Math.floor(ms / 60_000));
	const d = Math.floor(totalMin / 1440);
	const h = Math.floor((totalMin % 1440) / 60);
	const m = totalMin % 60;
	if (d > 0) return t("resetInDaysHours", d, h);
	if (h > 0) return t("resetInHoursMins", h, m);
	return t("resetInMins", Math.max(1, m));
}

function WindowBlock({
	label,
	remaining,
	resetTime,
	windowMs,
	now,
	showDailyPace,
}: {
	readonly label: string;
	readonly remaining: number;
	readonly resetTime?: string;
	readonly windowMs: number;
	readonly now: number;
	readonly showDailyPace: boolean;
}) {
	const { t } = useMessages(messages);
	const tone = toneOf(remaining);
	const pace = computePace(remaining, resetTime, windowMs, now);
	const paceState =
		!pace || Math.abs(pace.paceDelta) < 1 ? "even" : pace.paceDelta > 0 ? "ahead" : "spare";
	const countdown = pace ? formatCountdownText(pace.remainingMs, t) : undefined;

	return (
		<div className={styles.block}>
			<div className={styles.metricLine}>
				<span className={styles.period}>{label}</span>
				<span className={styles.metricRight}>
					{countdown ? <span className={styles.countdown}>{countdown}</span> : null}
					<span className={styles.pct} data-tone={tone}>
						{formatPct(remaining)}
					</span>
				</span>
			</div>
			<div className={styles.bar}>
				<div
					className={styles.barFill}
					data-tone={tone}
					style={{ width: `${Math.min(100, Math.max(0, remaining))}%` }}
				/>
				{pace ? (
					<span
						aria-hidden="true"
						className={styles.paceTick}
						style={{ left: `${pace.idealRemainingPct}%` }}
					/>
				) : null}
			</div>
			{pace && showDailyPace ? (
				<div className={styles.stats}>
					<div className={styles.statRow}>
						<span>{t("dayOf", pace.currentDay, pace.totalDays)}</span>
						<span className={styles.paceLabel} data-pace={paceState}>
							{paceState === "ahead"
								? t("paceAhead", formatIntPct(pace.paceDelta))
								: paceState === "spare"
									? t("paceSpare", formatIntPct(pace.paceDelta))
									: t("paceEven")}
						</span>
					</div>
					<div className={styles.statRow}>
						<span>{t("dailyBudget", `${(remaining <= 0 ? 0 : pace.dailyBudgetPct).toFixed(pace.dailyBudgetPct >= 10 ? 0 : 1)}%`)}</span>
						<span>
							{pace.runwayDays === undefined
								? t("runwayPlenty")
								: pace.runwayDays === 0
									? t("runwayDays", "0.0")
									: pace.runwayDays < 1
										? t("runwayHours", (pace.runwayDays * 24).toFixed(1))
										: t("runwayDays", pace.runwayDays.toFixed(1))}
						</span>
					</div>
				</div>
			) : null}
		</div>
	);
}

function QuotaMeter({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const workspace = where.session ?? PI_WORKSPACE;
	const params = useMemo(() => ({ workspace }), [workspace]);
	const hold = useHeld(GoogleQuotaApi, params, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);

	const [data, setData] = useState<QuotaSnapshot | undefined>();
	const [rpcError, setRpcError] = useState<string | undefined>();
	const [busy, setBusy] = useState(false);
	const [open, setOpen] = useState(false);
	const [now, setNow] = useState(() => Date.now());
	const [pos, setPos] = useState<{ left: number; bottom: number } | undefined>();

	const btnRef = useRef<HTMLButtonElement>(null);
	const popRef = useRef<HTMLDivElement>(null);

	const load = useCallback(
		async (force: boolean) => {
			if (!held) return;
			setBusy(true);
			setRpcError(undefined);
			try {
				const result = await action.run((ctx) => held.plain.snapshot({ ...(force ? { force: true } : {}) }, ctx));
				if (result.kind === "done") {
					setData(result.value);
					setNow(Date.now());
				} else if (result.kind === "failed") {
					setRpcError(result.error || "unknown error");
				}
			} catch (err) {
				setRpcError(err instanceof Error ? err.message : "unknown error");
			} finally {
				setBusy(false);
			}
		},
		[held, action],
	);

	useEffect(() => {
		if (!held) return;
		void load(false);
		const timer = setInterval(() => void load(false), POLL_MS);
		return () => clearInterval(timer);
	}, [held, load]);

	useEffect(() => {
		if (!open) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		const onDown = (event: MouseEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
			setOpen(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setOpen(false);
				btnRef.current?.focus();
			}
		};
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			clearInterval(timer);
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	useLayoutEffect(() => {
		if (!open || !btnRef.current) return;
		const rect = btnRef.current.getBoundingClientRect();
		const width = 308;
		const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
		const bottom = Math.max(12, window.innerHeight - rect.top + 8);
		setPos({ left, bottom });
	}, [open]);

	if (data && data.ultra.status === "missing" && data.agy.status === "missing") {
		return null;
	}

	const ultraRemaining = data?.ultra.status === "ready" ? data.ultra.remainingPercentage : undefined;
	const tone = toneOf(ultraRemaining);
	const labelPct = ultraRemaining !== undefined ? formatPct(ultraRemaining) : "--%";
	const ago = data ? formatAgo(data.fetchedAt, now) : undefined;

	return (
		<span className={styles.wrap} data-zzk-google-quota="">
			<button
				aria-expanded={open}
				aria-label={data ? t("ringLabel", labelPct) : t("ringLoading")}
				className={styles.trigger}
				data-tone={tone}
				onClick={() => setOpen((v) => !v)}
				ref={btnRef}
				title={data ? t("ringLabel", labelPct) : t("ringLoading")}
				type="button"
			>
				<QuotaRing remaining={ultraRemaining} />
				<span>{labelPct}</span>
			</button>
			{open && pos
				? createPortal(
						<div
							aria-label={t("title")}
							className={styles.popover}
							data-zzk-google-quota-popover=""
							ref={popRef}
							role="dialog"
							style={{ left: pos.left, bottom: pos.bottom }}
						>
							<div className={styles.head}>
								<span className={styles.title}>{t("title")}</span>
								<button
									aria-label={t("refreshTitle")}
									className={styles.refreshBtn}
									disabled={busy}
									onClick={() => void load(true)}
									title={t("refreshTitle")}
									type="button"
								>
									<RefreshGlyph spinning={busy} />
								</button>
							</div>

							{/* Track 1: Pi Roam Google AI Ultra plan (real :getUsagePerUserQuota) */}
							<section className={styles.section}>
								<div className={styles.sectionHead}>
									<span className={styles.dot} data-accent="primary" />
									<span className={styles.sectionTitle}>{t("ultraTitle")}</span>
								</div>
								{data?.ultra.status === "ready" && ultraRemaining !== undefined ? (
									<>
										<WindowBlock
											label={t("winMonthly")}
											now={now}
											remaining={ultraRemaining}
											resetTime={data.ultra.resetTime}
											showDailyPace={true}
											windowMs={30 * DAY_MS}
										/>
										{data.ultra.modelUsages.length > 0 ? (
											<div className={styles.modelLines}>
												{data.ultra.modelUsages.map((m) => {
													const totalUsed = Math.max(0, 100 - ultraRemaining);
													const ofTotal = (totalUsed * m.usedPercentage) / 100;
													return (
														<div key={m.modelId}>
															{t("modelShare", m.modelId, formatPct(m.usedPercentage), formatPct(ofTotal))}
														</div>
													);
												})}
											</div>
										) : null}
									</>
								) : data?.ultra.status === "error" ? (
									<div className={styles.note}>{t("ultraError", data.ultra.message ?? "error")}</div>
								) : hold.kind === "failed" ? (
									<div className={styles.note}>{t("loadError", hold.error)}</div>
								) : rpcError ? (
									<div className={styles.note}>{t("loadError", rpcError)}</div>
								) : (
									<div className={styles.note}>{data ? t("ultraMissing") : t("ringLoading")}</div>
								)}
							</section>

							{/* Track 2: Antigravity (agy usage --json), cleanly separated */}
							{data?.agy.status === "ready" ? (
								data.agy.groups.map((group) => {
									const isGemini = group.name.toLowerCase().includes("gemini");
									const activeBuckets = group.buckets.filter((b) => !b.disabled);
									const hasDisabled5h = group.buckets.some(
										(b) => b.disabled && b.window.toLowerCase() === "5h",
									);
									return (
										<section className={styles.section} key={group.name}>
											<div className={styles.sectionHead}>
												<span className={styles.dot} data-accent={isGemini ? "gemini" : "muted"} />
												<span className={styles.sectionTitle}>
													{t("agyPrefix")}
													{shortGroupName(group.name)}
												</span>
											</div>
											{activeBuckets.map((b) => {
												const win = b.window.toLowerCase();
												const isWeekly = win === "weekly";
												return (
													<WindowBlock
														key={b.id}
														label={isWeekly ? t("winWeekly") : win === "5h" ? t("win5h") : b.name}
														now={now}
														remaining={b.remainingPercentage}
														resetTime={b.resetTime}
														showDailyPace={isWeekly}
														windowMs={isWeekly ? 7 * DAY_MS : 5 * HOUR_MS}
													/>
												);
											})}
											{hasDisabled5h ? <div className={styles.disabledNote}>{t("winDisabled")}</div> : null}
										</section>
									);
								})
							) : data?.agy.status === "error" ? (
								<section className={styles.section}>
									<div className={styles.sectionHead}>
										<span className={styles.dot} data-accent="muted" />
										<span className={styles.sectionTitle}>Antigravity</span>
									</div>
									<div className={styles.note}>{t("agyError", data.agy.message ?? "error")}</div>
								</section>
							) : null}

							{data ? (
								<div className={styles.foot}>
									<span>{ago ? t("updatedAgo", ago) : t("updatedJustNow")}</span>
								</div>
							) : null}
						</div>,
						document.body,
					)
				: null}
		</span>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, {
		slot: "controls",
		part: googleQuotaPlugin.id("meter"),
		component: QuotaMeter,
	});
});
