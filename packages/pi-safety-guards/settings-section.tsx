import { useAction, useHeld, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { PreferenceSectionProps } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	SafetyGuardsSettingsApi,
	type SafetyGuardsSettingsSnapshot,
	type SafetyMessageMode,
	type SafetyRuleAction,
	type SafetyRuleDraft,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./settings-section.module.css";

const NO_PARAMS = {};
const NO_READ = [] as const;
const VALID_MATCH_KEYS = new Set(["commands", "commandPrefixes", "commandPattern", "outsideRoots", "module"]);
const VALID_CONFIG_KEYS = new Set(["rules"]);
const VALID_RULE_KEYS = new Set(["id", "action", "match", "message", "enabled"]);
const VALID_MESSAGE_KEYS = new Set(["zh-CN", "en-US"]);

type ViewMode = "structured" | "json";
type Translate = ReturnType<typeof useMessages<typeof messages>>["t"];

interface MatchValidation {
	readonly valid: boolean;
	readonly parsed?: Record<string, unknown>;
	readonly error?: string;
}

function validateMatchJson(rawText: string, t: Translate): MatchValidation {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { valid: false, error: t("matchInvalidJson", msg) };
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return { valid: false, error: t("matchMustBeObject") };
	}
	const obj = parsed as Record<string, unknown>;
	if (Object.hasOwn(obj, "detector")) {
		return { valid: false, error: t("matchDetectorRemoved") };
	}
	const keys = Object.keys(obj);
	if (keys.length !== 1) {
		return { valid: false, error: t("matchSingleKey") };
	}
	const key = keys[0]!;
	if (!VALID_MATCH_KEYS.has(key)) {
		return { valid: false, error: t("matchUnknownKey", key) };
	}
	const val = obj[key];
	if (key === "commands" || key === "commandPrefixes" || key === "outsideRoots") {
		const allowEmpty = key === "outsideRoots";
		if (!Array.isArray(val) || (!allowEmpty && val.length === 0)) {
			return { valid: false, error: t("matchArrayInvalid", key) };
		}
		if (val.some((item) => typeof item !== "string" || !item.trim())) {
			return { valid: false, error: t("matchArrayInvalid", key) };
		}
	} else if (key === "commandPattern") {
		if (typeof val !== "string" || !val.trim()) {
			return { valid: false, error: t("matchPatternInvalid") };
		}
		try {
			new RegExp(val.trim());
		} catch {
			return { valid: false, error: t("matchPatternInvalid") };
		}
	} else if (key === "module") {
		if (typeof val !== "string" || !val.trim()) {
			return { valid: false, error: t("matchModuleInvalid") };
		}
	}
	return { valid: true, parsed: obj };
}

function serializeDraftsToJson(drafts: readonly SafetyRuleDraft[], t: Translate): { ok: true; json: string } | { ok: false; error: string } {
	const rawRules: Record<string, unknown>[] = [];
	for (let i = 0; i < drafts.length; i += 1) {
		const draft = drafts[i]!;
		const matchCheck = validateMatchJson(draft.matchJson, t);
		if (!matchCheck.valid || !matchCheck.parsed) {
			return { ok: false, error: `${draft.id.trim() || t("ruleIndex", i + 1)}: ${matchCheck.error}` };
		}
		const rule: Record<string, unknown> = {
			id: draft.id,
			...(draft.enabled === false ? { enabled: false } : {}),
			action: draft.action,
			match: matchCheck.parsed,
		};
		if (draft.messageMode === "text" && draft.messageText.trim() !== "") {
			rule.message = draft.messageText;
		} else if (draft.messageMode === "bilingual") {
			const hasZh = draft.messageZh.trim() !== "";
			const hasEn = draft.messageEn.trim() !== "";
			if (hasZh || hasEn) {
				rule.message = { "zh-CN": draft.messageZh, "en-US": draft.messageEn };
			}
		}
		rawRules.push(rule);
	}
	return { ok: true, json: `${JSON.stringify({ rules: rawRules }, null, 2)}\n` };
}

