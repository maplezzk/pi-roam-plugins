import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMe, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { PreferenceSectionProps } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import styles from "./auto-goal-settings.module.css";
import {
	type AutoGoalConfigPayload,
	AutoGoalSettingsApi,
	type AutoGoalSettingsSnapshot,
	type ForcedDecisionValue,
	type ThinkingLevelValue,
} from "./contract.ts";
import { messages } from "./messages.ts";

export const AUTO_GOAL_SECTION = "auto-goal";

const NO_READ = [] as const;
const EMPTY_PARAMS = {} as const;

type EditorMode = "form" | "json";

interface FormDraft {
	enabled: boolean;
	model: string;
	forcedDecision: ForcedDecisionValue;
	maxAutoContinues: string;
	confidenceThreshold: string;
	timeoutSeconds: string;
	judgeMaxTokens: string;
	includeToolTrace: boolean;
	showVerdictNotice: boolean;
	notifyOnStopDecision: boolean;
	maxUserRequestChars: string;
	maxFinalOutputChars: string;
	maxToolTraceEntries: string;
	maxUserAnswerChars: string;
	continueMessageTemplate: string;
}

function configToDraft(config: AutoGoalConfigPayload): FormDraft {
	return {
		enabled: config.enabled,
		model: config.model,
		forcedDecision: config.forcedDecision,
		maxAutoContinues: String(config.maxAutoContinues),
		confidenceThreshold: String(config.confidenceThreshold),
		timeoutSeconds: String(config.timeoutSeconds),
		judgeMaxTokens: String(config.judgeMaxTokens),
		includeToolTrace: config.includeToolTrace,
		showVerdictNotice: config.showVerdictNotice,
		notifyOnStopDecision: config.notifyOnStopDecision,
		maxUserRequestChars: String(config.maxUserRequestChars),
		maxFinalOutputChars: String(config.maxFinalOutputChars),
		maxToolTraceEntries: String(config.maxToolTraceEntries),
		maxUserAnswerChars: String(config.maxUserAnswerChars),
		continueMessageTemplate: config.continueMessageTemplate,
	};
}

function parseFiniteNumber(raw: string, fieldName: string): number {
	const trimmed = raw.trim();
	if (!trimmed) throw new Error(fieldName);
	const value = Number(trimmed);
	if (!Number.isFinite(value)) throw new Error(fieldName);
	return value;
}

function draftToConfig(draft: FormDraft, invalidNumberMsg: (field: string) => string): AutoGoalConfigPayload {
	const num = (raw: string, field: string): number => {
		try {
			return parseFiniteNumber(raw, field);
		} catch {
			throw new Error(invalidNumberMsg(field));
		}
	};
	return {
		enabled: draft.enabled,
		model: draft.model.trim(),
		forcedDecision: draft.forcedDecision,
		maxAutoContinues: num(draft.maxAutoContinues, "maxAutoContinues"),
		confidenceThreshold: num(draft.confidenceThreshold, "confidenceThreshold"),
		timeoutSeconds: num(draft.timeoutSeconds, "timeoutSeconds"),
		judgeMaxTokens: num(draft.judgeMaxTokens, "judgeMaxTokens"),
		includeToolTrace: draft.includeToolTrace,
		showVerdictNotice: draft.showVerdictNotice,
		notifyOnStopDecision: draft.notifyOnStopDecision,
		maxUserRequestChars: num(draft.maxUserRequestChars, "maxUserRequestChars"),
		maxFinalOutputChars: num(draft.maxFinalOutputChars, "maxFinalOutputChars"),
		maxToolTraceEntries: num(draft.maxToolTraceEntries, "maxToolTraceEntries"),
		maxUserAnswerChars: num(draft.maxUserAnswerChars, "maxUserAnswerChars"),
		continueMessageTemplate: draft.continueMessageTemplate,
	};
}

function isForcedDecision(value: unknown): value is ForcedDecisionValue {
	return value === "auto" || value === "continue" || value === "stop";
}

