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
};

export const messages = answerMetricsPlugin.messages({ en, "zh-Hans": zhHans });
