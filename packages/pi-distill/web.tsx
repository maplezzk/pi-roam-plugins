import { defineFacet, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import { CompressIcon, useAction, useHeld, useMe, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type PreferenceSectionProps, preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
	type DistillConfigInput,
	DistillSettingsApi,
	type DistillSettingsSnapshot,
	type ThinkingLevelValue,
} from "./contract.ts";
import styles from "./distill.module.css";
import { messages } from "./messages.ts";

const NO_READ = [] as const;
const DISTILL_SECTION = "distill";
const DEFAULT_DISABLED_TOOLS = new Set(["edit", "write"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const POSITIVE_INT_RE = /^\d+$/;
const POSITIVE_DECIMAL_RE = /^\d+(?:\.\d+)?$/;

type EditorMode = "structured" | "json";

type FormDraft = {
	enabled: boolean;
	model: string;
	thinkingLevel: ThinkingLevelValue;
	minChars: string;
	maxChars: string;
	maxOutputChars: string;
	timeoutSeconds: string;
	timeoutRetryCount: string;
	errorRetryCount: string;
	missedCompressionRatio: string;
	summarizeErrors: boolean;
	render: {
		enabled: boolean;
		showPrompt: boolean;
		showResult: boolean;
	};
	tools: Record<string, { enabled: boolean }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function configToDraft(config: DistillConfigInput): FormDraft {
	const tools: Record<string, { enabled: boolean }> = {};
	for (const key of Object.keys(config.tools).sort((a, b) => a.localeCompare(b))) {
		tools[key] = { enabled: config.tools[key].enabled };
	}
	return {
		enabled: config.enabled,
		model: config.model,
		thinkingLevel: config.thinkingLevel ?? "",
		minChars: String(config.minChars),
		maxChars: String(config.maxChars),
		maxOutputChars: String(config.maxOutputChars),
		timeoutSeconds: String(config.timeoutSeconds),
		timeoutRetryCount: String(config.timeoutRetryCount),
		errorRetryCount: String(config.errorRetryCount),
		missedCompressionRatio: String(config.missedCompressionRatio),
		summarizeErrors: config.summarizeErrors,
		render: {
			enabled: config.render.enabled,
			showPrompt: config.render.showPrompt,
			showResult: config.render.showResult,
		},
		tools,
	};
}

function parseDraftToConfig(
	draft: FormDraft,
	t: ReturnType<typeof useMessages<typeof messages>>["t"],
): { ok: true; config: DistillConfigInput } | { ok: false; error: string } {
	const trimmedModel = draft.model.trim();
	if (trimmedModel !== "") {
		const slash = trimmedModel.indexOf("/");
		if (/\s/.test(trimmedModel) || slash <= 0 || slash >= trimmedModel.length - 1) {
			return { ok: false, error: t("errInvalidModel") };
		}
	}

	const parsePosInt = (raw: string, label: string): number | string => {
		const text = raw.trim();
		if (!POSITIVE_INT_RE.test(text)) return t("errPositiveInt", label);
		const num = Number(text);
		if (!Number.isSafeInteger(num) || num <= 0) return t("errPositiveInt", label);
		return num;
	};
	const parseNonNegInt = (raw: string, label: string): number | string => {
		const text = raw.trim();
		if (!POSITIVE_INT_RE.test(text)) return t("errNonNegativeInt", label);
		const num = Number(text);
		if (!Number.isSafeInteger(num) || num < 0) return t("errNonNegativeInt", label);
		return num;
	};

	const minChars = parsePosInt(draft.minChars, t("minCharsLabel"));
	if (typeof minChars === "string") return { ok: false, error: minChars };
	const maxChars = parsePosInt(draft.maxChars, t("maxCharsLabel"));
	if (typeof maxChars === "string") return { ok: false, error: maxChars };
	const maxOutputChars = parsePosInt(draft.maxOutputChars, t("maxOutputCharsLabel"));
	if (typeof maxOutputChars === "string") return { ok: false, error: maxOutputChars };
	const timeoutSeconds = parsePosInt(draft.timeoutSeconds, t("timeoutSecondsLabel"));
	if (typeof timeoutSeconds === "string") return { ok: false, error: timeoutSeconds };
	const timeoutRetryCount = parseNonNegInt(draft.timeoutRetryCount, t("timeoutRetryCountLabel"));
	if (typeof timeoutRetryCount === "string") return { ok: false, error: timeoutRetryCount };
	const errorRetryCount = parseNonNegInt(draft.errorRetryCount, t("errorRetryCountLabel"));
	if (typeof errorRetryCount === "string") return { ok: false, error: errorRetryCount };

	const ratioText = draft.missedCompressionRatio.trim();
	const ratioNum = Number(ratioText);
	if (!POSITIVE_DECIMAL_RE.test(ratioText) || !Number.isFinite(ratioNum) || ratioNum <= 0) {
		return { ok: false, error: t("errPositiveDecimal", t("missedCompressionRatioLabel")) };
	}

	const tools: Record<string, { enabled: boolean }> = {};
	for (const name of Object.keys(draft.tools).sort((a, b) => a.localeCompare(b))) {
		tools[name] = { enabled: draft.tools[name].enabled };
	}

	return {
		ok: true,
		config: {
			enabled: draft.enabled,
			model: trimmedModel,
			thinkingLevel: draft.thinkingLevel,
			minChars,
			maxChars,
			maxOutputChars,
			timeoutSeconds,
			timeoutRetryCount,
			errorRetryCount,
			missedCompressionRatio: ratioNum,
			summarizeErrors: draft.summarizeErrors,
			render: {
				enabled: draft.render.enabled,
				showPrompt: draft.render.showPrompt,
				showResult: draft.render.showResult,
			},
			tools,
		},
	};
}

function mergeDraftIntoJsonText(baseRawJson: string, config: DistillConfigInput): string {
	let base: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(baseRawJson) as unknown;
		if (isRecord(parsed)) base = parsed;
	} catch {
		return baseRawJson;
	}
	const existingRender = isRecord(base.render) ? base.render : {};
	const existingTools = isRecord(base.tools) ? base.tools : {};
	const mergedTools: Record<string, unknown> = {};
	for (const name of Object.keys(config.tools).sort((a, b) => a.localeCompare(b))) {
		const prev = isRecord(existingTools[name]) ? existingTools[name] : {};
		mergedTools[name] = { ...prev, enabled: config.tools[name].enabled };
	}
	const nextObj: Record<string, unknown> = {
		...base,
		enabled: config.enabled,
		model: config.model,
		minChars: config.minChars,
		maxChars: config.maxChars,
		maxOutputChars: config.maxOutputChars,
		timeoutSeconds: config.timeoutSeconds,
		timeoutRetryCount: config.timeoutRetryCount,
		errorRetryCount: config.errorRetryCount,
		missedCompressionRatio: config.missedCompressionRatio,
		summarizeErrors: config.summarizeErrors,
		render: { ...existingRender, ...config.render },
		tools: mergedTools,
	};
	if (config.thinkingLevel && config.thinkingLevel !== "") {
		nextObj.thinkingLevel = config.thinkingLevel;
	} else {
		delete nextObj.thinkingLevel;
	}
	return JSON.stringify(nextObj, null, 2);
}

function extractConfigFromJsonText(
	rawJson: string,
	fallback: DistillConfigInput,
	t: ReturnType<typeof useMessages<typeof messages>>["t"],
): { ok: true; config: DistillConfigInput } | { ok: false; error: string } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawJson) as unknown;
	} catch (err) {
		return { ok: false, error: t("errInvalidJson", err instanceof Error ? err.message : String(err)) };
	}
	if (!isRecord(parsed)) {
		return { ok: false, error: t("errInvalidJson", "root must be an object") };
	}

	const model =
		"model" in parsed
			? parsed.model === null || parsed.model === undefined
				? ""
				: typeof parsed.model === "string"
					? parsed.model
					: undefined
			: fallback.model;
	if (model === undefined) {
		return { ok: false, error: t("errInvalidJson", "model must be a string") };
	}

	if ("enabled" in parsed && typeof parsed.enabled !== "boolean") {
		return { ok: false, error: t("errInvalidJson", "enabled must be a boolean") };
	}
	if ("summarizeErrors" in parsed && typeof parsed.summarizeErrors !== "boolean") {
		return { ok: false, error: t("errInvalidJson", "summarizeErrors must be a boolean") };
	}
	for (const numKey of [
		"minChars",
		"maxChars",
		"maxOutputChars",
		"timeoutSeconds",
		"timeoutRetryCount",
		"errorRetryCount",
		"missedCompressionRatio",
	] as const) {
		if (numKey in parsed && typeof parsed[numKey] !== "number") {
			return { ok: false, error: t("errInvalidJson", `${numKey} must be a number`) };
		}
	}

	if ("render" in parsed && !isRecord(parsed.render)) {
		return { ok: false, error: t("errInvalidJson", "render must be an object") };
	}
	const renderObj = isRecord(parsed.render) ? parsed.render : {};
	for (const renderKey of ["enabled", "showPrompt", "showResult"] as const) {
		if (renderKey in renderObj && typeof renderObj[renderKey] !== "boolean") {
			return { ok: false, error: t("errInvalidJson", `render.${renderKey} must be a boolean`) };
		}
	}
	const tools: Record<string, { enabled: boolean }> = {};
	if ("tools" in parsed) {
		if (!isRecord(parsed.tools)) {
			return { ok: false, error: t("errInvalidJson", "tools must be an object") };
		}
		for (const [name, entry] of Object.entries(parsed.tools)) {
			if (!name || name !== name.trim() || FORBIDDEN_KEYS.has(name)) {
				return { ok: false, error: t("errInvalidJson", `invalid tool name "${name}"`) };
			}
			if (!isRecord(entry) || typeof entry.enabled !== "boolean") {
				return { ok: false, error: t("errInvalidJson", `tools.${name}.enabled must be boolean`) };
			}
			tools[name] = { enabled: entry.enabled };
		}
	} else {
		Object.assign(tools, fallback.tools);
	}

	const draft: FormDraft = {
		enabled: "enabled" in parsed ? (parsed.enabled as boolean) : fallback.enabled,
		model,
		minChars: "minChars" in parsed ? String(parsed.minChars) : String(fallback.minChars),
		maxChars: "maxChars" in parsed ? String(parsed.maxChars) : String(fallback.maxChars),
		maxOutputChars: "maxOutputChars" in parsed ? String(parsed.maxOutputChars) : String(fallback.maxOutputChars),
		timeoutSeconds: "timeoutSeconds" in parsed ? String(parsed.timeoutSeconds) : String(fallback.timeoutSeconds),
		timeoutRetryCount:
			"timeoutRetryCount" in parsed ? String(parsed.timeoutRetryCount) : String(fallback.timeoutRetryCount),
		errorRetryCount: "errorRetryCount" in parsed ? String(parsed.errorRetryCount) : String(fallback.errorRetryCount),
		missedCompressionRatio:
			"missedCompressionRatio" in parsed
				? String(parsed.missedCompressionRatio)
				: String(fallback.missedCompressionRatio),
		summarizeErrors:
			"summarizeErrors" in parsed ? (parsed.summarizeErrors as boolean) : fallback.summarizeErrors,
		render: {
			enabled: "enabled" in renderObj ? (renderObj.enabled as boolean) : fallback.render.enabled,
			showPrompt: "showPrompt" in renderObj ? (renderObj.showPrompt as boolean) : fallback.render.showPrompt,
			showResult: "showResult" in renderObj ? (renderObj.showResult as boolean) : fallback.render.showResult,
		},
		tools,
	};
	return parseDraftToConfig(draft, t);
}

