import { answerMetricsPlugin } from "./plugin.ts";

const en = {
	tps: (value: string) => `${value} tok/s`,
	ttft: (value: string) => `TTFT ${value}`,
	cache: (pct: string) => `Cache ${pct}`,
	io: (input: string, output: string) => `In ${input} / Out ${output}`,
	tipSpeed: (tps: string, out: string, sec: string) => `Speed: ${tps} tok/s (${out} output tokens in ${sec}s)`,
	tipTtft: (sec: string) => `TTFT: ${sec}s (observed live)`,
	tipCache: (pct: string, read: string, write: string, uncached: string) =>
		`Cache hit: ${pct} (read ${read} / write ${write} / uncached ${uncached})`,
	tipTurn: (calls: number, input: string, output: string, reasoning: string) =>
		calls > 1
			? `Turn total (${calls} calls): In ${input} / Out ${output}${reasoning}`
			: `Request total: In ${input} / Out ${output}${reasoning}`,
	tipReasoning: (tokens: string) => ` (incl. ${tokens} thinking)`,
	tipCost: (cost: string) => `Cost: ${cost}`,
	distillBadge: (count: number, saved: string) => `Distilled ${count} · -${saved}`,
	distillBadgeNoTok: (count: number) => `Distilled ${count}`,
	supervisorBlockedBadge: (count: number) => `Blocked ${count}`,
	supervisorIssueBadge: (count: number) => `Review ${count}`,
	detailDistillTitle: (count: number, saved: string) => `Distill compressed ${count} tool output(s) (~${saved} tokens saved)`,
	detailBlockedTitle: (count: number) => `Tool Supervisor blocked ${count} tool call(s)`,
	detailIssueTitle: (count: number) => `Tool Supervisor flagged ${count} issue(s)`,
	detailCharsLine: (tool: string, orig: string, summary: string, pct: string) =>
		`${tool}: ${orig} → ${summary} chars (-${pct})`,
	detailSavedLine: (saved: string) => `~${saved} tokens saved`,
	detailClose: "Close",
	detailJumpHint: "Open step",
	detailFullPathLabel: "Full output:",
	detailCopyPath: "Copy",
	detailCopied: "Copied",
	unknownTool: "tool",
};

const zhHans: typeof en = {
	tps: (value) => `${value} tok/s`,
	ttft: (value) => `TTFT ${value}`,
	cache: (pct) => `缓存 ${pct}`,
	io: (input, output) => `输入 ${input} / 输出 ${output}`,
	tipSpeed: (tps, out, sec) => `生成速度：${tps} tok/s（输出 ${out} / 耗时 ${sec}s）`,
	tipTtft: (sec) => `首字延迟 TTFT：${sec}s（实时观测）`,
	tipCache: (pct, read, write, uncached) => `缓存命中：${pct}（读取 ${read} / 写入 ${write} / 未缓存 ${uncached}）`,
	tipTurn: (calls, input, output, reasoning) =>
		calls > 1
			? `本轮合计（${calls} 次请求）：输入 ${input} / 输出 ${output}${reasoning}`
			: `本次请求：输入 ${input} / 输出 ${output}${reasoning}`,
	tipReasoning: (tokens) => `（含思考 ${tokens}）`,
	tipCost: (cost) => `费用：${cost}`,
	distillBadge: (count, saved) => `提炼 ${count} · -${saved}`,
	distillBadgeNoTok: (count) => `提炼 ${count}`,
	supervisorBlockedBadge: (count) => `拦截 ${count}`,
	supervisorIssueBadge: (count) => `审查 ${count}`,
	detailDistillTitle: (count, saved) => `Distill 已提炼 ${count} 次工具输出（约省 ${saved} tokens）`,
	detailBlockedTitle: (count) => `工具审查拦截了 ${count} 次调用`,
	detailIssueTitle: (count) => `工具审查发现 ${count} 条问题`,
	detailCharsLine: (tool, orig, summary, pct) => `${tool}：${orig} → ${summary} 字符（-${pct}）`,
	detailSavedLine: (saved) => `约省 ${saved} tokens`,
	detailClose: "关闭",
	detailJumpHint: "查看步骤",
	detailFullPathLabel: "原文文件：",
	detailCopyPath: "复制",
	detailCopied: "已复制",
	unknownTool: "工具",
};

export const messages = answerMetricsPlugin.messages({ en, "zh-Hans": zhHans });
