import {
	arr,
	bool,
	int,
	lit,
	map,
	method,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { distillPlugin } from "./plugin.ts";

export const DistillRenderConfigSchema = obj({
	enabled: bool(),
	showPrompt: bool(),
	showResult: bool(),
});
export type DistillRenderConfigInput = Static<typeof DistillRenderConfigSchema>;

export const DistillToolOverrideSchema = obj({
	enabled: bool(),
});
export type DistillToolOverrideInput = Static<typeof DistillToolOverrideSchema>;

export const ThinkingLevelSchema = oneOf("", "off", "minimal", "low", "medium", "high", "xhigh", "max");
export type ThinkingLevelValue = Static<typeof ThinkingLevelSchema>;

export const DistillConfigInputSchema = obj({
	enabled: bool(),
	model: str(),
	thinkingLevel: opt(ThinkingLevelSchema),
	minChars: int(),
	maxChars: int(),
	maxOutputChars: int(),
	timeoutSeconds: int(),
	timeoutRetryCount: int(),
	errorRetryCount: int(),
	missedCompressionRatio: num(),
	summarizeErrors: bool(),
	render: DistillRenderConfigSchema,
	tools: map(DistillToolOverrideSchema),
});
export type DistillConfigInput = Static<typeof DistillConfigInputSchema>;

export const DistillSettingsSnapshot = obj({
	configPath: str(),
	exists: bool(),
	warnings: arr(str()),
	parseError: opt(str()),
	config: DistillConfigInputSchema,
	rawJson: str(),
	unknownKeys: arr(str()),
});
export type DistillSettingsSnapshot = Static<typeof DistillSettingsSnapshot>;

export const SaveDistillSettingsArgs = union([
	obj({
		mode: lit("structured"),
		config: DistillConfigInputSchema,
	}),
	obj({
		mode: lit("json"),
		rawJson: str(),
	}),
]);
export type SaveDistillSettingsArgs = Static<typeof SaveDistillSettingsArgs>;

export const DistillSettingsApi = distillPlugin.remote("settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		load: method(obj({}), DistillSettingsSnapshot),
		save: method(SaveDistillSettingsArgs, DistillSettingsSnapshot),
	},
});