function parseJsonToDrafts(rawJson: string, t: Translate): { ok: true; drafts: SafetyRuleDraft[] } | { ok: false; error: string } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawJson);
	} catch (err) {
		return { ok: false, error: t("jsonInvalidFormat", err instanceof Error ? err.message : String(err)) };
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return { ok: false, error: "config must be a JSON object" };
	}
	const root = parsed as Record<string, unknown>;
	for (const key of Object.keys(root)) {
		if (!VALID_CONFIG_KEYS.has(key)) {
			return { ok: false, error: `Unknown top-level key: ${key}` };
		}
	}
	const list = root.rules === undefined ? [] : root.rules;
	if (!Array.isArray(list)) {
		return { ok: false, error: "rules must be an array" };
	}
	const drafts: SafetyRuleDraft[] = [];
	for (let i = 0; i < list.length; i += 1) {
		const entry = list[i];
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			return { ok: false, error: `rules[${i}] must be an object` };
		}
		const item = entry as Record<string, unknown>;
		for (const key of Object.keys(item)) {
			if (!VALID_RULE_KEYS.has(key)) {
				return { ok: false, error: `Unknown field rules[${i}].${key}` };
			}
		}
		const id = typeof item.id === "string" ? item.id.trim() : "";
		if (!id) return { ok: false, error: `rules[${i}].id must be a non-empty string` };
		if (item.enabled !== undefined && typeof item.enabled !== "boolean") {
			return { ok: false, error: `rules.${id}.enabled must be a boolean` };
		}
		if (item.action !== "warn" && item.action !== "confirm" && item.action !== "block") {
			return { ok: false, error: `rules.${id}.action must be warn, confirm, or block` };
		}
		const matchJson = JSON.stringify(item.match ?? {}, null, 2);
		const matchCheck = validateMatchJson(matchJson, t);
		if (!matchCheck.valid) {
			return { ok: false, error: `rules.${id}.match: ${matchCheck.error}` };
		}
		const msg = item.message;
		let messageMode: SafetyMessageMode = "bilingual";
		let messageZh = "";
		let messageEn = "";
		let messageText = "";
		if (typeof msg === "string") {
			messageMode = "text";
			messageText = msg;
		} else if (msg !== undefined) {
			if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
				return { ok: false, error: `rules.${id}.message must be a string or { "zh-CN", "en-US" }` };
			}
			const m = msg as Record<string, unknown>;
			for (const key of Object.keys(m)) {
				if (!VALID_MESSAGE_KEYS.has(key)) {
					return { ok: false, error: `Unknown field rules.${id}.message.${key}` };
				}
			}
			messageMode = "bilingual";
			messageZh = typeof m["zh-CN"] === "string" ? m["zh-CN"] : "";
			messageEn = typeof m["en-US"] === "string" ? m["en-US"] : "";
		}
		drafts.push({
			id,
			enabled: item.enabled !== false,
			action: item.action,
			matchJson,
			messageMode,
			messageZh,
			messageEn,
			messageText,
		});
	}
	return { ok: true, drafts };
}

function nextCustomRuleId(rules: readonly SafetyRuleDraft[]): string {
	const existing = new Set(rules.map((r) => r.id.trim()));
	let idx = 1;
	while (existing.has(`custom.rule-${idx}`)) {
		idx += 1;
	}
	return `custom.rule-${idx}`;
}

function ArrowUpIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
			<path d="M8 3.5L3.5 8M8 3.5L12.5 8M8 3.5V12.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
		</svg>
	);
}

function ArrowDownIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
			<path d="M8 12.5L3.5 8M8 12.5L12.5 8M8 12.5V3.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
		</svg>
	);
}

function TrashIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
			<path d="M3 4.5H13M6 4.5V3.25C6 2.84 6.34 2.5 6.75 2.5H9.25C9.66 2.5 10 2.84 10 3.25V4.5M5 4.5L5.5 12.25C5.53 12.67 5.88 13 6.3 13H9.7C10.12 13 10.47 12.67 10.5 12.25L11 4.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" />
		</svg>
	);
}

function PlusIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
			<path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
		</svg>
	);
}

function actionSelectClass(action: SafetyRuleAction): string {
	if (action === "block") return `${styles.select} ${styles.selectBlock}`;
	if (action === "confirm") return `${styles.select} ${styles.selectConfirm}`;
	return `${styles.select} ${styles.selectWarn}`;
}

export function SafetyGuardsSection(_props: PreferenceSectionProps) {
	const { t } = useMessages(messages);
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;

	if (me === undefined) {
		return (
			<div className={styles.root} data-zzk-safety-guards-settings="">
				<p className={styles.noticeCard}>{t("loading")}</p>
			</div>
		);
	}

	if (!isOwner) {
		return (
			<div className={styles.root} data-zzk-safety-guards-settings="">
				<p className={styles.noticeCard}>{t("ownerOnly")}</p>
			</div>
		);
	}

	return <SafetyGuardsEditor />;
}

function SafetyGuardsEditor() {
	const { t } = useMessages(messages);
	const hold = useHeld(SafetyGuardsSettingsApi, NO_PARAMS, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);

	const [snapshot, setSnapshot] = useState<SafetyGuardsSettingsSnapshot | undefined>();
	const [draftRules, setDraftRules] = useState<SafetyRuleDraft[]>([]);
	const [rawJson, setRawJson] = useState<string>('{\n  "rules": []\n}\n');
	const [mode, setMode] = useState<ViewMode>("structured");
	const [bannerError, setBannerError] = useState<string | undefined>();
	const [bannerStatus, setBannerStatus] = useState<string | undefined>();
	const [busy, setBusy] = useState(false);

	const loadedForRef = useRef<object | undefined>(undefined);

	const applySnapshot = useCallback((next: SafetyGuardsSettingsSnapshot, switchToJsonOnError = false) => {
		setSnapshot(next);
		setDraftRules(next.rules);
		setRawJson(next.rawJson);
		if (next.error) {
			setBannerError(t("parseErrorBanner", next.error));
			if (switchToJsonOnError) setMode("json");
		}
	}, [t]);

	const reload = useCallback(async (showStatus: boolean) => {
		if (!held) return;
		setBusy(true);
		setBannerError(undefined);
		setBannerStatus(undefined);
		try {
			const res = await action.run((ctx) => held.plain.load({}, ctx));
			if (res.kind === "done") {
				applySnapshot(res.value, !showStatus);
				if (showStatus && !res.value.error) setBannerStatus(t("reloaded"));
			} else if (res.kind === "failed") {
				setBannerError(t("loadFailed", res.error));
			}
		} finally {
			setBusy(false);
		}
	}, [held, action, applySnapshot, t]);

	useEffect(() => {
		if (!held || loadedForRef.current === held) return;
		loadedForRef.current = held;
		void reload(false);
	}, [held, reload]);

	const ruleDiagnostics = useMemo(() => {
		const idCounts = new Map<string, number>();
		for (const r of draftRules) {
			const trimmed = r.id.trim();
			if (trimmed) idCounts.set(trimmed, (idCounts.get(trimmed) ?? 0) + 1);
		}
		return draftRules.map((rule) => {
			const trimmedId = rule.id.trim();
			const idError = !trimmedId
				? t("ruleIdRequired")
				: (idCounts.get(trimmedId) ?? 0) > 1
					? t("ruleIdDuplicate", trimmedId)
					: undefined;
			const matchCheck = validateMatchJson(rule.matchJson, t);
			const matchError = matchCheck.valid ? undefined : matchCheck.error;
			const hasZh = rule.messageZh.trim() !== "";
			const hasEn = rule.messageEn.trim() !== "";
			const messageError =
				rule.messageMode === "bilingual" && hasZh !== hasEn ? t("messageBilingualIncomplete") : undefined;
			return { idError, matchError, messageError, hasError: Boolean(idError || matchError || messageError) };
		});
	}, [draftRules, t]);

	const structuredErrorCount = useMemo(
		() => ruleDiagnostics.filter((d) => d.hasError).length,
		[ruleDiagnostics],
	);

	const jsonError = useMemo(() => {
		if (mode !== "json") return undefined;
		try {
			JSON.parse(rawJson);
			return undefined;
		} catch (err) {
			return t("jsonInvalidFormat", err instanceof Error ? err.message : String(err));
		}
	}, [mode, rawJson, t]);

	const isDirty = useMemo(() => {
		if (!snapshot) return false;
		if (mode === "json") return rawJson !== snapshot.rawJson;
		return JSON.stringify(draftRules) !== JSON.stringify(snapshot.rules);
	}, [snapshot, mode, rawJson, draftRules]);

	const activeCount = useMemo(() => draftRules.filter((r) => r.enabled).length, [draftRules]);
	const disabledCount = draftRules.length - activeCount;

	const switchMode = (next: ViewMode) => {
		if (next === mode) return;
		setBannerError(undefined);
		setBannerStatus(undefined);
		if (next === "json") {
			const serialized = serializeDraftsToJson(draftRules, t);
			if (!serialized.ok) {
				setBannerError(serialized.error);
				return;
			}
			setRawJson(serialized.json);
			setMode("json");
			return;
		}
		const parsed = parseJsonToDrafts(rawJson, t);
		if (!parsed.ok) {
			setBannerError(t("jsonInvalidSwitch", parsed.error));
			return;
		}
		setDraftRules(parsed.drafts);
		setMode("structured");
	};

	const updateRule = (index: number, patch: Partial<SafetyRuleDraft>) => {
		setBannerStatus(undefined);
		setDraftRules((prev) => prev.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
	};

	const moveRule = (index: number, delta: -1 | 1) => {
		setBannerStatus(undefined);
		setDraftRules((prev) => {
			const target = index + delta;
			if (target < 0 || target >= prev.length) return prev;
			const next = [...prev];
			const [moved] = next.splice(index, 1);
			next.splice(target, 0, moved!);
			return next;
		});
	};

	const deleteRule = (index: number) => {
		setBannerStatus(undefined);
		setDraftRules((prev) => prev.filter((_, i) => i !== index));
	};

	const addRule = () => {
		setBannerStatus(undefined);
		setBannerError(undefined);
		setDraftRules((prev) => [
			...prev,
			{
				id: nextCustomRuleId(prev),
				enabled: true,
				action: "confirm",
				matchJson: JSON.stringify({ commands: ["example"] }, null, 2),
				messageMode: "bilingual",
				messageZh: "",
				messageEn: "",
				messageText: "",
			},
		]);
	};

	const loadDefaults = () => {
		if (!snapshot) return;
		setBannerStatus(undefined);
		setBannerError(undefined);
		setDraftRules(snapshot.defaultRules);
		setRawJson(`${JSON.stringify({ rules: snapshot.defaultRules.map((r) => ({ id: r.id, action: r.action, match: JSON.parse(r.matchJson) })) }, null, 2)}\n`);
	};

	const formatJson = () => {
		setBannerError(undefined);
		setBannerStatus(undefined);
		try {
			const parsed = JSON.parse(rawJson);
			setRawJson(`${JSON.stringify(parsed, null, 2)}\n`);
		} catch (err) {
			setBannerError(t("jsonInvalidFormat", err instanceof Error ? err.message : String(err)));
		}
	};

	const handleSave = async () => {
		if (!held) return;
		setBannerError(undefined);
		setBannerStatus(undefined);

		if (mode === "structured" && structuredErrorCount > 0) {
			setBannerError(t("validationBlocked", structuredErrorCount));
			return;
		}
		if (mode === "json" && jsonError) {
			setBannerError(jsonError);
			return;
		}

		setBusy(true);
		try {
			const res = await action.run((ctx) =>
				mode === "json"
					? held.plain.save({ mode: "json", rawJson }, ctx)
					: held.plain.save({ mode: "structured", rules: draftRules }, ctx),
			);
			if (res.kind === "done") {
				applySnapshot(res.value, false);
				setBannerStatus(t("saved"));
			} else if (res.kind === "failed") {
				setBannerError(res.error);
			}
		} finally {
			setBusy(false);
		}
	};

	if (hold.kind === "loading" || (held && !snapshot && !bannerError)) {
		return (
			<div className={styles.root} data-zzk-safety-guards-settings="">
				<p className={styles.intro}>{t("description")}</p>
				<div className={styles.noticeCard}>{t("loading")}</div>
			</div>
		);
	}

	if (hold.kind === "unavailable") {
		return (
			<div className={styles.root} data-zzk-safety-guards-settings="">
				<div className={styles.bannerError} role="alert">
					{t("unavailable", hold.why ?? "denied")}
				</div>
			</div>
		);
	}

	if (hold.kind === "failed") {
		return (
			<div className={styles.root} data-zzk-safety-guards-settings="">
				<div className={styles.bannerError} role="alert">
					{t("loadFailed", hold.error)}
				</div>
			</div>
		);
	}

	return (
		<div className={styles.root} data-zzk-safety-guards-settings="">
			<p className={styles.intro}>{t("description")}</p>

			<div className={styles.toolbar} data-zzk-sg-toolbar="">
				<div className={styles.metaGroup}>
					<div className={styles.pathRow}>
						<span className={styles.metaLabel}>{t("configFileLabel")}</span>
						<code className={styles.pathCode}>{snapshot?.path ?? "~/.pi/agent/extensions/pi-safety-guards/config.json"}</code>
					</div>
					<div className={styles.badgeRow}>
						{snapshot && !snapshot.exists ? (
							<span className={`${styles.badge} ${styles.badgeMissing}`}>{t("fileMissingBadge")}</span>
						) : (
							<span className={styles.badge}>{t("countsBadge", activeCount, disabledCount)}</span>
						)}
						{isDirty ? <span className={`${styles.badge} ${styles.badgeDirty}`}>{t("unsavedChanges")}</span> : null}
					</div>
				</div>

				<div className={styles.actionsGroup}>
					<div aria-label="Editor mode" className={styles.segmented} role="tablist">
						<button
							aria-selected={mode === "structured"}
							className={`${styles.segmentBtn} ${mode === "structured" ? styles.segmentBtnActive : ""}`}
							data-zzk-sg-mode="structured"
							onClick={() => switchMode("structured")}
							role="tab"
							type="button"
						>
							{t("modeStructured")}
						</button>
						<button
							aria-selected={mode === "json"}
							className={`${styles.segmentBtn} ${mode === "json" ? styles.segmentBtnActive : ""}`}
							data-zzk-sg-mode="json"
							onClick={() => switchMode("json")}
							role="tab"
							type="button"
						>
							{t("modeJson")}
						</button>
					</div>

					<button
						className={styles.btn}
						data-zzk-sg-reload=""
						disabled={busy}
						onClick={() => void reload(true)}
						type="button"
					>
						{t("reload")}
					</button>

					<button
						className={`${styles.btn} ${styles.btnPrimary}`}
						data-zzk-sg-save=""
						disabled={busy}
						onClick={() => void handleSave()}
						type="button"
					>
						{busy ? t("saving") : t("save")}
					</button>
				</div>
			</div>

			{bannerError ? (
				<div className={styles.bannerError} data-zzk-sg-error="" role="alert">
					{bannerError}
				</div>
			) : null}

			{bannerStatus ? (
				<div className={styles.bannerSuccess} data-zzk-sg-status="" role="status">
					{bannerStatus}
				</div>
			) : null}

			{snapshot && !snapshot.exists ? (
				<div className={styles.bannerInfo} data-zzk-sg-missing="">
					{t("fileMissingNotice")}
				</div>
			) : null}

			{mode === "structured" ? (
				<>
					{draftRules.length === 0 ? (
						<div className={styles.noticeCard} data-zzk-sg-empty="">
							<span>{t("emptyRules")}</span>
							<div className={styles.footerBar}>
								<button className={styles.btn} data-zzk-sg-add="" onClick={addRule} type="button">
									<PlusIcon />
									{t("addRule")}
								</button>
								{snapshot && snapshot.defaultRules.length > 0 ? (
									<button className={styles.btn} data-zzk-sg-load-defaults="" onClick={loadDefaults} type="button">
										{t("loadDefaults")}
									</button>
								) : null}
							</div>
						</div>
					) : (
						<>
							<div className={styles.rulesList} data-zzk-sg-rules="">
								{draftRules.map((rule, index) => {
									const diag = ruleDiagnostics[index]!;
									const key = `rule-${index}`;
									return (
										<section
											className={`${styles.card} ${rule.enabled ? "" : styles.cardDisabled} ${diag.hasError ? styles.cardError : ""}`}
											data-zzk-sg-rule-card={index}
											key={key}
										>
											<div className={styles.cardHeader}>
												<span className={styles.ruleIndex}>{t("ruleIndex", index + 1)}</span>
												<input
													aria-label={`${t("ruleIdLabel")} ${index + 1}`}
													className={styles.idInput}
													data-zzk-sg-rule-id=""
													onChange={(e) => updateRule(index, { id: e.target.value })}
													placeholder={t("ruleIdPlaceholder")}
													type="text"
													value={rule.id}
												/>

												<div className={styles.headerControls}>
													<div className={styles.switchWrap}>
														<button
															aria-checked={rule.enabled}
															aria-label={`${t("ruleIndex", index + 1)} ${rule.enabled ? t("enabledLabel") : t("disabledLabel")}`}
															className={`${styles.switch} ${rule.enabled ? styles.switchOn : ""}`}
															data-zzk-sg-rule-enabled=""
															onClick={() => updateRule(index, { enabled: !rule.enabled })}
															role="switch"
															type="button"
														>
															<span className={styles.switchThumb} />
														</button>
														<span>{rule.enabled ? t("enabledLabel") : t("disabledLabel")}</span>
													</div>

													<select
														aria-label={`${t("actionLabel")} ${index + 1}`}
														className={actionSelectClass(rule.action)}
														data-zzk-sg-rule-action=""
														onChange={(e) => updateRule(index, { action: e.target.value as SafetyRuleAction })}
														value={rule.action}
													>
														<option value="block">{t("actionBlock")}</option>
														<option value="confirm">{t("actionConfirm")}</option>
														<option value="warn">{t("actionWarn")}</option>
													</select>

													<button
														aria-label={t("moveUp")}
														className={styles.iconBtn}
														data-zzk-sg-move-up=""
														disabled={index === 0}
														onClick={() => moveRule(index, -1)}
														title={t("moveUp")}
														type="button"
													>
														<ArrowUpIcon />
													</button>

													<button
														aria-label={t("moveDown")}
														className={styles.iconBtn}
														data-zzk-sg-move-down=""
														disabled={index === draftRules.length - 1}
														onClick={() => moveRule(index, 1)}
														title={t("moveDown")}
														type="button"
													>
														<ArrowDownIcon />
													</button>

													<button
														aria-label={t("deleteRule")}
														className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
														data-zzk-sg-delete=""
														onClick={() => deleteRule(index)}
														title={t("deleteRule")}
														type="button"
													>
														<TrashIcon />
													</button>
												</div>
											</div>

											{diag.idError ? (
												<p className={styles.inlineError} role="alert">
													{diag.idError}
												</p>
											) : null}

											<div className={styles.field}>
												<div className={styles.fieldHeader}>
													<label className={styles.label} htmlFor={`sg-match-${index}`}>
														{t("matchLabel")}
													</label>
													<span className={styles.hint}>{t("matchHint")}</span>
												</div>
												<textarea
													className={`${styles.textarea} ${diag.matchError ? styles.textareaInvalid : ""}`}
													data-zzk-sg-rule-match=""
													id={`sg-match-${index}`}
													onChange={(e) => updateRule(index, { matchJson: e.target.value })}
													spellCheck={false}
													value={rule.matchJson}
												/>
												{diag.matchError ? (
													<p className={styles.inlineError} role="alert">
														{diag.matchError}
													</p>
												) : null}
											</div>

											<div className={styles.field}>
												<div className={styles.fieldHeader}>
													<span className={styles.label}>{t("messageModeLabel")}</span>
													<select
														aria-label={`${t("messageModeLabel")} ${index + 1}`}
														className={`${styles.select} ${styles.selectCompact}`}
														data-zzk-sg-rule-message-mode=""
														onChange={(e) => updateRule(index, { messageMode: e.target.value as SafetyMessageMode })}
														value={rule.messageMode}
													>
														<option value="bilingual">{t("messageModeBilingual")}</option>
														<option value="text">{t("messageModeText")}</option>
														<option value="none">{t("messageModeNone")}</option>
													</select>
												</div>

												{rule.messageMode === "bilingual" ? (
													<div className={styles.messageGrid}>
														<div className={styles.field}>
															<label className={styles.hint} htmlFor={`sg-msg-zh-${index}`}>
																{t("messageZhLabel")}
															</label>
															<input
																className={styles.input}
																data-zzk-sg-rule-msg-zh=""
																id={`sg-msg-zh-${index}`}
																onChange={(e) => updateRule(index, { messageZh: e.target.value })}
																placeholder={t("messageZhPlaceholder")}
																type="text"
																value={rule.messageZh}
															/>
														</div>
														<div className={styles.field}>
															<label className={styles.hint} htmlFor={`sg-msg-en-${index}`}>
																{t("messageEnLabel")}
															</label>
															<input
																className={styles.input}
																data-zzk-sg-rule-msg-en=""
																id={`sg-msg-en-${index}`}
																onChange={(e) => updateRule(index, { messageEn: e.target.value })}
																placeholder={t("messageEnPlaceholder")}
																type="text"
																value={rule.messageEn}
															/>
														</div>
													</div>
												) : rule.messageMode === "text" ? (
													<div className={styles.field}>
														<label className={styles.hint} htmlFor={`sg-msg-text-${index}`}>
															{t("messageTextLabel")}
														</label>
														<input
															className={styles.input}
															data-zzk-sg-rule-msg-text=""
															id={`sg-msg-text-${index}`}
															onChange={(e) => updateRule(index, { messageText: e.target.value })}
															placeholder={t("messageTextPlaceholder")}
															type="text"
															value={rule.messageText}
														/>
													</div>
												) : null}

												{diag.messageError ? (
													<p className={styles.inlineError} role="alert">
														{diag.messageError}
													</p>
												) : null}
											</div>
										</section>
									);
								})}
							</div>

							<div className={styles.footerBar}>
								<button className={styles.btn} data-zzk-sg-add="" onClick={addRule} type="button">
									<PlusIcon />
									{t("addRule")}
								</button>
							</div>
						</>
					)}
				</>
			) : (
				<div className={styles.jsonPanel} data-zzk-sg-json-panel="">
					<div className={styles.fieldHeader}>
						<label className={styles.label} htmlFor="sg-raw-json">
							{t("jsonEditorLabel")}
						</label>
						<button className={`${styles.btn} ${styles.btnCompact}`} data-zzk-sg-format-json="" onClick={formatJson} type="button">
							{t("formatJson")}
						</button>
					</div>
					<span className={styles.hint}>{t("jsonEditorHint")}</span>
					<textarea
						className={`${styles.textarea} ${styles.textareaJson} ${jsonError ? styles.textareaInvalid : ""}`}
						data-zzk-sg-json-textarea=""
						id="sg-raw-json"
						onChange={(e) => {
							setBannerStatus(undefined);
							setRawJson(e.target.value);
						}}
						spellCheck={false}
						value={rawJson}
					/>
					{jsonError ? (
						<p className={styles.inlineError} role="alert">
							{jsonError}
						</p>
					) : null}
				</div>
			)}
		</div>
	);
}
