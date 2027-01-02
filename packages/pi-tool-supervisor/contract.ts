import { arr, bool, int, method, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { toolSupervisorPlugin } from "./plugin.ts";

export const ReviewTriggerSchema = oneOf("before", "after");
export type ReviewTriggerValue = Static<typeof ReviewTriggerSchema>;

export const ReviewBackendSchema = oneOf("model", "typesafe", "cloudflare", "openai-decisions");
export type ReviewBackendValue = Static<typeof ReviewBackendSchema>;

export const ThinkingLevelSchema = oneOf("", "off", "minimal", "low", "medium", "high", "xhigh", "max");
export type ThinkingLevelValue = Static<typeof ThinkingLevelSchema>;

export const ReviewerItem = obj({
	sourceIndex: opt(int()),
	name: str(),
	enabled: bool(),
	trigger: ReviewTriggerSchema,
	backend: ReviewBackendSchema,
	model: opt(str()),
	thinkingLevel: opt(ThinkingLevelSchema),
	typesafeModel: opt(str()),
	cloudflareModel: opt(str()),
	openaiDecisionsModel: opt(str()),
	tools: arr(str()),
	filePatterns: arr(str()),
	rulesFiles: arr(str()),
	condition: opt(str()),
});
export type ReviewerItem = Static<typeof ReviewerItem>;

/** Public TypeSafe metadata only — plaintext apiKey is NEVER sent to the browser. */
export const TypeSafePublicConfig = obj({
	endpoint: str(),
	apiKeySet: bool(),
	apiKeyLast4: str(),
});
export type TypeSafePublicConfig = Static<typeof TypeSafePublicConfig>;

/** Non-secret Cloudflare Workers AI connection settings (env var references only; no inline token). */
export const CloudflarePublicConfig = obj({
	baseUrl: opt(str()),
	accountId: opt(str()),
	accountIdEnv: opt(str()),
	tokenEnv: opt(str()),
});
export type CloudflarePublicConfig = Static<typeof CloudflarePublicConfig>;

/** Non-secret OpenAI Decisions connection settings (env var reference only; no inline key). */
export const OpenAiDecisionsPublicConfig = obj({
	baseUrl: opt(str()),
	apiKeyEnv: opt(str()),
});
export type OpenAiDecisionsPublicConfig = Static<typeof OpenAiDecisionsPublicConfig>;

export const SettingsSnapshot = obj({
	exists: bool(),
	path: str(),
	sourcePath: str(),
	isLegacy: bool(),
	parseError: bool(),
	enabled: bool(),
	timeoutSeconds: int(),
	maxOutputChars: opt(int()),
	maxFileContextChars: opt(int()),
	maxRuleLines: int(),
	typesafe: TypeSafePublicConfig,
	cloudflare: CloudflarePublicConfig,
	openaiDecisions: OpenAiDecisionsPublicConfig,
	reviewers: arr(ReviewerItem),
	rawJson: str(),
	warnings: arr(str()),
});
export type SettingsSnapshot = Static<typeof SettingsSnapshot>;

export const SaveSettingsInput = obj({
	mode: oneOf("structured", "json"),
	enabled: opt(bool()),
	timeoutSeconds: opt(int()),
	maxOutputChars: opt(int()),
	maxFileContextChars: opt(int()),
	maxRuleLines: opt(int()),
	typesafeEndpoint: opt(str()),
	cloudflare: opt(CloudflarePublicConfig),
	openaiDecisions: opt(OpenAiDecisionsPublicConfig),
	reviewers: opt(arr(ReviewerItem)),
	rawJson: opt(str()),
	/** Write-only replacement key; never echoed back. Blank/omitted preserves existing key. */
	newApiKey: opt(str()),
	/** If true, deletes typesafe.apiKey from disk. */
	clearApiKey: opt(bool()),
});
export type SaveSettingsInput = Static<typeof SaveSettingsInput>;

export const SaveSettingsResult = obj({
	ok: bool(),
	error: opt(str()),
	snapshot: opt(SettingsSnapshot),
});
export type SaveSettingsResult = Static<typeof SaveSettingsResult>;

export const ToolSupervisorSettingsApi = toolSupervisorPlugin.remote("settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		load: method(obj({}), SettingsSnapshot),
		save: method(SaveSettingsInput, SaveSettingsResult),
	},
});
