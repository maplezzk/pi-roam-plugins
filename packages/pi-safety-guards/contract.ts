// Request contract for interactive `confirm` approvals and owner-only settings API for `pi-safety-guards`.
import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { safetyGuardsPlugin } from "./plugin.ts";

export const COMMAND_MAX = 20_000;
export const BECAUSE_MAX = 800;

/** Interactive approval request shown under the parked bash call and in the Inbox. */
export const SafetyConfirm = safetyGuardsPlugin.request("confirm", {
	version: 1,
	input: obj({ command: str({ max: COMMAND_MAX }), because: str({ max: BECAUSE_MAX }) }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// Wakes the parked call directly via `RequestSettled` without starting an extra turn.
	notice: false,
	title: messages.message("requestTitle"),
	describe: ({ command, because }) => `${because}\n\nRun: ${command}`,
	waiting: "等待确认是否执行此命令",
});

export const SafetyRuleAction = oneOf("warn", "confirm", "block");
export type SafetyRuleAction = Static<typeof SafetyRuleAction>;

export const SafetyMessageMode = oneOf("none", "bilingual", "text");
export type SafetyMessageMode = Static<typeof SafetyMessageMode>;

export const SafetyRuleDraft = obj({
	id: str(),
	enabled: bool(),
	action: SafetyRuleAction,
	matchJson: str(),
	messageMode: SafetyMessageMode,
	messageZh: str(),
	messageEn: str(),
	messageText: str(),
});
export type SafetyRuleDraft = Static<typeof SafetyRuleDraft>;

export const SafetyGuardsSettingsSnapshot = obj({
	exists: bool(),
	path: str(),
	rules: arr(SafetyRuleDraft),
	defaultRules: arr(SafetyRuleDraft),
	rawJson: str(),
	activeCount: int(),
	disabledCount: int(),
	error: opt(str()),
});
export type SafetyGuardsSettingsSnapshot = Static<typeof SafetyGuardsSettingsSnapshot>;

export const SafetyGuardsSaveInput = obj({
	mode: oneOf("structured", "json"),
	rules: opt(arr(SafetyRuleDraft)),
	rawJson: opt(str()),
});
export type SafetyGuardsSaveInput = Static<typeof SafetyGuardsSaveInput>;

/** Owner-only remote API for reading and atomically updating ~/.pi/agent/extensions/pi-safety-guards/config.json. */
export const SafetyGuardsSettingsApi = safetyGuardsPlugin.remote("settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		load: method(obj({}), SafetyGuardsSettingsSnapshot),
		save: method(SafetyGuardsSaveInput, SafetyGuardsSettingsSnapshot),
	},
});
