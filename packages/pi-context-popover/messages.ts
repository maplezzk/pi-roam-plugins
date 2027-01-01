import { contextPopoverPlugin } from "./plugin.ts";

const en = {
	title: "Context window",
	usedPct: (pct: string) => `${pct} used`,
	loading: "Reading context…",
	loadFailed: (err: string) => `Unavailable: ${err}`,
	catMessages: "Messages",
	catSystem: "System prompt",
	catSystemTools: "System tools",
	catSkills: "Skills",
	catRules: "Rules",
	catSubagents: "Subagents",
	catPlugins: "Plugins",
	catMcp: "MCP tools",
	freeSpace: "Free space",
	cacheRead: "Cache reused",
	cacheWrite: "Cache written",
	cacheInput: "New input",
	estimateNote: "Category shares are scaled proportionally to the API's measured total; cache counts are exact.",
};

const zhHans: typeof en = {
	title: "上下文窗口",
	usedPct: (pct: string) => `已使用 ${pct}`,
	loading: "正在读取上下文…",
	loadFailed: (err: string) => `暂不可用：${err}`,
	catMessages: "消息",
	catSystem: "系统提示",
	catSystemTools: "系统工具",
	catSkills: "技能",
	catRules: "规则",
	catSubagents: "子智能体",
	catPlugins: "插件",
	catMcp: "MCP 工具",
	freeSpace: "剩余空间",
	cacheRead: "缓存复用上下文",
	cacheWrite: "缓存写入",
	cacheInput: "本步新增输入",
	estimateNote: "各分类按真实字符占比折算自 API 实测总量；下方缓存为精确 API 统计。",
};

export const messages = contextPopoverPlugin.messages({ en, "zh-Hans": zhHans });
