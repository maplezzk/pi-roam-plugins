import {
	arr,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { contextPopoverPlugin } from "./plugin.ts";

export const PartCategory = oneOf(
	"messages",
	"system",
	"systemTools",
	"skills",
	"rules",
	"subagents",
	"plugins",
	"mcp",
);
export type PartCategory = Static<typeof PartCategory>;

export const BreakdownPart = obj({
	key: PartCategory,
	tokens: num(),
	chars: num(),
	count: opt(num()),
});
export type BreakdownPart = Static<typeof BreakdownPart>;

export const CacheUsage = obj({
	read: num(),
	write: num(),
	input: num(),
});
export type CacheUsage = Static<typeof CacheUsage>;

export const ModelInfo = obj({
	provider: str(),
	modelId: str(),
	thinkingLevel: opt(str()),
});
export type ModelInfo = Static<typeof ModelInfo>;

export const ContextBreakdown = obj({
	usedTokens: num(),
	estimatedTokens: num(),
	isExactTotal: num(), // 1 when scaled to API's measured lastRequest usage, 0 when char-estimated only
	parts: arr(BreakdownPart),
	cache: union([CacheUsage, nul()]),
	model: opt(ModelInfo),
});
export type ContextBreakdown = Static<typeof ContextBreakdown>;

export const ContextBreakdownApi = contextPopoverPlugin.remote("breakdown", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		snapshot: method(obj({ conversation: ConversationKey }), ContextBreakdown),
	},
	ticks: {
		read: { gives: ["snapshot"] },
	},
});
