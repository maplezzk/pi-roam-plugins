import { Button } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./navigator.module.css";
import {
	DEFAULT_SETTINGS,
	NavigationPreference,
	PromptHistoryPreference,
	parseSettings,
	SETTINGS_MAX,
	SETTINGS_MIN,
	ShowRailPreference,
} from "./preferences.ts";
import { ShortcutSettings } from "./shortcut-settings.tsx";

export function GeneralSettings() {
	const { t } = useMessages(messages);
	const [settings, setSettings] = usePreference(NavigationPreference);
	const [showRail, setShowRail] = usePreference(ShowRailPreference);
	const [recall, setRecall] = usePreference(PromptHistoryPreference);
	const [minimum, setMinimum] = useState(String(settings.minimum));
	const [maximum, setMaximum] = useState(String(settings.maximum));
	const [invalid, setInvalid] = useState(false);
	const [saved, setSaved] = useState(false);
	const action = useAction();
	useEffect(() => {
		setMinimum(String(settings.minimum));
		setMaximum(String(settings.maximum));
	}, [settings.minimum, settings.maximum]);
	const changed = minimum !== String(settings.minimum) || maximum !== String(settings.maximum);
	function submit() {
		const next = parseSettings(minimum, maximum);
		if (!next) {
			setInvalid(true);
			return;
		}
		setInvalid(false);
		void action.run(async (ctx) => {
			await setSettings(next, ctx);
			setSaved(true);
		});
	}
	return (
		<form
			className={styles.settings}
			onSubmit={(e) => {
				e.preventDefault();
				submit();
			}}
		>
			<RowList>
				<SwitchRow
					label={t("showRailToggle")}
					description={t("showRailToggleHint")}
					checked={showRail}
					disabled={action.pending}
					onChange={(value) => {
						void action.run((ctx) => setShowRail(value, ctx));
					}}
					data={{ "data-nav-show-rail": "" }}
				/>
				<SwitchRow
					label={t("historyToggle")}
					description={t("historyToggleHint")}
					checked={recall}
					disabled={action.pending}
					onChange={(value) => {
						void action.run((ctx) => setRecall(value, ctx));
					}}
					data={{ "data-nav-recall": "" }}
				/>
			</RowList>

			<RowHeading>{t("windowTitle")}</RowHeading>
			<RowNote>{t("windowDescription")}</RowNote>
			<RowList>
				<InputRow
					label={t("minimum")}
					value={minimum}
					onChange={(value) => {
						setMinimum(value);
						setSaved(false);
						setInvalid(false);
					}}
					onSubmit={submit}
					data={{ "data-nav-min": "" }}
				/>
				<InputRow
					label={t("maximum")}
					value={maximum}
					onChange={(value) => {
						setMaximum(value);
						setSaved(false);
						setInvalid(false);
					}}
					onSubmit={submit}
					data={{ "data-nav-max": "" }}
				/>
			</RowList>
			<p className={styles.settingsHint}>{t("windowHint")}</p>
			<ErrorLine text={invalid ? t("invalidLimits", SETTINGS_MIN, SETTINGS_MAX) : action.error} />
			<div className={styles.settingsActions}>
				<Button
					type="button"
					hierarchy="tertiary"
					data-nav-reset=""
					onClick={() => {
						setMinimum(String(DEFAULT_SETTINGS.minimum));
						setMaximum(String(DEFAULT_SETTINGS.maximum));
						setSaved(false);
						setInvalid(false);
					}}
				>
					{t("reset")}
				</Button>
				<output>{saved && !changed ? t("saved") : ""}</output>
				<Button
					type="submit"
					hierarchy="primary"
					pending={action.pending}
					disabled={!changed || action.pending}
					data-nav-save=""
				>
					{action.pending ? t("saving") : changed ? t("save") : t("saved")}
				</Button>
			</div>
			<p className={styles.settingsHint}>{t("settingsHint")}</p>
			<ShortcutSettings />
		</form>
	);
}

export function SettingsEditor() {
	return <GeneralSettings />;
}

/** The section in the account's Preferences modal route (`preferenceSection`). */
export function NavigationPreferences() {
	return (
		<div className={styles.scope}>
			<GeneralSettings />
		</div>
	);
}
