// Worker facet for zzk.context-popover: replays the live conversation context read-only via SessionHarness
// to produce exact API cache figures and real category shares (messages, system prompt, system tools, skills,
// rules, subagents, plugins, MCP tools) without inventing any data.

import { type Context, defineFacet, invalid, until } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, type ContextView, type Conversation } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type BreakdownPart, type ContextBreakdown, ContextBreakdownApi, type PartCategory } from "./contract.ts";

const CORE_TOOLS = new Set(["read", "write", "edit", "bash", "codemode", "handoff", "grep", "find", "ls"]);
const ORDER: readonly PartCategory[] = [
	"messages",
	"system",
	"systemTools",
	"skills",
	"rules",
	"subagents",
	"plugins",
	"mcp",
];

function classifySection(key: string, text: string): PartCategory {
	const k = key.toLowerCase();
	if (k.includes("skill") || text.includes("<available_skills>")) return "skills";
	if (k.includes("agents_files") || k.includes("project_instructions") || k.includes("rule") || text.includes("<project_instructions"))
		return "rules";
	if (k.includes("subagent")) return "subagents";
	if (
		k === "identity" ||
		k === "senders" ||
		k === "a2a" ||
		k === "where" ||
		k === "mentions" ||
		k === "history" ||
		k === "machine" ||
		k === "codemode" ||
		k === "base" ||
		k.startsWith("pi.prompt")
	) {
		return "system";
	}
	return "plugins";
}

function classifyTool(name: string): PartCategory {
	if (name.startsWith("mcp__")) return "mcp";
	if (CORE_TOOLS.has(name)) return "systemTools";
	if (name.includes("subagent")) return "subagents";
	return "plugins";
}

function messageTextChars(content: unknown): number {
	if (typeof content === "string") return content.length;
	if (!Array.isArray(content)) return 0;
	let total = 0;
	for (const part of content) {
		if (!part || typeof part !== "object") continue;
		const p = part as { type?: string; text?: string; thinking?: string; arguments?: unknown };
		if (p.type === "text" && typeof p.text === "string") total += p.text.length;
		else if (p.type === "thinking" && typeof p.thinking === "string") total += p.thinking.length;
		else if (p.type === "toolCall") total += JSON.stringify(p.arguments ?? {}).length;
		else if (p.type === "image") total += 1200; // rough token-equivalent char weight for inline images
	}
	return total;
}

function computeBreakdown(view: ContextView): ContextBreakdown {
	const chars = new Map<PartCategory, number>();
	const counts = new Map<PartCategory, number>();
	const add = (cat: PartCategory, c: number, n = 0) => {
		if (c <= 0 && n <= 0) return;
		chars.set(cat, (chars.get(cat) ?? 0) + c);
		if (n > 0) counts.set(cat, (counts.get(cat) ?? 0) + n);
	};

	// Replay active system prompt sections & active tool declarations in order
	const sections = new Map<string, string>();
	const tools = new Map<string, { name: string; chars: number }>();
	const baseTexts: string[] = [];

	view.entries.forEach((_entry, at) => {
		const contributions = view.contributions[at] ?? [];
		for (const msg of contributions) {
			if (msg.role === "system") {
				const text = typeof msg.content === "string" ? msg.content : msg.content.map((p) => p.text).join("");
				if (text !== "") baseTexts.push(text);
				for (const [k, v] of Object.entries(msg.sections ?? {})) {
					if (v === null) sections.delete(k);
					else sections.set(k, v);
				}
				for (const removed of msg.toolsRemoved ?? []) tools.delete(removed.name);
				for (const added of msg.toolsAdded ?? []) {
					tools.set(added.name, {
						name: added.name,
						chars: added.name.length + added.description.length + JSON.stringify(added.parameters ?? {}).length,
					});
				}
			}
		}
	});

	for (const base of baseTexts) add("system", base.length);
	for (const [key, text] of sections) {
		add(classifySection(key, text), text.length, 1);
	}
	for (const tool of tools.values()) {
		add(classifyTool(tool.name), tool.chars, 1);
	}

	// Count live conversation messages (user + assistant + toolResult)
	for (const msg of view.messages) {
		if (msg.role === "system") continue;
		add("messages", messageTextChars(msg.content), 1);
	}

	const totalChars = [...chars.values()].reduce((s, v) => s + v, 0);
	const estimatedTokens = Math.round(totalChars / 4);

	// Exact API usage from the newest completed assistant answer
	let lastUsage: { input: number; cacheRead: number; cacheWrite: number; output: number; totalTokens?: number } | undefined;
	for (let i = view.messages.length - 1; i >= 0; i--) {
		const msg = view.messages[i];
		if (msg && msg.role === "assistant" && msg.stopReason !== "aborted" && msg.stopReason !== "error") {
			const u = msg.usage;
			const promptSum = u.input + u.cacheRead + u.cacheWrite;
			if (promptSum > 0 || u.output > 0) {
				lastUsage = u;
				break;
			}
		}
	}

	const measuredTotal = lastUsage
		? lastUsage.totalTokens && lastUsage.totalTokens > 0
			? lastUsage.totalTokens
			: lastUsage.input + lastUsage.cacheRead + lastUsage.cacheWrite + lastUsage.output
		: 0;
	const isExactTotal = measuredTotal > 0 ? 1 : 0;
	const usedTokens = measuredTotal > 0 ? measuredTotal : estimatedTokens;

	const parts: BreakdownPart[] = [];
	if (totalChars > 0 && usedTokens > 0) {
		let assigned = 0;
		const active = ORDER.filter((k) => (chars.get(k) ?? 0) > 0);
		active.forEach((key, idx) => {
			const c = chars.get(key) ?? 0;
			const tokens =
				idx === active.length - 1 ? Math.max(0, usedTokens - assigned) : Math.round((c / totalChars) * usedTokens);
			assigned += tokens;
			const count = counts.get(key);
			parts.push({ key, tokens, chars: c, ...(count !== undefined ? { count } : {}) });
		});
	}

	const cache =
		lastUsage && lastUsage.input + lastUsage.cacheRead + lastUsage.cacheWrite > 0
			? { read: lastUsage.cacheRead, write: lastUsage.cacheWrite, input: lastUsage.input }
			: null;

	return { usedTokens, estimatedTokens, isExactTotal, parts, cache };
}

export default defineFacet((host) => {
	host.serve(
		ContextBreakdownApi,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const open = async (key: ConversationKey, ctx: Context): Promise<Conversation> => {
				const value = (await until(harness, (found: OpenHarness | undefined) => found !== undefined, ctx))!;
				const found = await value.durable.conversation(conversationId(key), ctx);
				if (found === undefined) throw invalid("args", `context-popover: no conversation ${key}`);
				return found;
			};
			return {
				snapshot: async ({ conversation }, ctx) => {
					const found = await open(conversation, ctx);
					const [view, agent] = await Promise.all([found.context(ctx), found.agent(ctx)]);
					const breakdown = computeBreakdown(view);
					const model = agent.model
						? {
								provider: agent.model.provider,
								modelId: agent.model.modelId,
								...(agent.thinkingLevel ? { thinkingLevel: agent.thinkingLevel } : {}),
							}
						: undefined;
					return { ...breakdown, ...(model ? { model } : {}) };
				},
			};
		},
		{ admit: admitBySessionAccess(ContextBreakdownApi) },
	);
});
