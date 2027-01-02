import { defineFacet, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, useAction, useHeld, useMe, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	type ReviewBackendValue,
	type ReviewerItem,
	type ReviewTriggerValue,
	type SettingsSnapshot,
	type ThinkingLevelValue,
	ToolSupervisorSettingsApi,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./settings.module.css";

const SECTION_NAME = "tool-supervisor";
const NO_PARAMS = {} as const;
const NO_READ = [] as const;
const DEFAULT_TYPESAFE_MODEL = "jev-latest";
const DEFAULT_CLOUDFLARE_MODEL = "clef-flash";
const DEFAULT_OPENAI_MODEL = "gpt-6-luna";

interface ReviewerDraft {
	id: string;
	sourceIndex?: number;
	name: string;
	enabled: boolean;
	trigger: ReviewTriggerValue;
	backend: ReviewBackendValue;
	model: string;
	thinkingLevel: ThinkingLevelValue;
	typesafeModel: string;
	cloudflareModel: string;
	openaiDecisionsModel: string;
	toolsText: string;
	filePatternsText: string;
	rulesFilesText: string;
	condition: string;
}

let draftSeq = 0;
function nextDraftId(): string {
	draftSeq += 1;
	return `rev-${draftSeq}`;
}

function toDraft(item: ReviewerItem): ReviewerDraft {
	return {
		id: nextDraftId(),
		sourceIndex: item.sourceIndex,
		name: item.name,
		enabled: item.enabled,
		trigger: item.trigger,
		backend: item.backend,
		model: item.model ?? "",
		thinkingLevel: item.thinkingLevel ?? "",
		typesafeModel: item.typesafeModel ?? DEFAULT_TYPESAFE_MODEL,
		cloudflareModel: item.cloudflareModel ?? DEFAULT_CLOUDFLARE_MODEL,
		openaiDecisionsModel: item.openaiDecisionsModel ?? DEFAULT_OPENAI_MODEL,
		toolsText: item.tools.join(", "),
		filePatternsText: item.filePatterns.join(", "),
		rulesFilesText: item.rulesFiles.join("\n"),
		condition: item.condition ?? "",
	};
}

function fromDraft(draft: ReviewerDraft): ReviewerItem {
	const tools = draft.toolsText
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	const filePatterns = draft.filePatternsText
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	const rulesFiles = draft.rulesFilesText
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const condition = draft.condition.trim();
	return {
		...(draft.sourceIndex !== undefined ? { sourceIndex: draft.sourceIndex } : {}),
		name: draft.name.trim(),
		enabled: draft.enabled,
		trigger: draft.trigger,
		backend: draft.backend,
		...(draft.backend === "model"
			? {
					model: draft.model.trim(),
					...(draft.thinkingLevel ? { thinkingLevel: draft.thinkingLevel } : {}),
				}
			: {}),
		...(draft.backend === "typesafe" ? { typesafeModel: draft.typesafeModel.trim() || DEFAULT_TYPESAFE_MODEL } : {}),
		...(draft.backend === "cloudflare" ? { cloudflareModel: draft.cloudflareModel || DEFAULT_CLOUDFLARE_MODEL } : {}),
		...(draft.backend === "openai-decisions"
			? { openaiDecisionsModel: draft.openaiDecisionsModel.trim() || DEFAULT_OPENAI_MODEL }
			: {}),
		tools,
		filePatterns,
		rulesFiles,
		...(condition ? { condition } : {}),
	};
}

function parsePositiveInt(text: string): number | undefined {
	const trimmed = text.trim();
	if (!trimmed) return undefined;
	if (!/^\d+$/.test(trimmed)) return Number.NaN;
	const num = Number(trimmed);
	return Number.isSafeInteger(num) && num > 0 ? num : Number.NaN;
}

function PlusGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeWidth="1.75" viewBox="0 0 16 16" width="14">
			<path d="M8 3v10M3 8h10" />
		</svg>
	);
}

function ArrowUpGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" viewBox="0 0 16 16" width="14">
			<path d="M4 10l4-4 4 4" />
		</svg>
	);
}

function ArrowDownGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" viewBox="0 0 16 16" width="14">
			<path d="M4 6l4 4 4-4" />
		</svg>
	);
}

function TrashGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" viewBox="0 0 16 16" width="14">
			<path d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.5 8.5h5l.5-8.5" />
		</svg>
	);
}

function CheckGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 16 16" width="14">
			<path d="M3 8.5l3 3 7-7" />
		</svg>
	);
}

function ChevronRightGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" viewBox="0 0 16 16" width="14">
			<path d="M6 4l4 4-4 4" />
		</svg>
	);
}

function ToggleSwitch({
	checked,
	onChange,
	ariaLabel,
	disabled,
}: {
	readonly checked: boolean;
	readonly onChange: (next: boolean) => void;
	readonly ariaLabel: string;
	readonly disabled?: boolean;
}) {
	return (
		<button
			aria-checked={checked}
			aria-label={ariaLabel}
			className={checked ? `${styles.switch} ${styles.switchOn}` : styles.switch}
			disabled={disabled}
			onClick={() => onChange(!checked)}
			role="switch"
			type="button"
		>
			<span className={styles.switchKnob} />
		</button>
	);
}

