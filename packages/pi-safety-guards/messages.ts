import { safetyGuardsPlugin } from "./plugin.ts";

export const messages = safetyGuardsPlugin.messages({
	en: {
		requestTitle: "Approve bash command",
	},
	"zh-Hans": {
		requestTitle: "确认执行 Bash 命令",
	},
});
