import {
	bool,
	int,
	method,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { autoGoalPlugin } from "./plugin.ts";

export const ForcedDecisionSchema = oneOf("auto", "continue", "stop");
export type ForcedDecisionValue = Static<typeof ForcedDecisionSchema>;

export const ThinkingLevelSchema = oneOf("", "off", "minimal", "low", "medium", "high", "xhigh", "max");
export type ThinkingLevelValue = Static<typeof ThinkingLevelSchema>;

export const AutoGoalConfigSchema = obj({
	enabled: bool(),
	model: str(),
	forcedDecision: ForcedDecisionSchema,
	maxAutoContinues: int(),
	confidenceThreshold: num(),
	timeoutSeconds: num(),
	judgeMaxTokens: int(),
	includeToolTrace: bool(),
	showVerdictNotice: bool(),
	notifyOnStopDecision: bool(),
	maxUserRequestChars: int(),
	maxFinalOutputChars: int(),
	maxToolTraceEntries: int(),
	maxUserAnswerChars: int(),
	continueMessageTemplate: str(),
});
export type AutoGoalConfigPayload = Static<typeof AutoGoalConfigSchema>;

export const AutoGoalSettingsSnapshot = obj({
	configPath: str(),
	exists: bool(),
	config: AutoGoalConfigSchema,
	defaults: AutoGoalConfigSchema,
	rawJson: str(),
	warning: opt(str()),
	thinkingLevel: opt(ThinkingLevelSchema),
});
export type AutoGoalSettingsSnapshot = Static<typeof AutoGoalSettingsSnapshot>;

export const AutoGoalSaveInput = obj({
	config: opt(AutoGoalConfigSchema),
	rawJson: opt(str()),
	thinkingLevel: opt(ThinkingLevelSchema),
});
export type AutoGoalSaveInput = Static<typeof AutoGoalSaveInput>;

export const AutoGoalSettingsApi = autoGoalPlugin.remote("settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		load: method(obj({}), AutoGoalSettingsSnapshot),
		save: method(AutoGoalSaveInput, AutoGoalSettingsSnapshot),
	},
});