function mergeJsonIntoDraft(rawJson: string, defaults: AutoGoalConfigPayload, fallback: FormDraft): FormDraft {
	const parsed = JSON.parse(rawJson) as unknown;
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("configuration must be an object");
	}
	const record = parsed as Record<string, unknown>;
	const pickBool = (key: keyof AutoGoalConfigPayload, current: boolean, fallbackDefault: boolean): boolean =>
		record[key] === undefined ? fallbackDefault : typeof record[key] === "boolean" ? (record[key] as boolean) : current;
	const pickStr = (key: keyof AutoGoalConfigPayload, current: string, fallbackDefault: string): string =>
		record[key] === undefined ? fallbackDefault : typeof record[key] === "string" ? (record[key] as string) : current;
	const pickNumStr = (key: keyof AutoGoalConfigPayload, current: string, fallbackDefault: number): string =>
		record[key] === undefined
			? String(fallbackDefault)
			: typeof record[key] === "number" && Number.isFinite(record[key])
				? String(record[key])
				: current;
	const legacyShowNotice =
		record.showVerdictNotice === undefined && typeof record.showStatusLine === "boolean"
			? record.showStatusLine
			: undefined;

	return {
		enabled: pickBool("enabled", fallback.enabled, defaults.enabled),
		model: pickStr("model", fallback.model, defaults.model),
		forcedDecision:
			record.forcedDecision === undefined
				? defaults.forcedDecision
				: isForcedDecision(record.forcedDecision)
					? record.forcedDecision
					: fallback.forcedDecision,
		maxAutoContinues: pickNumStr("maxAutoContinues", fallback.maxAutoContinues, defaults.maxAutoContinues),
		confidenceThreshold: pickNumStr("confidenceThreshold", fallback.confidenceThreshold, defaults.confidenceThreshold),
		timeoutSeconds: pickNumStr("timeoutSeconds", fallback.timeoutSeconds, defaults.timeoutSeconds),
		judgeMaxTokens: pickNumStr("judgeMaxTokens", fallback.judgeMaxTokens, defaults.judgeMaxTokens),
		includeToolTrace: pickBool("includeToolTrace", fallback.includeToolTrace, defaults.includeToolTrace),
		showVerdictNotice:
			legacyShowNotice !== undefined
				? legacyShowNotice
				: pickBool("showVerdictNotice", fallback.showVerdictNotice, defaults.showVerdictNotice),
		notifyOnStopDecision: pickBool("notifyOnStopDecision", fallback.notifyOnStopDecision, defaults.notifyOnStopDecision),
		maxUserRequestChars: pickNumStr("maxUserRequestChars", fallback.maxUserRequestChars, defaults.maxUserRequestChars),
		maxFinalOutputChars: pickNumStr("maxFinalOutputChars", fallback.maxFinalOutputChars, defaults.maxFinalOutputChars),
		maxToolTraceEntries: pickNumStr("maxToolTraceEntries", fallback.maxToolTraceEntries, defaults.maxToolTraceEntries),
		maxUserAnswerChars: pickNumStr("maxUserAnswerChars", fallback.maxUserAnswerChars, defaults.maxUserAnswerChars),
		continueMessageTemplate: pickStr(
			"continueMessageTemplate",
			fallback.continueMessageTemplate,
			defaults.continueMessageTemplate,
		),
	};
}

function SwitchRow({
	label,
	description,
	checked,
	onChange,
	badge,
	deprecated,
}: {
	readonly label: string;
	readonly description: string;
	readonly checked: boolean;
	readonly onChange: (next: boolean) => void;
	readonly badge?: string;
	readonly deprecated?: boolean;
}) {
	const labelId = useId();
	const descId = useId();
	return (
		<div className={deprecated ? `${styles.switchRow} ${styles.deprecatedRow}` : styles.switchRow}>
			<div className={styles.labelBlock}>
				<div className={styles.labelRow}>
					<span className={styles.label} id={labelId}>
						{label}
					</span>
					{badge ? <span className={`${styles.badge} ${styles.badgeWarn}`}>{badge}</span> : null}
				</div>
				<p className={styles.desc} id={descId}>
					{description}
				</p>
			</div>
			<button
				aria-checked={checked}
				aria-describedby={descId}
				aria-labelledby={labelId}
				className={styles.switch}
				onClick={() => onChange(!checked)}
				role="switch"
				type="button"
			>
				<span aria-hidden="true" className={styles.switchThumb} />
			</button>
		</div>
	);
}

