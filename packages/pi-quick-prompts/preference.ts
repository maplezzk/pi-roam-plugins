import { arr, obj, oneOf, str } from "@earendil-works/pi-roam/v1";
import { quickPromptsPlugin } from "./plugin.ts";

export type QuickPromptAction = "send" | "fill";
export type QuickPromptBusyMode = "steer" | "followUp";

export type QuickPrompt = {
	readonly id: string;
	readonly label: string;
	readonly text: string;
	readonly action: QuickPromptAction;
};

export const DEFAULT_QUICK_PROMPTS: readonly QuickPrompt[] = [
	{ id: "recommend", label: "可以，按推荐来", text: "可以，按推荐来", action: "send" },
	{ id: "do-it", label: "搞一下吧", text: "搞一下吧", action: "send" },
	{ id: "yolo-release", label: "yolo 发布", text: "yolo 发布", action: "send" },
	{ id: "deploy-test", label: "发测试", text: "发测试", action: "send" },
	{ id: "merge", label: "merge", text: "merge", action: "send" },
	{ id: "continue", label: "好了，继续", text: "好了，继续", action: "send" },
];

export const QuickPromptSchema = obj({
	id: str({ min: 1, max: 80 }),
	label: str({ min: 1, max: 120 }),
	text: str({ min: 1, max: 20_000 }),
	action: oneOf("send", "fill"),
});

export const QuickPromptsPref = quickPromptsPlugin.preference<readonly QuickPrompt[]>("items", {
	version: 1,
	schema: arr(QuickPromptSchema, { max: 64 }),
	default: DEFAULT_QUICK_PROMPTS,
});

export const QuickPromptsBusyPref = quickPromptsPlugin.preference<QuickPromptBusyMode>("when-busy", {
	version: 1,
	schema: oneOf("steer", "followUp"),
	default: "steer",
});
