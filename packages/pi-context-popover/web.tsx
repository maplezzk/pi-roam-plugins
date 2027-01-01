import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Components, componentOf, createPortal, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ComposerFooterView, type ComposerFooterViewProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { isValidElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "./context.module.css";
import { type ContextBreakdown, ContextBreakdownApi, type PartCategory } from "./contract.ts";
import { messages } from "./messages.ts";

const NO_READ = [] as const;

type FiguresProps = {
	readonly session?: SessionId;
	readonly conversation?: ConversationKey;
	readonly size?: number | null | undefined;
};

const COLOR_CLASS: Record<PartCategory, string> = {
	messages: styles.cMessages,
	system: styles.cSystem,
	systemTools: styles.cSystemTools,
	skills: styles.cSkills,
	rules: styles.cRules,
	subagents: styles.cSubagents,
	plugins: styles.cPlugins,
	mcp: styles.cMcp,
};

function labelOf(cat: PartCategory, t: ReturnType<typeof useMessages<typeof messages>>["t"]): string {
	switch (cat) {
		case "messages":
			return t("catMessages");
		case "system":
			return t("catSystem");
		case "systemTools":
			return t("catSystemTools");
		case "skills":
			return t("catSkills");
		case "rules":
			return t("catRules");
		case "subagents":
			return t("catSubagents");
		case "plugins":
			return t("catPlugins");
		case "mcp":
			return t("catMcp");
	}
}

function fmtTokens(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
	return String(Math.round(n));
}

function fmtCompact(n: number): string {
	if (n >= 1_000_000) return `${Math.round((n / 1_000_000) * 10) / 10}M`;
	if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
	return String(Math.round(n));
}

const RING_R = 6;
const RING_C = 2 * Math.PI * RING_R;

function ContextRing({ ratio, tone }: { readonly ratio: number; readonly tone: "ok" | "warn" | "low" }) {
	const pct = Math.min(1, Math.max(0, ratio));
	const offset = RING_C * (1 - pct);
	return (
		<svg aria-hidden="true" className={styles.ring} viewBox="0 0 16 16">
			<circle className={styles.ringTrack} cx="8" cy="8" fill="none" r={RING_R} strokeWidth="1.8" />
			<circle
				className={styles.ringFill}
				cx="8"
				cy="8"
				data-tone={tone}
				fill="none"
				r={RING_R}
				strokeDasharray={RING_C}
				strokeDashoffset={offset}
				strokeLinecap="round"
				strokeWidth="1.8"
				transform="rotate(-90 8 8)"
			/>
		</svg>
	);
}

function fmtPct(ratio: number): string {
	return `${(Math.max(0, ratio) * 100).toFixed(1)}%`;
}

function RichContextTrigger({
	session,
	conversation,
	size,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly size: number | null | undefined;
}) {
	const { t } = useMessages(messages);
	const params = useMemo(() => ({ session }), [session]);
	const hold = useHeld(ContextBreakdownApi, params, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const readSnapshot = held?.can.read?.snapshot;
	const action = useAction(held);

	const [data, setData] = useState<ContextBreakdown | undefined>();
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | undefined>();
	const [open, setOpen] = useState(false);
	const [pos, setPos] = useState<{ left: number; bottom: number } | undefined>();

	const btnRef = useRef<HTMLButtonElement>(null);
	const popRef = useRef<HTMLDivElement>(null);

	const refresh = useCallback(async () => {
		if (!readSnapshot) return;
		setBusy(true);
		setErr(undefined);
		try {
			const res = await action.run((ctx) => readSnapshot({ conversation }, ctx));
			if (res.kind === "done") setData(res.value);
			else if (res.kind === "failed") setErr(res.error || "failed");
		} catch (e) {
			setErr(e instanceof Error ? e.message : "failed");
		} finally {
			setBusy(false);
		}
	}, [readSnapshot, action, conversation]);

	// Keep the trigger meter fresh on conversation switches, every 15s, and whenever opened
	useEffect(() => {
		if (!readSnapshot) return;
		void refresh();
		const timer = setInterval(() => void refresh(), 15_000);
		return () => clearInterval(timer);
	}, [readSnapshot, conversation, refresh]);

	useEffect(() => {
		if (!open) return;
		void refresh();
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
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open, refresh]);

	useLayoutEffect(() => {
		if (!open || !btnRef.current) return;
		const rect = btnRef.current.getBoundingClientRect();
		const popWidth = 300;
		const left = Math.min(Math.max(12, rect.left), window.innerWidth - popWidth - 12);
		const bottom = Math.max(12, window.innerHeight - rect.top + 8);
		setPos({ left, bottom });
	}, [open]);

	const windowSize = size && size > 0 ? size : undefined;
	const used = data?.usedTokens;
	const share = used !== undefined && windowSize ? Math.min(1, used / windowSize) : 0;
	const tone = share >= 0.95 ? "low" : share >= 0.8 ? "warn" : "ok";
	const ratioLabel = used === undefined ? "--" : windowSize ? fmtPct(used / windowSize) : fmtCompact(used);

	const cacheTotal = data?.cache ? data.cache.read + data.cache.write + data.cache.input : 0;
	const denom = windowSize ?? (used && used > 0 ? used : 1);
	const freeTokens = windowSize && used !== undefined ? Math.max(0, windowSize - used) : undefined;

	return (
		<>
			<button
				aria-expanded={open}
				aria-label={t("title")}
				className={styles.trigger}
				data-zzk-context-trigger=""
				onClick={() => setOpen((v) => !v)}
				ref={btnRef}
				title={
					used !== undefined && windowSize
						? `${t("title")} · ${fmtTokens(used)} / ${fmtTokens(windowSize)}`
						: t("title")
				}
				type="button"
			>
				<ContextRing ratio={share} tone={tone} />
				<span>{ratioLabel}</span>
			</button>
			{open && pos
				? createPortal(
						<div
							className={styles.popover}
							data-zzk-context-popover=""
							ref={popRef}
							style={{ left: pos.left, bottom: pos.bottom }}
						>
							<div className={styles.eyebrow}>{t("title")}</div>
							{err ? (
								<div className={styles.note}>{t("loadFailed", err)}</div>
							) : hold.kind === "failed" ? (
								<div className={styles.note}>{t("loadFailed", hold.error)}</div>
							) : !data && busy ? (
								<div className={styles.note}>{t("loading")}</div>
							) : data ? (
								<>
									<div className={styles.headlineRow}>
										<span className={styles.usedPct}>{t("usedPct", windowSize ? fmtPct(used! / windowSize) : fmtTokens(used!))}</span>
										<span className={styles.totalRatio}>
											{fmtTokens(data.usedTokens)}
											{windowSize ? ` / ${fmtTokens(windowSize)}` : ""}
										</span>
									</div>

									<div className={styles.stackBar}>
										{data.parts.map((part) => {
											const widthPct = (part.tokens / denom) * 100;
											if (widthPct <= 0) return null;
											return (
												<span
													className={`${styles.seg} ${COLOR_CLASS[part.key]}`}
													key={part.key}
													style={{ width: `${Math.max(0.6, widthPct)}%` }}
													title={`${labelOf(part.key, t)}: ${fmtTokens(part.tokens)}`}
												/>
											);
										})}
									</div>

									<div className={styles.list}>
										{data.parts.map((part) => (
											<div className={styles.row} key={part.key}>
												<span className={`${styles.swatch} ${COLOR_CLASS[part.key]}`} />
												<span className={styles.label}>{labelOf(part.key, t)}</span>
												<span className={styles.val}>{fmtTokens(part.tokens)}</span>
												<span className={styles.pct}>{fmtPct(part.tokens / denom)}</span>
											</div>
										))}
										{freeTokens !== undefined ? (
											<div className={styles.row}>
												<span className={`${styles.swatch} ${styles.swatchFree}`} />
												<span className={styles.label}>{t("freeSpace")}</span>
												<span className={styles.val}>{fmtTokens(freeTokens)}</span>
												<span className={styles.pct}>{fmtPct(freeTokens / denom)}</span>
											</div>
										) : null}
									</div>

									{data.cache && cacheTotal > 0 ? (
										<>
											<hr className={styles.divider} />
											<div className={styles.stackBar}>
												{data.cache.read > 0 ? (
													<span
														className={`${styles.seg} ${styles.cCacheRead}`}
														style={{ width: `${(data.cache.read / cacheTotal) * 100}%` }}
													/>
												) : null}
												{data.cache.write > 0 ? (
													<span
														className={`${styles.seg} ${styles.cCacheWrite}`}
														style={{ width: `${(data.cache.write / cacheTotal) * 100}%` }}
													/>
												) : null}
												{data.cache.input > 0 ? (
													<span
														className={`${styles.seg} ${styles.cCacheInput}`}
														style={{ width: `${(data.cache.input / cacheTotal) * 100}%` }}
													/>
												) : null}
											</div>
											<div className={styles.list}>
												<div className={styles.row}>
													<span className={`${styles.dot} ${styles.cCacheRead}`} />
													<span className={styles.label}>{t("cacheRead")}</span>
													<span className={styles.val}>{fmtTokens(data.cache.read)}</span>
													<span className={styles.pct}>{fmtPct(data.cache.read / cacheTotal)}</span>
												</div>
												{data.cache.write > 0 ? (
													<div className={styles.row}>
														<span className={`${styles.dot} ${styles.cCacheWrite}`} />
														<span className={styles.label}>{t("cacheWrite")}</span>
														<span className={styles.val}>{fmtTokens(data.cache.write)}</span>
														<span className={styles.pct}>{fmtPct(data.cache.write / cacheTotal)}</span>
													</div>
												) : null}
												<div className={styles.row}>
													<span className={`${styles.dot} ${styles.cCacheInput}`} />
													<span className={styles.label}>{t("cacheInput")}</span>
													<span className={styles.val}>{fmtTokens(data.cache.input)}</span>
													<span className={styles.pct}>{fmtPct(data.cache.input / cacheTotal)}</span>
												</div>
											</div>
										</>
									) : null}

									<div className={styles.footnote}>{t("estimateNote")}</div>
								</>
							) : (
								<div className={styles.note}>{t("loading")}</div>
							)}
						</div>,
						document.body,
					)
				: null}
		</>
	);
}

function ContextFooterView(props: ComposerFooterViewProps) {
	const { BuiltIn, figures } = props;
	const figProps = isValidElement<FiguresProps>(figures) ? figures.props : undefined;
	const session = figProps?.session;
	const conversation = figProps?.conversation;
	const size = figProps?.size;

	if (!session || !conversation) {
		return <BuiltIn {...props} />;
	}

	return (
		<>
			<div className={styles.pickers} data-zzk-footer-pickers="">
				{props.pickers}
				<RichContextTrigger conversation={conversation} session={session} size={size} />
			</div>
			<div className={styles.details} data-zzk-footer-details="">
				{props.location}
				{figures}
			</div>
		</>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(Components, [componentOf(ComposerFooterView, ContextFooterView, { replaces: true })]);
});