function NumberField({
	label,
	description,
	value,
	onChange,
	min,
	max,
	step,
	name,
}: {
	readonly label: string;
	readonly description: string;
	readonly value: string;
	readonly onChange: (next: string) => void;
	readonly min: number;
	readonly max?: number;
	readonly step?: number;
	readonly name: string;
}) {
	const id = useId();
	const descId = useId();
	return (
		<div className={styles.field}>
			<label className={styles.label} htmlFor={id}>
				{label}
			</label>
			<input
				aria-describedby={descId}
				className={styles.input}
				data-zzk-field={name}
				id={id}
				inputMode={step !== undefined && step < 1 ? "decimal" : "numeric"}
				max={max}
				min={min}
				onChange={(event) => onChange(event.target.value)}
				step={step ?? 1}
				type="number"
				value={value}
			/>
			<p className={styles.desc} id={descId}>
				{description}
			</p>
		</div>
	);
}

export function AutoGoalSettingsSection(_props: PreferenceSectionProps) {
	const { t } = useMessages(messages);
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;

	const params = useMemo(() => (isOwner ? EMPTY_PARAMS : undefined), [isOwner]);
	const hold = useHeld(AutoGoalSettingsApi, params, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);

	const [snapshot, setSnapshot] = useState<AutoGoalSettingsSnapshot | undefined>();
	const [draft, setDraft] = useState<FormDraft | undefined>();
	const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelValue>("");
	const [jsonText, setJsonText] = useState("");
	const [mode, setMode] = useState<EditorMode>("form");
	const [dirty, setDirty] = useState(false);
	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [notice, setNotice] = useState<{ kind: "saved" | "info"; text: string } | undefined>();

	const autoLoadedFor = useRef<object | undefined>(undefined);

	const applySnapshot = useCallback((next: AutoGoalSettingsSnapshot) => {
		setSnapshot(next);
		setDraft(configToDraft(next.config));
		setThinkingLevel(next.thinkingLevel ?? "");
		setJsonText(next.rawJson);
		setDirty(false);
		setError(next.warning ? t("loadWarningPrefix", next.warning) : undefined);
	}, [t]);

	const loadFromServer = useCallback(async () => {
		if (!held) return;
		setLoading(true);
		setError(undefined);
		setNotice(undefined);
		try {
			const result = await action.run((ctx) => held.plain.load({}, ctx));
			if (result.kind === "done") {
				applySnapshot(result.value);
			} else if (result.kind === "failed") {
				setError(result.error);
			}
		} finally {
			setLoading(false);
		}
	}, [held, action, applySnapshot]);

	useEffect(() => {
		if (!held || autoLoadedFor.current === held) return;
		autoLoadedFor.current = held;
		void loadFromServer();
	}, [held, loadFromServer]);

	const updateDraft = useCallback((patch: Partial<FormDraft>) => {
		setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
		setDirty(true);
		setNotice(undefined);
		setError(undefined);
	}, []);

	const switchMode = useCallback(
		(nextMode: EditorMode) => {
			if (nextMode === mode || !draft || !snapshot) return;
			setError(undefined);
			setNotice(undefined);
			if (nextMode === "json") {
				if (!dirty && snapshot.warning) {
					setMode("json");
					return;
				}
				try {
					const cfg = draftToConfig(draft, (field) => t("invalidNumber", field));
					setJsonText(`${JSON.stringify(cfg, null, 2)}\n`);
					setMode("json");
				} catch (err) {
					setError(err instanceof Error ? err.message : String(err));
				}
				return;
			}
			try {
				const merged = mergeJsonIntoDraft(jsonText, snapshot.defaults, draft);
				setDraft(merged);
				setMode("form");
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				setError(t("invalidJson", detail));
			}
		},
		[mode, draft, snapshot, dirty, jsonText, t],
	);

	const handleResetDefaults = useCallback(() => {
		if (!snapshot) return;
		setDraft(configToDraft(snapshot.defaults));
		setThinkingLevel("");
		setJsonText(`${JSON.stringify(snapshot.defaults, null, 2)}\n`);
		setDirty(true);
		setError(undefined);
		setNotice({ kind: "info", text: t("defaultsLoadedNotice") });
	}, [snapshot, t]);

	const handleSave = useCallback(async () => {
		if (!held || !draft) return;
		setError(undefined);
		setNotice(undefined);

		let payload: { rawJson?: string; config?: AutoGoalConfigPayload; thinkingLevel?: ThinkingLevelValue };
		if (mode === "json") {
			try {
				JSON.parse(jsonText);
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				setError(t("invalidJson", detail));
				return;
			}
			payload = { rawJson: jsonText, thinkingLevel };
		} else {
			if (snapshot?.warning) {
				setError(snapshot.warning);
				return;
			}
			try {
				const config = draftToConfig(draft, (field) => t("invalidNumber", field));
				payload = { config, thinkingLevel };
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
				return;
			}
		}

		setSaving(true);
		try {
			const result = await action.run((ctx) => held.plain.save(payload, ctx));
			if (result.kind === "done") {
				applySnapshot(result.value);
				setNotice({ kind: "saved", text: t("savedNotice") });
			} else if (result.kind === "failed") {
				setError(result.error);
			}
		} finally {
			setSaving(false);
		}
	}, [held, draft, thinkingLevel, mode, jsonText, snapshot, action, applySnapshot, t]);

	const modelInputId = useId();
	const modelDescId = useId();
	const thinkingInputId = useId();
	const thinkingDescId = useId();
	const [modelReloadKey, setModelReloadKey] = useState(0);
	const forcedId = useId();
	const forcedDescId = useId();
	const templateId = useId();
	const templateDescId = useId();
	const jsonId = useId();
	const jsonDescId = useId();

	if (me === undefined) {
		return <div className={styles.placeholderState}>{t("loading")}</div>;
	}

	if (!isOwner || hold.kind === "unavailable") {
		return <div className={styles.placeholderState}>{t("ownerOnly")}</div>;
	}

	if (hold.kind === "failed") {
		return (
			<div className={styles.alert} role="alert">
				{hold.error}
			</div>
		);
	}

	const busy = loading || saving || action.pending;

	return (
		<div className={styles.root} data-zzk-auto-goal-settings="">
			<p className={styles.intro}>{t("sectionSubtitle")}</p>

			<div className={styles.metaCard}>
				<div className={styles.metaRow}>
					<div className={styles.pathGroup}>
						<span className={styles.metaLabel}>{t("configPathLabel")}</span>
						<code className={styles.pathCode}>{snapshot?.configPath ?? "~/.pi/agent/extensions/pi-auto-goal/config.json"}</code>
					</div>
					<div className={styles.badges}>
						{snapshot ? (
							<span className={`${styles.badge} ${snapshot.exists ? styles.badgeOk : styles.badgeNeutral}`}>
								{snapshot.exists ? t("statusExists") : t("statusDefault")}
							</span>
						) : null}
						{dirty ? <span className={`${styles.badge} ${styles.badgeWarn}`}>{t("statusDirty")}</span> : null}
					</div>
				</div>

				<div className={styles.toolbar}>
					<div aria-label={t("sectionTitle")} className={styles.segmented} role="group">
						<button
							aria-pressed={mode === "form"}
							className={mode === "form" ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn}
							data-zzk-mode="form"
							disabled={!draft}
							onClick={() => switchMode("form")}
							type="button"
						>
							{t("modeForm")}
						</button>
						<button
							aria-pressed={mode === "json"}
							className={mode === "json" ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn}
							data-zzk-mode="json"
							disabled={!draft}
							onClick={() => switchMode("json")}
							type="button"
						>
							{t("modeJson")}
						</button>
					</div>

					<div className={styles.actions}>
						<button
							className={styles.btn}
							data-zzk-action="reload"
							disabled={!held || busy}
							onClick={() => void loadFromServer()}
							type="button"
						>
							{t("reload")}
						</button>
						<button
							className={styles.btn}
							data-zzk-action="reset"
							disabled={!snapshot || busy}
							onClick={handleResetDefaults}
							type="button"
						>
							{t("resetDefaults")}
						</button>
						<button
							className={`${styles.btn} ${styles.btnPrimary}`}
							data-zzk-action="save"
							disabled={!held || !draft || busy}
							onClick={() => void handleSave()}
							type="button"
						>
							{saving ? t("saving") : t("save")}
						</button>
					</div>
				</div>
			</div>

			{error ? (
				<div className={styles.alert} data-zzk-error="" role="alert">
					{error}
				</div>
			) : null}

			{notice ? (
				<div
					className={notice.kind === "saved" ? styles.notice : styles.infoBanner}
					data-zzk-notice=""
					role="status"
				>
					{notice.text}
				</div>
			) : null}

			{!draft ? (
				<div className={styles.placeholderState}>{held ? t("loading") : t("notConnected")}</div>
			) : mode === "json" ? (
				<section className={styles.card}>
					<div className={styles.field}>
						<label className={styles.groupTitle} htmlFor={jsonId}>
							{t("jsonEditorLabel")}
						</label>
						<p className={styles.desc} id={jsonDescId}>
							{t("jsonEditorHint")}
						</p>
						<textarea
							aria-describedby={jsonDescId}
							className={`${styles.textarea} ${styles.jsonArea}`}
							data-zzk-json-editor=""
							id={jsonId}
							onChange={(event) => {
								setJsonText(event.target.value);
								setDirty(true);
								setNotice(undefined);
							}}
							spellCheck={false}
							value={jsonText}
						/>
					</div>
				</section>
			) : (
				<>
					<section className={styles.card}>
						<h3 className={styles.groupTitle}>{t("groupGeneral")}</h3>
						<SwitchRow
							checked={draft.enabled}
							description={t("fieldEnabledDesc")}
							label={t("fieldEnabledLabel")}
							onChange={(enabled) => updateDraft({ enabled })}
						/>
						<ModelAndThinkingFields
							key={modelReloadKey}
							disabled={saving}
							modelDescId={modelDescId}
							modelId={modelInputId}
							modelValue={draft.model}
							onModelChange={(model) => updateDraft({ model })}
							onReload={() => setModelReloadKey((prev) => prev + 1)}
							onThinkingChange={(next) => {
								setThinkingLevel(next);
								setDirty(true);
								setNotice(undefined);
								setError(undefined);
							}}
							thinkingDescId={thinkingDescId}
							thinkingId={thinkingInputId}
							thinkingValue={thinkingLevel}
						/>
						<div className={styles.grid}>
							<div className={styles.field}>
								<label className={styles.label} htmlFor={forcedId}>
									{t("fieldForcedDecisionLabel")}
								</label>
								<select
									aria-describedby={forcedDescId}
									className={styles.select}
									data-zzk-field="forcedDecision"
									id={forcedId}
									onChange={(event) => {
										const next = event.target.value;
										if (isForcedDecision(next)) updateDraft({ forcedDecision: next });
									}}
									value={draft.forcedDecision}
								>
									<option value="auto">{t("forcedAuto")}</option>
									<option value="continue">{t("forcedContinue")}</option>
									<option value="stop">{t("forcedStop")}</option>
								</select>
								<p className={styles.desc} id={forcedDescId}>
									{t("fieldForcedDecisionDesc")}
								</p>
							</div>
						</div>
					</section>

					<section className={styles.card}>
						<h3 className={styles.groupTitle}>{t("groupLimits")}</h3>
						<div className={styles.grid}>
							<NumberField
								description={t("fieldMaxAutoContinuesDesc")}
								label={t("fieldMaxAutoContinuesLabel")}
								min={0}
								name="maxAutoContinues"
								onChange={(maxAutoContinues) => updateDraft({ maxAutoContinues })}
								value={draft.maxAutoContinues}
							/>
							<NumberField
								description={t("fieldConfidenceDesc")}
								label={t("fieldConfidenceLabel")}
								max={1}
								min={0}
								name="confidenceThreshold"
								onChange={(confidenceThreshold) => updateDraft({ confidenceThreshold })}
								step={0.05}
								value={draft.confidenceThreshold}
							/>
							<NumberField
								description={t("fieldTimeoutDesc")}
								label={t("fieldTimeoutLabel")}
								max={600}
								min={1}
								name="timeoutSeconds"
								onChange={(timeoutSeconds) => updateDraft({ timeoutSeconds })}
								step={1}
								value={draft.timeoutSeconds}
							/>
							<NumberField
								description={t("fieldJudgeMaxTokensDesc")}
								label={t("fieldJudgeMaxTokensLabel")}
								max={64000}
								min={16}
								name="judgeMaxTokens"
								onChange={(judgeMaxTokens) => updateDraft({ judgeMaxTokens })}
								step={100}
								value={draft.judgeMaxTokens}
							/>
						</div>
					</section>

					<section className={styles.card}>
						<h3 className={styles.groupTitle}>{t("groupContext")}</h3>
						<SwitchRow
							checked={draft.includeToolTrace}
							description={t("fieldIncludeToolTraceDesc")}
							label={t("fieldIncludeToolTraceLabel")}
							onChange={(includeToolTrace) => updateDraft({ includeToolTrace })}
						/>
						<div className={styles.grid}>
							<NumberField
								description={t("fieldMaxUserRequestCharsDesc")}
								label={t("fieldMaxUserRequestCharsLabel")}
								min={1}
								name="maxUserRequestChars"
								onChange={(maxUserRequestChars) => updateDraft({ maxUserRequestChars })}
								step={100}
								value={draft.maxUserRequestChars}
							/>
							<NumberField
								description={t("fieldMaxFinalOutputCharsDesc")}
								label={t("fieldMaxFinalOutputCharsLabel")}
								min={1}
								name="maxFinalOutputChars"
								onChange={(maxFinalOutputChars) => updateDraft({ maxFinalOutputChars })}
								step={100}
								value={draft.maxFinalOutputChars}
							/>
							<NumberField
								description={t("fieldMaxToolTraceEntriesDesc")}
								label={t("fieldMaxToolTraceEntriesLabel")}
								min={0}
								name="maxToolTraceEntries"
								onChange={(maxToolTraceEntries) => updateDraft({ maxToolTraceEntries })}
								step={1}
								value={draft.maxToolTraceEntries}
							/>
							<NumberField
								description={t("fieldMaxUserAnswerCharsDesc")}
								label={t("fieldMaxUserAnswerCharsLabel")}
								min={1}
								name="maxUserAnswerChars"
								onChange={(maxUserAnswerChars) => updateDraft({ maxUserAnswerChars })}
								step={100}
								value={draft.maxUserAnswerChars}
							/>
						</div>
					</section>

					<section className={styles.card}>
						<h3 className={styles.groupTitle}>{t("groupDisplay")}</h3>
						<SwitchRow
							checked={draft.showVerdictNotice}
							description={t("fieldShowVerdictNoticeDesc")}
							label={t("fieldShowVerdictNoticeLabel")}
							onChange={(showVerdictNotice) => updateDraft({ showVerdictNotice })}
						/>
						<div className={styles.field}>
							<label className={styles.label} htmlFor={templateId}>
								{t("fieldContinueTemplateLabel")}
							</label>
							<textarea
								aria-describedby={templateDescId}
								className={styles.textarea}
								data-zzk-field="continueMessageTemplate"
								id={templateId}
								onChange={(event) => updateDraft({ continueMessageTemplate: event.target.value })}
								placeholder={t("fieldContinueTemplatePlaceholder")}
								value={draft.continueMessageTemplate}
							/>
							<p className={styles.desc} id={templateDescId}>
								{t("fieldContinueTemplateDesc")}
							</p>
						</div>
						<SwitchRow
							badge={t("deprecatedBadge")}
							checked={draft.notifyOnStopDecision}
							deprecated={true}
							description={t("fieldNotifyOnStopDesc")}
							label={t("fieldNotifyOnStopLabel")}
							onChange={(notifyOnStopDecision) => updateDraft({ notifyOnStopDecision })}
						/>
					</section>
				</>
			)}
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
	modelDescId,
	modelValue,
	thinkingId,
	thinkingDescId,
	thinkingValue,
	disabled,
	onModelChange,
	onThinkingChange,
	onReload,
}: {
	readonly modelId: string;
	readonly modelDescId: string;
	readonly modelValue: string;
	readonly thinkingId: string;
	readonly thinkingDescId: string;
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
		<div className={styles.grid}>
			<div className={styles.field}>
				<label className={styles.label} htmlFor={modelId}>
					{t("fieldModelLabel")}
				</label>
				<div className={styles.modelSelectWrap}>
					<select
						aria-describedby={modelDescId}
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
							<span className={styles.desc}>{models ? t("modelCount", models.length) : t("modelLoading")}</span>
						)}
						<button className={styles.modelReloadBtn} disabled={disabled} onClick={onReload} type="button">
							{t("modelRefresh")}
						</button>
					</div>
				</div>
				<p className={styles.desc} id={modelDescId}>
					{t("fieldModelDesc")}
				</p>
			</div>
			<div className={styles.field}>
				<label className={styles.label} htmlFor={thinkingId}>
					{t("fieldThinkingLabel")}
				</label>
				<select
					aria-describedby={thinkingDescId}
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
				<p className={styles.desc} id={thinkingDescId}>
					{t("fieldThinkingDesc")}
				</p>
			</div>
		</div>
	);
}
