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

function formatReset(iso: string | undefined, now: number): string | undefined {
	if (!iso) return undefined;
	const target = Date.parse(iso);
	if (!Number.isFinite(target)) return undefined;
	const diffSec = Math.max(0, Math.floor((target - now) / 1000));
	if (diffSec < 60) return "<1m";
	const totalMin = Math.floor(diffSec / 60);
	const days = Math.floor(totalMin / 1440);
	const hours = Math.floor((totalMin % 1440) / 60);
	const mins = totalMin % 60;
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${mins}m`;
	return `${mins}m`;
}

function formatAgo(at: number, now: number): string {
	const sec = Math.max(0, Math.floor((now - at) / 1000));
	if (sec < 10) return "just now";
	if (sec < 60) return `${sec}s`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	return `${Math.floor(min / 60)}h`;
}

function QuotaRing({ remaining }: { readonly remaining: number | undefined }) {
	const pct = remaining === undefined ? 0 : Math.min(100, Math.max(0, remaining));
	const offset = RING_C * (1 - pct / 100);
	return (
		<svg aria-hidden="true" className={styles.ring} viewBox="0 0 16 16">
			<circle className={styles.ringTrack} cx="8" cy="8" fill="none" r={RING_R} strokeWidth="1.6" />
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
					strokeWidth="1.6"
					transform="rotate(-90 8 8)"
				/>
			) : null}
			<path
				d="M8.7 4.2 5.6 8.6h2.2l-.5 3.2 3.1-4.4H8.2l.5-3.2Z"
				fill="currentColor"
			/>
		</svg>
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
			if (event.key === "Escape") setOpen(false);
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
		const width = 310;
		const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
		const bottom = Math.max(12, window.innerHeight - rect.top + 8);
		setPos({ left, bottom });
	}, [open]);

	// Hide completely only when we explicitly checked and neither Ultra nor agy exists.
	if (data && data.ultra.status === "missing" && data.agy.status === "missing") {
		return null;
	}

	const ultraRemaining = data?.ultra.status === "ready" ? data.ultra.remainingPercentage : undefined;
	const tone = toneOf(ultraRemaining);
	const labelPct = ultraRemaining !== undefined ? formatPct(ultraRemaining) : "--%";
	const ultraReset = formatReset(data?.ultra.resetTime, now);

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
							className={styles.popover}
							data-zzk-google-quota-popover=""
							ref={popRef}
							style={{ left: pos.left, bottom: pos.bottom }}
						>
							<div className={styles.head}>
								<span className={styles.title}>{t("title")}</span>
								<span className={styles.headActions}>
									{data ? <span className={styles.updated}>{t("updatedAgo", formatAgo(data.fetchedAt, now))}</span> : null}
									<button
										className={styles.refreshBtn}
										disabled={busy}
										onClick={() => void load(true)}
										type="button"
									>
										{busy ? t("refreshing") : t("refresh")}
									</button>
								</span>
							</div>

							<section className={styles.section}>
								<div className={styles.sectionHead}>
									<span className={styles.sectionTitle}>{t("ultraTitle")}</span>
									<span className={styles.tag}>{t("ultraTag")}</span>
								</div>
								<div className={styles.sub}>{t("ultraDesc")}</div>
								{data?.ultra.status === "ready" && ultraRemaining !== undefined ? (
									<>
										<div className={styles.metricRow}>
											<span className={styles.pct} data-tone={tone}>
												{t("remaining", formatPct(ultraRemaining))}
											</span>
											{ultraReset ? <span className={styles.reset}>{t("resetsIn", ultraReset)}</span> : null}
										</div>
										<div className={styles.bar}>
											<div
												className={styles.barFill}
												data-tone={tone}
												style={{ width: `${Math.min(100, Math.max(0, ultraRemaining))}%` }}
											/>
										</div>
										{data.ultra.modelUsages.length > 0 ? (
											<div className={styles.models}>
												<div className={styles.modelsLabel}>{t("ultraModels")}</div>
												{data.ultra.modelUsages.map((m) => {
													const totalUsed = Math.max(0, 100 - ultraRemaining);
													const ofTotal = (totalUsed * m.usedPercentage) / 100;
													return (
														<div className={styles.modelRow} key={m.modelId}>
															<span className={styles.modelName}>{m.modelId}</span>
															<span>{t("modelShare", formatPct(m.usedPercentage), formatPct(ofTotal))}</span>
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

							<section className={styles.section}>
								<div className={styles.sectionHead}>
									<span className={styles.sectionTitle}>{t("agyTitle")}</span>
									<span className={styles.tag}>{t("agyTag")}</span>
								</div>
								<div className={styles.sub}>{t("agyDesc")}</div>
								{data?.agy.status === "ready" ? (
									data.agy.groups.map((group) => (
										<div className={styles.group} key={group.name}>
											<div className={styles.groupName}>{group.name}</div>
											{group.buckets.map((b) => {
												const bTone = toneOf(b.remainingPercentage);
												const bReset = formatReset(b.resetTime, now);
												const winLabel =
													b.window.toLowerCase() === "5h"
														? t("win5h")
														: b.window.toLowerCase() === "weekly"
															? t("winWeekly")
															: b.name;
												return (
													<div className={styles.bucket} key={b.id}>
														<div className={styles.metricRow}>
															<span>
																{winLabel} ·{" "}
																{b.disabled ? (
																	<span className={styles.reset}>{t("winDisabled")}</span>
																) : (
																	<span className={styles.pct} data-tone={bTone}>
																		{t("remaining", formatPct(b.remainingPercentage))}
																	</span>
																)}
															</span>
															{!b.disabled && bReset ? <span className={styles.reset}>{t("resetsIn", bReset)}</span> : null}
														</div>
														<div className={styles.bar}>
															{!b.disabled ? (
																<div
																	className={styles.barFill}
																	data-tone={bTone}
																	style={{ width: `${Math.min(100, Math.max(0, b.remainingPercentage))}%` }}
																/>
															) : null}
														</div>
													</div>
												);
											})}
										</div>
									))
								) : data?.agy.status === "error" ? (
									<div className={styles.note}>{t("agyError", data.agy.message ?? "error")}</div>
								) : hold.kind === "failed" ? (
									<div className={styles.note}>{t("loadError", hold.error)}</div>
								) : rpcError ? (
									<div className={styles.note}>{t("loadError", rpcError)}</div>
								) : (
									<div className={styles.note}>{data ? t("agyMissing") : t("ringLoading")}</div>
								)}
							</section>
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
		slot: "footer",
		part: googleQuotaPlugin.id("meter"),
		component: QuotaMeter,
	});
});