function ToggleSwitch({
	checked,
	onChange,
	disabled,
	label,
	id,
}: {
	readonly checked: boolean;
	readonly onChange: (next: boolean) => void;
	readonly disabled?: boolean;
	readonly label: string;
	readonly id?: string;
}) {
	return (
		<button
			aria-checked={checked}
			aria-label={label}
			className={styles.switch}
			disabled={disabled}
			id={id}
			onClick={() => onChange(!checked)}
			role="switch"
			type="button"
		>
			<span aria-hidden="true" className={styles.switchThumb} />
		</button>
	);
}

function DistillSettingsEditor({ isOwner }: { readonly isOwner: boolean }) {
	const { t } = useMessages(messages);
	const hold = useHeld(DistillSettingsApi, isOwner ? {} : undefined, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const runAction = action.run;
	const loadedHeldRef = useRef<typeof held>(undefined);

	const [snapshot, setSnapshot] = useState<DistillSettingsSnapshot | undefined>();
	const [draft, setDraft] = useState<FormDraft | undefined>();
	const [jsonText, setJsonText] = useState("");
	const [mode, setMode] = useState<EditorMode>("structured");
	const [dirty, setDirty] = useState(false);
	const [saved, setSaved] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [busy, setBusy] = useState(false);
	const [newToolName, setNewToolName] = useState("");
	const [toolError, setToolError] = useState<string | undefined>();

	const modelInputId = useId();
	const modelDescId = useId();
	const thinkingInputId = useId();
	const thinkingDescId = useId();
	const [modelReloadKey, setModelReloadKey] = useState(0);
	const minCharsId = useId();
	const maxCharsId = useId();
	const maxOutputCharsId = useId();
	const timeoutId = useId();
	const timeoutRetryId = useId();
	const errorRetryId = useId();
	const ratioId = useId();
	const addToolId = useId();
	const jsonId = useId();

	const applySnapshot = useCallback((next: DistillSettingsSnapshot, keepMode?: EditorMode) => {
		setSnapshot(next);
		setDraft(configToDraft(next.config));
		setJsonText(next.rawJson);
		setDirty(false);
		setError(undefined);
		setToolError(undefined);
		if (next.parseError) {
			setMode("json");
		} else if (keepMode) {
			setMode(keepMode);
		}
	}, []);

	const reload = useCallback(async () => {
		if (!held) return;
		setBusy(true);
		setError(undefined);
		setSaved(false);
		try {
			const res = await runAction((ctx) => held.plain.load({}, ctx));
			if (res.kind === "done") {
				applySnapshot(res.value);
			} else if (res.kind === "failed") {
				setError(t("loadFailed", res.error));
			}
		} finally {
			setBusy(false);
		}
	}, [held, runAction, applySnapshot, t]);

	useEffect(() => {
		if (!held) {
			loadedHeldRef.current = undefined;
			return;
		}
		if (loadedHeldRef.current === held) return;
		loadedHeldRef.current = held;
		void reload();
	}, [held, reload]);

	const updateDraft = (updater: (prev: FormDraft) => FormDraft) => {
		setDraft((prev) => (prev ? updater(prev) : prev));
		setDirty(true);
		setSaved(false);
		setError(undefined);
	};

	const switchMode = (nextMode: EditorMode) => {
		if (nextMode === mode || !snapshot || !draft) return;
		setError(undefined);
		if (nextMode === "json") {
			const parsed = parseDraftToConfig(draft, t);
			if (parsed.ok && !snapshot.parseError) {
				setJsonText(mergeDraftIntoJsonText(jsonText, parsed.config));
			}
			setMode("json");
			return;
		}
		const parsedJson = extractConfigFromJsonText(jsonText, snapshot.config, t);
		if (!parsedJson.ok) {
			setError(t("jsonSwitchInvalid", parsedJson.error));
			return;
		}
		setDraft(configToDraft(parsedJson.config));
		setMode("structured");
	};

	const handleAddTool = () => {
		if (!draft) return;
		const raw = newToolName;
		if (!raw.trim()) {
			setToolError(t("errToolEmpty"));
			return;
		}
		if (raw !== raw.trim()) {
			setToolError(t("errToolWhitespace"));
			return;
		}
		if (FORBIDDEN_KEYS.has(raw)) {
			setToolError(t("errToolReserved"));
			return;
		}
		if (Object.prototype.hasOwnProperty.call(draft.tools, raw)) {
			setToolError(t("errToolDuplicate", raw));
			return;
		}
		const initialEnabled = DEFAULT_DISABLED_TOOLS.has(raw);
		setToolError(undefined);
		setNewToolName("");
		updateDraft((prev) => ({
			...prev,
			tools: { ...prev.tools, [raw]: { enabled: initialEnabled } },
		}));
	};

	const handleRemoveTool = (name: string) => {
		updateDraft((prev) => {
			const nextTools = { ...prev.tools };
			delete nextTools[name];
			return { ...prev, tools: nextTools };
		});
	};

	const handleSave = async () => {
		if (!held || !draft || !snapshot) return;
		setError(undefined);
		setSaved(false);

		const payload =
			mode === "structured"
				? (() => {
						const parsed = parseDraftToConfig(draft, t);
						if (!parsed.ok) {
							setError(parsed.error);
							return undefined;
						}
						return { mode: "structured" as const, config: parsed.config };
					})()
				: (() => {
						try {
							const parsed = JSON.parse(jsonText) as unknown;
							if (!isRecord(parsed)) {
								setError(t("errInvalidJson", "root must be an object"));
								return undefined;
							}
						} catch (err) {
							setError(t("errInvalidJson", err instanceof Error ? err.message : String(err)));
							return undefined;
						}
						return { mode: "json" as const, rawJson: jsonText };
					})();

		if (!payload) return;

		setBusy(true);
		try {
			const res = await runAction((ctx) => held.plain.save(payload, ctx));
			if (res.kind === "done") {
				applySnapshot(res.value, mode);
				setSaved(true);
			} else if (res.kind === "failed") {
				setError(res.error);
			}
		} finally {
			setBusy(false);
		}
	};

	if (hold.kind === "unavailable") {
		return (
			<div className={styles.root} data-zzk-distill-settings="">
				<div className={styles.alertBanner} role="alert">
					<span>{t("ownerOnly")}</span>
				</div>
			</div>
		);
	}

	if (hold.kind === "failed") {
		return (
			<div className={styles.root} data-zzk-distill-settings="">
				<div className={styles.alertBanner} role="alert">
					<span>{t("loadFailed", hold.error)}</span>
				</div>
			</div>
		);
	}

	if (!snapshot || !draft) {
		return (
			<div className={styles.root} data-zzk-distill-settings="">
				<p className={styles.intro}>{t("loading")}</p>
			</div>
		);
	}

	const toolNames = Object.keys(draft.tools).sort((a, b) => a.localeCompare(b));

	return (
		<div className={styles.root} data-zzk-distill-settings="">
			<p className={styles.intro}>{t("sectionSubtitle")}</p>

			<div className={styles.metaCard}>
				<div className={styles.metaRow}>
					<div className={styles.metaPathGroup}>
						<span className={styles.metaLabel}>{t("configPathLabel")}</span>
						<code className={styles.pathCode} data-zzk-distill-path="">
							{snapshot.configPath}
						</code>
					</div>
					<span className={styles.badge} data-tone={snapshot.exists ? "ok" : "idle"}>
						{snapshot.exists ? t("statusExists") : t("statusMissing")}
					</span>
				</div>
				{snapshot.unknownKeys.length > 0 ? (
					<p className={styles.unknownNote}>{t("unknownKeysNote", snapshot.unknownKeys.join(", "))}</p>
				) : null}
			</div>

			{snapshot.warnings.length > 0 ? (
				<div className={styles.warningBanner} data-zzk-distill-warnings="" role="alert">
					<span className={styles.bannerTitle}>{t("warningsTitle")}</span>
					<ul className={styles.bannerList}>
						{snapshot.warnings.map((warning) => (
							<li key={warning}>{warning}</li>
						))}
					</ul>
				</div>
			) : null}

			<div className={styles.modeBar}>
				<div className={styles.segmented} role="group">
					<button
						aria-pressed={mode === "structured"}
						className={styles.segmentBtn}
						data-zzk-distill-mode="structured"
						onClick={() => switchMode("structured")}
						type="button"
					>
						{t("modeStructured")}
					</button>
					<button
						aria-pressed={mode === "json"}
						className={styles.segmentBtn}
						data-zzk-distill-mode="json"
						onClick={() => switchMode("json")}
						type="button"
					>
						{t("modeJson")}
					</button>
				</div>
			</div>

			{mode === "structured" ? (
				<>
					<section className={styles.card}>
						<h3 className={styles.cardTitle}>{t("groupGeneral")}</h3>
						<div className={styles.row}>
							<div className={styles.fieldStack}>
								<span className={styles.fieldLabel}>{t("enabledLabel")}</span>
								<span className={styles.fieldDesc}>{t("enabledDesc")}</span>
							</div>
							<ToggleSwitch
								checked={draft.enabled}
								disabled={busy}
								label={t("enabledLabel")}
								onChange={(enabled) => updateDraft((prev) => ({ ...prev, enabled }))}
							/>
						</div>

						<ModelAndThinkingFields
							key={modelReloadKey}
							disabled={busy}
							modelDescId={modelDescId}
							modelId={modelInputId}
							modelValue={draft.model}
							onModelChange={(model) => updateDraft((prev) => ({ ...prev, model }))}
							onReload={() => setModelReloadKey((prev) => prev + 1)}
							onThinkingChange={(thinkingLevel) => updateDraft((prev) => ({ ...prev, thinkingLevel }))}
							thinkingDescId={thinkingDescId}
							thinkingId={thinkingInputId}
							thinkingValue={draft.thinkingLevel}
						/>

						<div className={styles.row}>
							<div className={styles.fieldStack}>
								<span className={styles.fieldLabel}>{t("summarizeErrorsLabel")}</span>
								<span className={styles.fieldDesc}>{t("summarizeErrorsDesc")}</span>
							</div>
							<ToggleSwitch
								checked={draft.summarizeErrors}
								disabled={busy}
								label={t("summarizeErrorsLabel")}
								onChange={(summarizeErrors) => updateDraft((prev) => ({ ...prev, summarizeErrors }))}
							/>
						</div>
					</section>

					<section className={styles.card}>
						<h3 className={styles.cardTitle}>{t("groupThresholds")}</h3>
						<div className={styles.grid}>
							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={minCharsId}>
									{t("minCharsLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={minCharsId}
									inputMode="numeric"
									min={1}
									onChange={(event) => updateDraft((prev) => ({ ...prev, minChars: event.target.value }))}
									step={1}
									type="number"
									value={draft.minChars}
								/>
								<span className={styles.fieldDesc}>{t("minCharsDesc")}</span>
							</div>

							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={maxCharsId}>
									{t("maxCharsLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={maxCharsId}
									inputMode="numeric"
									min={1}
									onChange={(event) => updateDraft((prev) => ({ ...prev, maxChars: event.target.value }))}
									step={1}
									type="number"
									value={draft.maxChars}
								/>
								<span className={styles.fieldDesc}>{t("maxCharsDesc")}</span>
							</div>

							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={maxOutputCharsId}>
									{t("maxOutputCharsLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={maxOutputCharsId}
									inputMode="numeric"
									min={1}
									onChange={(event) => updateDraft((prev) => ({ ...prev, maxOutputChars: event.target.value }))}
									step={1}
									type="number"
									value={draft.maxOutputChars}
								/>
								<span className={styles.fieldDesc}>{t("maxOutputCharsDesc")}</span>
							</div>

							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={timeoutId}>
									{t("timeoutSecondsLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={timeoutId}
									inputMode="numeric"
									min={1}
									onChange={(event) => updateDraft((prev) => ({ ...prev, timeoutSeconds: event.target.value }))}
									step={1}
									type="number"
									value={draft.timeoutSeconds}
								/>
								<span className={styles.fieldDesc}>{t("timeoutSecondsDesc")}</span>
							</div>

							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={timeoutRetryId}>
									{t("timeoutRetryCountLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={timeoutRetryId}
									inputMode="numeric"
									min={0}
									onChange={(event) => updateDraft((prev) => ({ ...prev, timeoutRetryCount: event.target.value }))}
									step={1}
									type="number"
									value={draft.timeoutRetryCount}
								/>
								<span className={styles.fieldDesc}>{t("timeoutRetryCountDesc")}</span>
							</div>

							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={errorRetryId}>
									{t("errorRetryCountLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={errorRetryId}
									inputMode="numeric"
									min={0}
									onChange={(event) => updateDraft((prev) => ({ ...prev, errorRetryCount: event.target.value }))}
									step={1}
									type="number"
									value={draft.errorRetryCount}
								/>
								<span className={styles.fieldDesc}>{t("errorRetryCountDesc")}</span>
							</div>

							<div className={styles.fieldStack}>
								<label className={styles.fieldLabel} htmlFor={ratioId}>
									{t("missedCompressionRatioLabel")}
								</label>
								<input
									className={styles.input}
									disabled={busy}
									id={ratioId}
									inputMode="decimal"
									onChange={(event) =>
										updateDraft((prev) => ({ ...prev, missedCompressionRatio: event.target.value }))
									}
									step="any"
									type="number"
									value={draft.missedCompressionRatio}
								/>
								<span className={styles.fieldDesc}>{t("missedCompressionRatioDesc")}</span>
							</div>
						</div>
					</section>

					<section className={styles.card}>
						<h3 className={styles.cardTitle}>{t("groupRender")}</h3>
						<div className={styles.row}>
							<div className={styles.fieldStack}>
								<span className={styles.fieldLabel}>{t("renderEnabledLabel")}</span>
								<span className={styles.fieldDesc}>{t("renderEnabledDesc")}</span>
							</div>
							<ToggleSwitch
								checked={draft.render.enabled}
								disabled={busy}
								label={t("renderEnabledLabel")}
								onChange={(enabled) => updateDraft((prev) => ({ ...prev, render: { ...prev.render, enabled } }))}
							/>
						</div>
						<div className={styles.row}>
							<div className={styles.fieldStack}>
								<span className={styles.fieldLabel}>{t("renderShowPromptLabel")}</span>
								<span className={styles.fieldDesc}>{t("renderShowPromptDesc")}</span>
							</div>
							<ToggleSwitch
								checked={draft.render.showPrompt}
								disabled={busy}
								label={t("renderShowPromptLabel")}
								onChange={(showPrompt) =>
									updateDraft((prev) => ({ ...prev, render: { ...prev.render, showPrompt } }))
								}
							/>
						</div>
						<div className={styles.row}>
							<div className={styles.fieldStack}>
								<span className={styles.fieldLabel}>{t("renderShowResultLabel")}</span>
								<span className={styles.fieldDesc}>{t("renderShowResultDesc")}</span>
							</div>
							<ToggleSwitch
								checked={draft.render.showResult}
								disabled={busy}
								label={t("renderShowResultLabel")}
								onChange={(showResult) =>
									updateDraft((prev) => ({ ...prev, render: { ...prev.render, showResult } }))
								}
							/>
						</div>
					</section>

					<section className={styles.card}>
						<h3 className={styles.cardTitle}>{t("groupTools")}</h3>
						<p className={styles.cardDesc}>{t("toolsDesc")}</p>

						{toolNames.length === 0 ? (
							<p className={styles.emptyText}>{t("toolsEmpty")}</p>
						) : (
							<ul className={styles.toolList}>
								{toolNames.map((name) => {
									const entry = draft.tools[name];
									const defaultHint =
										name === "codemode"
											? t("toolAlwaysSkippedNote")
											: DEFAULT_DISABLED_TOOLS.has(name)
												? t("toolDefaultOffNote")
												: undefined;
									return (
										<li className={styles.toolRow} key={name}>
											<div className={styles.toolNameGroup}>
												<code className={styles.toolCode}>{name}</code>
												{defaultHint ? <span className={styles.toolHint}>{defaultHint}</span> : null}
											</div>
											<div className={styles.toolActions}>
												<span className={styles.toolState}>
													{entry.enabled ? t("toolStateOn") : t("toolStateOff")}
												</span>
												<ToggleSwitch
													checked={entry.enabled}
													disabled={busy}
													label={t("toolToggleLabel", name)}
													onChange={(enabled) =>
														updateDraft((prev) => ({
															...prev,
															tools: { ...prev.tools, [name]: { enabled } },
														}))
													}
												/>
												<button
													aria-label={t("toolRemoveLabel", name)}
													className={styles.btnGhost}
													disabled={busy}
													onClick={() => handleRemoveTool(name)}
													type="button"
												>
													{t("toolRemove")}
												</button>
											</div>
										</li>
									);
								})}
							</ul>
						)}

						<div className={styles.toolAddRow}>
							<input
								aria-label={t("toolAddPlaceholder")}
								className={styles.input}
								disabled={busy}
								id={addToolId}
								onChange={(event) => {
									setNewToolName(event.target.value);
									setToolError(undefined);
								}}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										event.preventDefault();
										handleAddTool();
									}
								}}
								placeholder={t("toolAddPlaceholder")}
								type="text"
								value={newToolName}
							/>
							<button className={styles.btn} disabled={busy} onClick={handleAddTool} type="button">
								{t("toolAddButton")}
							</button>
						</div>
						{toolError ? (
							<p className={styles.inlineError} role="alert">
								{toolError}
							</p>
						) : null}
					</section>
				</>
			) : (
				<section className={styles.card}>
					<label className={styles.cardTitle} htmlFor={jsonId}>
						{t("jsonLabel")}
					</label>
					<p className={styles.cardDesc}>{t("jsonDesc")}</p>
					<textarea
						className={styles.textarea}
						data-zzk-distill-json=""
						disabled={busy}
						id={jsonId}
						onChange={(event) => {
							setJsonText(event.target.value);
							setDirty(true);
							setSaved(false);
							setError(undefined);
						}}
						spellCheck={false}
						value={jsonText}
					/>
				</section>
			)}

			{error ? (
				<div className={styles.alertBanner} data-zzk-distill-error="" role="alert">
					<span>{error}</span>
				</div>
			) : null}

			<div className={styles.footer}>
				<span className={styles.statusText} data-tone={dirty ? "dirty" : saved ? "saved" : "idle"}>
					{dirty ? t("dirtyHint") : saved ? t("savedHint") : ""}
				</span>
				<div className={styles.buttonGroup}>
					<button
						className={styles.btn}
						data-zzk-distill-reload=""
						disabled={busy}
						onClick={() => void reload()}
						type="button"
					>
						{t("reload")}
					</button>
					<button
						className={styles.btnPrimary}
						data-zzk-distill-save=""
						disabled={busy}
						onClick={() => void handleSave()}
						type="button"
					>
						{busy ? t("saving") : t("save")}
					</button>
				</div>
			</div>
		</div>
	);
}

function DistillSettingsSection(_props: PreferenceSectionProps) {
	const { t } = useMessages(messages);
	const me = useMe();
	if (me === undefined) {
		return (
			<div className={styles.root} data-zzk-distill-settings="">
				<p className={styles.intro}>{t("loading")}</p>
			</div>
		);
	}
	const isOwner = me.kind === "person" && me.owner;
	if (!isOwner) {
		return (
			<div className={styles.root} data-zzk-distill-settings="">
				<div className={styles.notice}>{t("ownerOnly")}</div>
			</div>
		);
	}
	return <DistillSettingsEditor isOwner={true} />;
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
			<div className={styles.fieldStackRow}>
				<label className={styles.fieldLabel} htmlFor={modelId}>
					{t("modelLabel")}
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
							<span className={styles.fieldDesc}>{models ? t("modelCount", models.length) : t("modelLoading")}</span>
						)}
						<button className={styles.modelReloadBtn} disabled={disabled} onClick={onReload} type="button">
							{t("modelRefresh")}
						</button>
					</div>
				</div>
				<span className={styles.fieldDesc} id={modelDescId}>
					{t("modelDesc")}
				</span>
			</div>
			<div className={styles.fieldStackRow}>
				<label className={styles.fieldLabel} htmlFor={thinkingId}>
					{t("thinkingLabel")}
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
				<span className={styles.fieldDesc} id={thinkingDescId}>
					{t("thinkingDesc")}
				</span>
			</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	preferenceSection(self, {
		name: DISTILL_SECTION,
		title: messages.message("sectionTitle"),
		icon: CompressIcon,
		component: DistillSettingsSection,
	});
	self.contribute(Translations, messages.translations);
});