function ToolSupervisorSection() {
	const { t } = useMessages(messages);
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	if (me === undefined) {
		return (
			<div className={styles.root} data-zzk-tool-supervisor-settings="">
				<p className={styles.note}>{t("loading")}</p>
			</div>
		);
	}
	if (!isOwner) {
		return (
			<div className={styles.root} data-zzk-tool-supervisor-settings="">
				<div className={styles.alert} role="alert">
					<span>{t("ownerOnly")}</span>
				</div>
			</div>
		);
	}
	return <ToolSupervisorEditor />;
}

function ToolSupervisorEditor() {
	const { t } = useMessages(messages);
	const hold = useHeld(ToolSupervisorSettingsApi, NO_PARAMS, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const runAction = action.run;
	const loadedForRef = useRef<typeof held>(undefined);

	const [snapshot, setSnapshot] = useState<SettingsSnapshot | undefined>();
	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [savedNote, setSavedNote] = useState<string | undefined>();
	const [mode, setMode] = useState<"structured" | "json">("structured");
	const [modelReloadKey, setModelReloadKey] = useState(0);

	// Form state
	const [enabled, setEnabled] = useState(false);
	const [timeoutText, setTimeoutText] = useState("10");
	const [maxOutputText, setMaxOutputText] = useState("");
	const [maxContextText, setMaxContextText] = useState("50000");
	const [maxRuleLinesText, setMaxRuleLinesText] = useState("100");
	const [typesafeEndpoint, setTypesafeEndpoint] = useState("");
	const [newApiKey, setNewApiKey] = useState("");
	const [clearApiKey, setClearApiKey] = useState(false);
	const [cfBaseUrl, setCfBaseUrl] = useState("");
	const [cfAccountId, setCfAccountId] = useState("");
	const [cfAccountIdEnv, setCfAccountIdEnv] = useState("");
	const [cfTokenEnv, setCfTokenEnv] = useState("");
	const [oaiBaseUrl, setOaiBaseUrl] = useState("");
	const [oaiApiKeyEnv, setOaiApiKeyEnv] = useState("");
	const [openBackends, setOpenBackends] = useState<Record<"typesafe" | "cloudflare" | "openai-decisions", boolean>>({
		typesafe: true,
		cloudflare: false,
		"openai-decisions": false,
	});
	const [reviewers, setReviewers] = useState<ReviewerDraft[]>([]);
	const [rawJson, setRawJson] = useState("");

	const applySnapshot = useCallback((data: SettingsSnapshot) => {
		setSnapshot(data);
		setEnabled(data.enabled);
		setTimeoutText(String(data.timeoutSeconds));
		setMaxOutputText(data.maxOutputChars !== undefined ? String(data.maxOutputChars) : "");
		setMaxContextText(data.maxFileContextChars !== undefined ? String(data.maxFileContextChars) : "");
		setMaxRuleLinesText(String(data.maxRuleLines));
		setTypesafeEndpoint(data.typesafe.endpoint);
		setCfBaseUrl(data.cloudflare.baseUrl ?? "");
		setCfAccountId(data.cloudflare.accountId ?? "");
		setCfAccountIdEnv(data.cloudflare.accountIdEnv ?? "");
		setCfTokenEnv(data.cloudflare.tokenEnv ?? "");
		setOaiBaseUrl(data.openaiDecisions.baseUrl ?? "");
		setOaiApiKeyEnv(data.openaiDecisions.apiKeyEnv ?? "");
		const hasCf =
			Boolean(data.cloudflare.baseUrl || data.cloudflare.accountId || data.cloudflare.accountIdEnv || data.cloudflare.tokenEnv) ||
			data.reviewers.some((r) => r.backend === "cloudflare");
		const hasOai =
			Boolean(data.openaiDecisions.baseUrl || data.openaiDecisions.apiKeyEnv) ||
			data.reviewers.some((r) => r.backend === "openai-decisions");
		const hasTs =
			Boolean(data.typesafe.apiKeySet || data.typesafe.endpoint) ||
			data.reviewers.some((r) => r.backend === "typesafe");
		setOpenBackends((prev) => ({
			typesafe: prev.typesafe || hasTs,
			cloudflare: prev.cloudflare || hasCf,
			"openai-decisions": prev["openai-decisions"] || hasOai,
		}));
		setReviewers(data.reviewers.map(toDraft));
		setRawJson(data.rawJson);
		// Always reset write-only key fields after load/save.
		setNewApiKey("");
		setClearApiKey(false);
	}, []);

	const load = useCallback(async () => {
		if (!held) return;
		setLoading(true);
		setError(undefined);
		setSavedNote(undefined);
		try {
			const result = await runAction((ctx) => held.plain.load({}, ctx));
			if (result.kind === "done") {
				applySnapshot(result.value);
				if (result.value.parseError) setMode("json");
			} else if (result.kind === "failed") {
				setError(t("loadFailed", result.error || "unknown error"));
			}
		} catch (err) {
			setError(t("loadFailed", err instanceof Error ? err.message : String(err)));
		} finally {
			setLoading(false);
		}
	}, [held, runAction, applySnapshot, t]);

	useEffect(() => {
		if (!held || loadedForRef.current === held) return;
		loadedForRef.current = held;
		void load();
	}, [held, load]);

	const handleSave = useCallback(async () => {
		if (!held) return;
		setError(undefined);
		setSavedNote(undefined);

		const trimmedKey = newApiKey.trim();
		if (mode === "json") {
			setSaving(true);
			try {
				const result = await action.run((ctx) =>
					held.plain.save(
						{
							mode: "json",
							rawJson,
							...(trimmedKey ? { newApiKey: trimmedKey } : {}),
							...(clearApiKey ? { clearApiKey: true } : {}),
						},
						ctx,
					),
				);
				if (result.kind === "done") {
					if (result.value.ok && result.value.snapshot) {
						applySnapshot(result.value.snapshot);
						setSavedNote(t("saved"));
					} else {
						setError(t("saveFailed", result.value.error ?? "unknown error"));
					}
				} else if (result.kind === "failed") {
					setError(t("saveFailed", result.error || "unknown error"));
				}
			} catch (err) {
				setError(t("saveFailed", err instanceof Error ? err.message : String(err)));
			} finally {
				setSaving(false);
			}
			return;
		}

		if (snapshot?.parseError) {
			setError(t("corruptBlocked"));
			return;
		}
		const timeoutSeconds = parsePositiveInt(timeoutText);
		if (timeoutSeconds === undefined || Number.isNaN(timeoutSeconds)) {
			setError(t("invalidNumber", t("timeoutSeconds")));
			return;
		}
		const maxRuleLines = parsePositiveInt(maxRuleLinesText);
		if (maxRuleLines === undefined || Number.isNaN(maxRuleLines)) {
			setError(t("invalidNumber", t("maxRuleLines")));
			return;
		}
		const maxOutputChars = parsePositiveInt(maxOutputText);
		if (Number.isNaN(maxOutputChars)) {
			setError(t("invalidNumber", t("maxOutputChars")));
			return;
		}
		const maxFileContextChars = parsePositiveInt(maxContextText);
		if (Number.isNaN(maxFileContextChars)) {
			setError(t("invalidNumber", t("maxFileContextChars")));
			return;
		}

		setSaving(true);
		try {
			const result = await action.run((ctx) =>
				held.plain.save(
					{
						mode: "structured",
						enabled,
						timeoutSeconds,
						...(maxOutputChars !== undefined ? { maxOutputChars } : {}),
						...(maxFileContextChars !== undefined ? { maxFileContextChars } : {}),
						maxRuleLines,
						typesafeEndpoint: typesafeEndpoint.trim(),
						cloudflare: {
							baseUrl: cfBaseUrl.trim(),
							accountId: cfAccountId.trim(),
							accountIdEnv: cfAccountIdEnv.trim(),
							tokenEnv: cfTokenEnv.trim(),
						},
						openaiDecisions: {
							baseUrl: oaiBaseUrl.trim(),
							apiKeyEnv: oaiApiKeyEnv.trim(),
						},
						reviewers: reviewers.map(fromDraft),
						...(trimmedKey ? { newApiKey: trimmedKey } : {}),
						...(clearApiKey ? { clearApiKey: true } : {}),
					},
					ctx,
				),
			);
			if (result.kind === "done") {
				if (result.value.ok && result.value.snapshot) {
					applySnapshot(result.value.snapshot);
					setSavedNote(t("saved"));
				} else {
					setError(t("saveFailed", result.value.error ?? "unknown error"));
				}
			} else if (result.kind === "failed") {
				setError(t("saveFailed", result.error || "unknown error"));
			}
		} catch (err) {
			setError(t("saveFailed", err instanceof Error ? err.message : String(err)));
		} finally {
			setSaving(false);
		}
	}, [
		held,
		action,
		mode,
		rawJson,
		newApiKey,
		clearApiKey,
		snapshot,
		enabled,
		timeoutText,
		maxOutputText,
		maxContextText,
		maxRuleLinesText,
		typesafeEndpoint,
		cfBaseUrl,
		cfAccountId,
		cfAccountIdEnv,
		cfTokenEnv,
		oaiBaseUrl,
		oaiApiKeyEnv,
		reviewers,
		applySnapshot,
		t,
	]);

	const updateReviewer = (id: string, patch: Partial<ReviewerDraft>) => {
		setReviewers((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
	};

	const moveReviewer = (index: number, delta: -1 | 1) => {
		setReviewers((prev) => {
			const nextIndex = index + delta;
			if (nextIndex < 0 || nextIndex >= prev.length) return prev;
			const copy = [...prev];
			const [moved] = copy.splice(index, 1);
			copy.splice(nextIndex, 0, moved);
			return copy;
		});
	};

	const deleteReviewer = (id: string) => {
		setReviewers((prev) => prev.filter((item) => item.id !== id));
	};

	const addReviewer = () => {
		setReviewers((prev) => [
			...prev,
			{
				id: nextDraftId(),
				name: `reviewer-${prev.length + 1}`,
				enabled: true,
				trigger: "after",
				backend: "model",
				model: "",
				thinkingLevel: "",
				typesafeModel: DEFAULT_TYPESAFE_MODEL,
				cloudflareModel: DEFAULT_CLOUDFLARE_MODEL,
				openaiDecisionsModel: DEFAULT_OPENAI_MODEL,
				toolsText: "edit, write",
				filePatternsText: "",
				rulesFilesText: "",
				condition: "",
			},
		]);
	};

	if (hold.kind === "unavailable") {
		return (
			<div className={styles.root} data-zzk-tool-supervisor-settings="">
				<div className={styles.alert} role="alert">
					<span>{t("ownerOnly")}</span>
				</div>
			</div>
		);
	}

	if (hold.kind === "failed") {
		return (
			<div className={styles.root} data-zzk-tool-supervisor-settings="">
				<div className={styles.alert} role="alert">
					<span>{t("ownerOnly")}</span>
					<span className={styles.note}>{hold.error}</span>
				</div>
			</div>
		);
	}

	const keyHint = snapshot?.typesafe.apiKeySet
		? snapshot.typesafe.apiKeyLast4
			? t("apiKeyConfiguredLast4", snapshot.typesafe.apiKeyLast4)
			: t("apiKeyConfigured")
		: t("apiKeyMissing");

	const keySection = (
		<div className={styles.field}>
			<label className={styles.label} htmlFor="zzk-ts-api-key">
				{t("apiKeyLabel")}
			</label>
			<div className={styles.keyRow}>
				<div className={styles.keyInputWrap}>
					<input
						autoComplete="new-password"
						className={styles.input}
						data-zzk-api-key-input=""
						disabled={clearApiKey || loading || saving}
						id="zzk-ts-api-key"
						onChange={(e) => {
							setNewApiKey(e.target.value);
							if (clearApiKey && e.target.value) setClearApiKey(false);
						}}
						placeholder={keyHint}
						spellCheck={false}
						type="password"
						value={newApiKey}
					/>
				</div>
				{snapshot?.typesafe.apiKeySet ? (
					<button
						className={clearApiKey ? styles.btnGhost : styles.btnDanger}
						disabled={loading || saving}
						onClick={() => {
							const next = !clearApiKey;
							setClearApiKey(next);
							if (next) setNewApiKey("");
						}}
						type="button"
					>
						{clearApiKey ? t("undoClearApiKey") : t("clearApiKey")}
					</button>
				) : null}
			</div>
			<p className={styles.note}>{clearApiKey ? t("clearApiKeyPending") : keyHint}</p>
		</div>
	);

	const tsCount = reviewers.filter((r) => r.backend === "typesafe").length;
	const cfCount = reviewers.filter((r) => r.backend === "cloudflare").length;
	const oaiCount = reviewers.filter((r) => r.backend === "openai-decisions").length;
	const cfConfigured = Boolean(cfBaseUrl.trim() || cfAccountId.trim() || cfAccountIdEnv.trim() || cfTokenEnv.trim());
	const oaiConfigured = Boolean(oaiBaseUrl.trim() || oaiApiKeyEnv.trim());

	return (
		<div className={styles.root} data-zzk-tool-supervisor-settings="">
			<div className={styles.topBar}>
				<div className={styles.topMeta}>
					<p className={styles.subtitle}>{t("subtitle")}</p>
					{snapshot ? (
						<div className={styles.pathRow}>
							<code className={styles.pathCode}>{snapshot.path}</code>
							{snapshot.isLegacy ? <span className={styles.badge}>{t("legacyBadge")}</span> : null}
							{!snapshot.exists ? <span className={`${styles.badge} ${styles.badgeNeutral}`}>{t("missingBadge")}</span> : null}
						</div>
					) : null}
				</div>
				<div className={styles.topActions}>
					<button
						className={mode === "json" ? `${styles.btnGhost} ${styles.btnActive}` : styles.btnGhost}
						disabled={loading || saving}
						onClick={() => setMode((prev) => (prev === "structured" ? "json" : "structured"))}
						type="button"
					>
						{mode === "structured" ? t("modeJson") : t("modeForm")}
					</button>
					<button
						className={styles.btnGhost}
						disabled={!held || loading || saving}
						onClick={() => void load()}
						type="button"
					>
						{t("reload")}
					</button>
					<button
						className={styles.btnPrimary}
						disabled={!held || loading || saving}
						onClick={() => void handleSave()}
						type="button"
					>
						{saving ? t("saving") : t("save")}
					</button>
				</div>
			</div>

			{error ? (
				<div className={styles.alert} role="alert">
					{error}
				</div>
			) : null}

			{savedNote ? (
				<div className={styles.statusBanner} role="status">
					<CheckGlyph />
					<span>{savedNote}</span>
				</div>
			) : null}

			{snapshot && snapshot.warnings.length > 0 ? (
				<div className={styles.warningBanner} role="alert">
					{snapshot.warnings.map((w, i) => (
						<div key={`${i}-${w}`}>{w}</div>
					))}
				</div>
			) : null}

			{loading && !snapshot ? (
				<div className={styles.card}>
					<p className={styles.note}>{t("loading")}</p>
				</div>
			) : null}

			{mode === "structured" ? (
				<>
					<section className={styles.card}>
						<h3 className={styles.cardTitle}>{t("globalTitle")}</h3>
						<div className={styles.switchRow}>
							<div className={styles.switchMeta}>
								<span className={styles.switchLabel}>{t("enabledLabel")}</span>
								<span className={styles.note}>{t("enabledHint")}</span>
							</div>
							<ToggleSwitch
								ariaLabel={t("enabledLabel")}
								checked={enabled}
								disabled={saving}
								onChange={setEnabled}
							/>
						</div>
						<div className={styles.grid2}>
							<div className={styles.field}>
								<label className={styles.label} htmlFor="zzk-ts-timeout">
									{t("timeoutSeconds")}
								</label>
								<input
									className={`${styles.input} ${styles.numInput}`}
									id="zzk-ts-timeout"
									inputMode="numeric"
									min={1}
									onChange={(e) => setTimeoutText(e.target.value)}
									type="number"
									value={timeoutText}
								/>
							</div>
							<div className={styles.field}>
								<label className={styles.label} htmlFor="zzk-ts-max-rule-lines">
									{t("maxRuleLines")}
								</label>
								<input
									className={`${styles.input} ${styles.numInput}`}
									id="zzk-ts-max-rule-lines"
									inputMode="numeric"
									min={1}
									onChange={(e) => setMaxRuleLinesText(e.target.value)}
									type="number"
									value={maxRuleLinesText}
								/>
							</div>
							<div className={styles.field}>
								<label className={styles.label} htmlFor="zzk-ts-max-output">
									{t("maxOutputChars")}
								</label>
								<input
									className={`${styles.input} ${styles.numInput}`}
									id="zzk-ts-max-output"
									inputMode="numeric"
									min={1}
									onChange={(e) => setMaxOutputText(e.target.value)}
									placeholder={t("maxOutputCharsPlaceholder")}
									type="number"
									value={maxOutputText}
								/>
							</div>
							<div className={styles.field}>
								<label className={styles.label} htmlFor="zzk-ts-max-context">
									{t("maxFileContextChars")}
								</label>
								<input
									className={`${styles.input} ${styles.numInput}`}
									id="zzk-ts-max-context"
									inputMode="numeric"
									min={1}
									onChange={(e) => setMaxContextText(e.target.value)}
									placeholder="50000"
									type="number"
									value={maxContextText}
								/>
							</div>
						</div>
					</section>

					<section className={styles.card}>
						<div className={styles.cardHead}>
							<div>
								<h3 className={styles.cardTitle}>{t("backendsTitle")}</h3>
								<p className={styles.note}>{t("backendsHint")}</p>
							</div>
						</div>
						<div className={styles.providerStack}>
							<details
								className={styles.providerDetails}
								data-zzk-provider="typesafe"
								onToggle={(e) => {
									const isOpen = (e.currentTarget as HTMLDetailsElement).open;
									setOpenBackends((prev) => ({ ...prev, typesafe: isOpen }));
								}}
								open={openBackends.typesafe}
							>
								<summary className={styles.providerSummary}>
									<span className={styles.providerSummaryLeft}>
										<span className={styles.providerChevron}>
											<ChevronRightGlyph />
										</span>
										<span>{t("typesafeTitle")}</span>
									</span>
									<span className={styles.providerSummaryBadges}>
										{tsCount > 0 ? <span className={`${styles.badge} ${styles.badgeNeutral}`}>{t("backendInUseBadge", tsCount)}</span> : null}
										{snapshot?.typesafe.apiKeySet ? (
											<span className={`${styles.badge} ${styles.badgeOk}`}>
												{snapshot.typesafe.apiKeyLast4
													? `••••${snapshot.typesafe.apiKeyLast4}`
													: t("apiKeyConfigured")}
											</span>
										) : (
											<span className={`${styles.badge} ${styles.badgeNeutral}`}>{t("backendUnconfiguredBadge")}</span>
										)}
									</span>
								</summary>
								<div className={styles.providerBody}>
									<div className={styles.field}>
										<label className={styles.label} htmlFor="zzk-ts-endpoint">
											{t("typesafeEndpoint")}
										</label>
										<input
											className={styles.input}
											id="zzk-ts-endpoint"
											onChange={(e) => setTypesafeEndpoint(e.target.value)}
											placeholder={t("typesafeEndpointPlaceholder")}
											spellCheck={false}
											type="url"
											value={typesafeEndpoint}
										/>
									</div>
									{keySection}
									<p className={styles.note}>{t("secretNote")}</p>
								</div>
							</details>

							<details
								className={styles.providerDetails}
								data-zzk-provider="cloudflare"
								onToggle={(e) => {
									const isOpen = (e.currentTarget as HTMLDetailsElement).open;
									setOpenBackends((prev) => ({ ...prev, cloudflare: isOpen }));
								}}
								open={openBackends.cloudflare}
							>
								<summary className={styles.providerSummary}>
									<span className={styles.providerSummaryLeft}>
										<span className={styles.providerChevron}>
											<ChevronRightGlyph />
										</span>
										<span>{t("cloudflareTitle")}</span>
									</span>
									<span className={styles.providerSummaryBadges}>
										{cfCount > 0 ? <span className={`${styles.badge} ${styles.badgeNeutral}`}>{t("backendInUseBadge", cfCount)}</span> : null}
										<span className={cfConfigured ? `${styles.badge} ${styles.badgeOk}` : `${styles.badge} ${styles.badgeNeutral}`}>
											{cfConfigured ? t("backendConfiguredBadge") : t("backendUnconfiguredBadge")}
										</span>
									</span>
								</summary>
								<div className={styles.providerBody}>
									<div className={styles.grid2}>
										<div className={styles.field}>
											<label className={styles.label} htmlFor="zzk-cf-base-url">
												{t("cloudflareBaseUrl")}
											</label>
											<input
												className={styles.input}
												id="zzk-cf-base-url"
												onChange={(e) => setCfBaseUrl(e.target.value)}
												placeholder={t("cloudflareBaseUrlPlaceholder")}
												spellCheck={false}
												type="url"
												value={cfBaseUrl}
											/>
										</div>
										<div className={styles.field}>
											<label className={styles.label} htmlFor="zzk-cf-account-id">
												{t("cloudflareAccountId")}
											</label>
											<input
												className={styles.input}
												id="zzk-cf-account-id"
												onChange={(e) => setCfAccountId(e.target.value)}
												placeholder={t("cloudflareAccountIdPlaceholder")}
												spellCheck={false}
												type="text"
												value={cfAccountId}
											/>
										</div>
										<div className={styles.field}>
											<label className={styles.label} htmlFor="zzk-cf-account-id-env">
												{t("cloudflareAccountIdEnv")}
											</label>
											<input
												className={styles.input}
												id="zzk-cf-account-id-env"
												onChange={(e) => setCfAccountIdEnv(e.target.value)}
												placeholder={t("cloudflareAccountIdEnvPlaceholder")}
												spellCheck={false}
												type="text"
												value={cfAccountIdEnv}
											/>
										</div>
										<div className={styles.field}>
											<label className={styles.label} htmlFor="zzk-cf-token-env">
												{t("cloudflareTokenEnv")}
											</label>
											<input
												className={styles.input}
												id="zzk-cf-token-env"
												onChange={(e) => setCfTokenEnv(e.target.value)}
												placeholder={t("cloudflareTokenEnvPlaceholder")}
												spellCheck={false}
												type="text"
												value={cfTokenEnv}
											/>
										</div>
									</div>
									<p className={styles.note}>{t("cloudflareNote")}</p>
								</div>
							</details>

							<details
								className={styles.providerDetails}
								data-zzk-provider="openai-decisions"
								onToggle={(e) => {
									const isOpen = (e.currentTarget as HTMLDetailsElement).open;
									setOpenBackends((prev) => ({ ...prev, "openai-decisions": isOpen }));
								}}
								open={openBackends["openai-decisions"]}
							>
								<summary className={styles.providerSummary}>
									<span className={styles.providerSummaryLeft}>
										<span className={styles.providerChevron}>
											<ChevronRightGlyph />
										</span>
										<span>{t("openaiDecisionsTitle")}</span>
									</span>
									<span className={styles.providerSummaryBadges}>
										{oaiCount > 0 ? <span className={`${styles.badge} ${styles.badgeNeutral}`}>{t("backendInUseBadge", oaiCount)}</span> : null}
										<span className={oaiConfigured ? `${styles.badge} ${styles.badgeOk}` : `${styles.badge} ${styles.badgeNeutral}`}>
											{oaiConfigured ? t("backendConfiguredBadge") : t("backendUnconfiguredBadge")}
										</span>
									</span>
								</summary>
								<div className={styles.providerBody}>
									<div className={styles.grid2}>
										<div className={styles.field}>
											<label className={styles.label} htmlFor="zzk-oai-base-url">
												{t("openaiDecisionsBaseUrl")}
											</label>
											<input
												className={styles.input}
												id="zzk-oai-base-url"
												onChange={(e) => setOaiBaseUrl(e.target.value)}
												placeholder={t("openaiDecisionsBaseUrlPlaceholder")}
												spellCheck={false}
												type="url"
												value={oaiBaseUrl}
											/>
										</div>
										<div className={styles.field}>
											<label className={styles.label} htmlFor="zzk-oai-api-key-env">
												{t("openaiDecisionsApiKeyEnv")}
											</label>
											<input
												className={styles.input}
												id="zzk-oai-api-key-env"
												onChange={(e) => setOaiApiKeyEnv(e.target.value)}
												placeholder={t("openaiDecisionsApiKeyEnvPlaceholder")}
												spellCheck={false}
												type="text"
												value={oaiApiKeyEnv}
											/>
										</div>
									</div>
									<p className={styles.note}>{t("openaiDecisionsNote")}</p>
								</div>
							</details>
						</div>
					</section>

					<section className={styles.card}>
						<div className={styles.cardHead}>
							<div>
								<h3 className={styles.cardTitle}>{t("reviewersTitle")}</h3>
								<span className={styles.cardSubtle}>{t("reviewersCount", reviewers.length)}</span>
							</div>
							<button className={styles.btnGhost} disabled={saving} onClick={addReviewer} type="button">
								<PlusGlyph />
								<span>{t("addReviewer")}</span>
							</button>
						</div>

						{reviewers.length === 0 ? (
							<div className={styles.empty}>{t("emptyReviewers")}</div>
						) : (
							<div className={styles.reviewerList}>
								{reviewers.map((rev, index) => (
									<div className={styles.reviewerCard} data-zzk-reviewer-card="" key={rev.id}>
										<div className={styles.reviewerHead}>
											<span className={styles.indexPill}>#{index + 1}</span>
											<div className={styles.reviewerNameWrap}>
												<input
													aria-label={t("reviewerName")}
													className={styles.input}
													onChange={(e) => updateReviewer(rev.id, { name: e.target.value })}
													placeholder={t("reviewerName")}
													type="text"
													value={rev.name}
												/>
											</div>
											<div className={styles.reviewerControls}>
												<ToggleSwitch
													ariaLabel={t("reviewerEnabled")}
													checked={rev.enabled}
													disabled={saving}
													onChange={(next) => updateReviewer(rev.id, { enabled: next })}
												/>
												<button
													aria-label={t("moveUp")}
													className={styles.iconBtn}
													disabled={index === 0 || saving}
													onClick={() => moveReviewer(index, -1)}
													title={t("moveUp")}
													type="button"
												>
													<ArrowUpGlyph />
												</button>
												<button
													aria-label={t("moveDown")}
													className={styles.iconBtn}
													disabled={index === reviewers.length - 1 || saving}
													onClick={() => moveReviewer(index, 1)}
													title={t("moveDown")}
													type="button"
												>
													<ArrowDownGlyph />
												</button>
												<button
													aria-label={t("deleteReviewer")}
													className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
													disabled={saving}
													onClick={() => deleteReviewer(rev.id)}
													title={t("deleteReviewer")}
													type="button"
												>
													<TrashGlyph />
												</button>
											</div>
										</div>

										<div className={styles.grid3}>
											<div className={styles.field}>
												<label className={styles.label} htmlFor={`${rev.id}-trigger`}>
													{t("triggerLabel")}
												</label>
												<select
													className={styles.select}
													id={`${rev.id}-trigger`}
													onChange={(e) =>
														updateReviewer(rev.id, {
															trigger: e.target.value as ReviewTriggerValue,
														})
													}
													value={rev.trigger}
												>
													<option value="before">{t("triggerBefore")}</option>
													<option value="after">{t("triggerAfter")}</option>
												</select>
											</div>
											<div className={styles.field}>
												<label className={styles.label} htmlFor={`${rev.id}-backend`}>
													{t("backendLabel")}
												</label>
												<select
													className={styles.select}
													id={`${rev.id}-backend`}
													onChange={(e) =>
														updateReviewer(rev.id, {
															backend: e.target.value as ReviewBackendValue,
														})
													}
													value={rev.backend}
												>
													<option value="model">{t("backendModel")}</option>
													<option value="typesafe">{t("backendTypeSafe")}</option>
													<option value="cloudflare">{t("backendCloudflare")}</option>
													<option value="openai-decisions">{t("backendOpenAi")}</option>
												</select>
											</div>
											<div className={styles.field}>
												{rev.backend === "model" ? (
													<ModelAndThinkingFields
														key={`${rev.id}-${modelReloadKey}`}
														disabled={saving}
														modelId={`${rev.id}-model`}
														modelValue={rev.model}
														onModelChange={(model) => updateReviewer(rev.id, { model })}
														onReload={() => setModelReloadKey((prev) => prev + 1)}
														onThinkingChange={(thinkingLevel) => updateReviewer(rev.id, { thinkingLevel })}
														thinkingId={`${rev.id}-thinking`}
														thinkingValue={rev.thinkingLevel}
													/>
												) : rev.backend === "typesafe" ? (
													<>
														<label className={styles.label} htmlFor={`${rev.id}-ts-model`}>
															{t("typesafeModelField")}
														</label>
														<input
															className={styles.input}
															id={`${rev.id}-ts-model`}
															onChange={(e) =>
																updateReviewer(rev.id, { typesafeModel: e.target.value })
															}
															placeholder={DEFAULT_TYPESAFE_MODEL}
															spellCheck={false}
															type="text"
															value={rev.typesafeModel}
														/>
													</>
												) : rev.backend === "cloudflare" ? (
													<>
														<label className={styles.label} htmlFor={`${rev.id}-cf-model`}>
															{t("cloudflareModelField")}
														</label>
														<select
															className={styles.select}
															id={`${rev.id}-cf-model`}
															onChange={(e) =>
																updateReviewer(rev.id, { cloudflareModel: e.target.value })
															}
															value={rev.cloudflareModel}
														>
															<option value="clef-flash">clef-flash</option>
															<option value="clef">clef</option>
														</select>
													</>
												) : (
													<>
														<label className={styles.label} htmlFor={`${rev.id}-oai-model`}>
															{t("openaiModelField")}
														</label>
														<input
															className={styles.input}
															id={`${rev.id}-oai-model`}
															onChange={(e) =>
																updateReviewer(rev.id, { openaiDecisionsModel: e.target.value })
															}
															placeholder={DEFAULT_OPENAI_MODEL}
															spellCheck={false}
															type="text"
															value={rev.openaiDecisionsModel}
														/>
													</>
												)}
											</div>
										</div>

										<div className={styles.grid2}>
											<div className={styles.field}>
												<label className={styles.label} htmlFor={`${rev.id}-tools`}>
													{t("toolsLabel")}
												</label>
												<input
													className={styles.input}
													id={`${rev.id}-tools`}
													onChange={(e) => updateReviewer(rev.id, { toolsText: e.target.value })}
													placeholder="edit, write"
													spellCheck={false}
													type="text"
													value={rev.toolsText}
												/>
											</div>
											<div className={styles.field}>
												<label className={styles.label} htmlFor={`${rev.id}-patterns`}>
													{t("filePatternsLabel")}
												</label>
												<input
													className={styles.input}
													id={`${rev.id}-patterns`}
													onChange={(e) =>
														updateReviewer(rev.id, { filePatternsText: e.target.value })
													}
													placeholder={t("filePatternsPlaceholder")}
													spellCheck={false}
													type="text"
													value={rev.filePatternsText}
												/>
											</div>
										</div>

										<div className={styles.field}>
											<label className={styles.label} htmlFor={`${rev.id}-rules`}>
												{t("rulesFilesLabel")}
											</label>
											<textarea
												className={styles.textarea}
												id={`${rev.id}-rules`}
												onChange={(e) => updateReviewer(rev.id, { rulesFilesText: e.target.value })}
												placeholder={t("rulesFilesPlaceholder")}
												spellCheck={false}
												value={rev.rulesFilesText}
											/>
										</div>

										<div className={styles.field}>
											<label className={styles.label} htmlFor={`${rev.id}-condition`}>
												{t("conditionLabel")}
											</label>
											<input
												className={styles.input}
												id={`${rev.id}-condition`}
												onChange={(e) => updateReviewer(rev.id, { condition: e.target.value })}
												placeholder={t("conditionPlaceholder")}
												spellCheck={false}
												type="text"
												value={rev.condition}
											/>
										</div>
									</div>
								))}
							</div>
						)}
					</section>
				</>
			) : (
				<section className={styles.card}>
					<h3 className={styles.cardTitle}>{t("jsonTitle")}</h3>
					<div className={styles.warningBanner}>{t("jsonNote")}</div>
					{keySection}
					<textarea
						aria-label={t("jsonTitle")}
						className={styles.jsonArea}
						data-zzk-raw-json=""
						onChange={(e) => setRawJson(e.target.value)}
						placeholder={t("jsonPlaceholder")}
						spellCheck={false}
						value={rawJson}
					/>
				</section>
			)}

			<p className={styles.footerNote}>
				{t("preserveHint")} {t("footerNote")}
			</p>
		</div>
	);
}

const ALL_THINKING_LEVELS: readonly Exclude<ThinkingLevelValue, "">[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

function thinkingLabelFor(
	t: ReturnType<typeof useMessages<typeof messages>>["t"],
	level: Exclude<ThinkingLevelValue, "">,
): string {
	switch (level) {
		case "off":
			return t("thinkingOff");
		case "minimal":
			return t("thinkingMinimal");
		case "low":
			return t("thinkingLow");
		case "medium":
			return t("thinkingMedium");
		case "high":
			return t("thinkingHigh");
		case "xhigh":
			return t("thinkingXHigh");
		case "max":
			return t("thinkingMax");
	}
}

function ModelAndThinkingFields({
	modelId,
	modelValue,
	thinkingId,
	thinkingValue,
	disabled,
	onModelChange,
	onThinkingChange,
	onReload,
}: {
	readonly modelId: string;
	readonly modelValue: string;
	readonly thinkingId: string;
	readonly thinkingValue: ThinkingLevelValue;
	readonly disabled: boolean;
	readonly onModelChange: (next: string) => void;
	readonly onThinkingChange: (next: ThinkingLevelValue) => void;
	readonly onReload: () => void;
}) {
	const { t } = useMessages(messages);
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const offered = useSessionModels(root.kind === "ready" ? root.held.data.info.workspace : undefined, "new");
	const models = useMemo(
		() =>
			root.kind === "ready" && offered.kind === "ready"
				? offered.rows
						.flatMap((row) =>
							row.models.map((m) => ({
								value: `${row.provider}/${m.model}`,
								label: `${m.name || m.model} — ${row.name}`,
								thinkingLevels: m.thinkingLevels,
							})),
						)
						.sort((a, b) => a.label.localeCompare(b.label))
				: undefined,
		[offered, root.kind],
	);
	const error =
		root.kind === "failed"
			? root.error
			: root.kind === "unavailable"
				? (root.why ?? t("modelListDenied"))
				: offered.kind === "failed"
					? offered.error
					: offered.kind === "unavailable"
						? (offered.why ?? t("modelListDenied"))
						: undefined;
	const trimmed = modelValue.trim();
	const selectedModel = models?.find((m) => m.value === trimmed);
	const availableLevels = useMemo<readonly Exclude<ThinkingLevelValue, "">[]>(() => {
		if (!selectedModel || !selectedModel.thinkingLevels || selectedModel.thinkingLevels.length === 0) {
			return ALL_THINKING_LEVELS;
		}
		const filtered = selectedModel.thinkingLevels.filter((lvl): lvl is Exclude<ThinkingLevelValue, ""> =>
			(ALL_THINKING_LEVELS as readonly string[]).includes(lvl),
		);
		return ["off", ...filtered.filter((lvl) => lvl !== "off")];
	}, [selectedModel]);
	const knownThinking = thinkingValue === "" || availableLevels.includes(thinkingValue);

	return (
		<div className={styles.modelSelectWrap}>
			<label className={styles.label} htmlFor={modelId}>
				{t("modelField")}
			</label>
			<select
				className={styles.select}
				data-zzk-field="model"
				disabled={disabled}
				id={modelId}
				onChange={(event) => onModelChange(event.target.value)}
				value={trimmed}
			>
				<option value="">{t("modelSessionDefault")}</option>
				{!selectedModel && trimmed !== "" ? (
					<option value={trimmed}>{t("modelUnlistedOption", trimmed)}</option>
				) : null}
				{models?.map((m) => (
					<option key={m.value} value={m.value}>
						{m.label}
					</option>
				))}
			</select>
			<div className={styles.modelMetaRow}>
				{error ? (
					<span className={styles.modelError} role="alert">
						{error}
					</span>
				) : (
					<span className={styles.hint}>{models ? t("modelCount", models.length) : t("modelLoading")}</span>
				)}
				<button className={styles.modelReloadBtn} disabled={disabled} onClick={onReload} type="button">
					{t("modelRefresh")}
				</button>
			</div>
			<label className={styles.label} htmlFor={thinkingId}>
				{t("thinkingField")}
			</label>
			<select
				className={styles.select}
				data-zzk-field="thinkingLevel"
				disabled={disabled}
				id={thinkingId}
				onChange={(event) => onThinkingChange(event.target.value as ThinkingLevelValue)}
				value={thinkingValue}
			>
				<option value="">{t("thinkingDefault")}</option>
				{!knownThinking ? (
					<option value={thinkingValue}>{t("thinkingUnlistedOption", thinkingValue)}</option>
				) : null}
				{availableLevels.map((lvl) => (
					<option key={lvl} value={lvl}>
						{thinkingLabelFor(t, lvl)}
					</option>
				))}
			</select>
		</div>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	preferenceSection(self, {
		name: SECTION_NAME,
		title: messages.message("sectionTitle"),
		icon: MonitoringIcon,
		component: ToolSupervisorSection,
	});
});
