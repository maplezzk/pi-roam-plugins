// Pure helpers for the `/swarm` slash command: completion entries, parsing, and one-shot LLM prompt trigger.

export interface SwarmSlashCommandDef {
	readonly key: string;
	readonly label: string;
	readonly hintKey: "slashSwarmHint" | "slashDevE2eHint";
	readonly insert: string;
}

export const SWARM_SLASH_COMMANDS: readonly SwarmSlashCommandDef[] = [
	{
		key: "swarm",
		label: "swarm",
		hintKey: "slashSwarmHint",
		insert: "/swarm ",
	},
	{
		key: "swarm-dev-e2e",
		label: "swarm --preset dev-e2e",
		hintKey: "slashDevE2eHint",
		insert: "/swarm --preset dev-e2e ",
	},
];

export interface ParsedSwarmCommand {
	readonly preset?: string;
	readonly task: string;
	readonly rawArgs: string;
}

export const SWARM_SLASH_MARKER = "[zzk.my-swarm:/swarm]";

const LEADING_SENDER = /^<sender\s+([^>]*?)\/>\s*/;
const SENDER_KIND_PERSON = /\bkind="person"/;
const LEADING_CHAT = /^<chat>[\s\S]*?<\/chat>\s*/;
const SWARM_COMMAND = /^\/swarm(?:\s+([\s\S]*))?$/;
const PRESET_FLAG = /^--preset(?:=|\s+)(\S+)(?:\s+([\s\S]*))?$/;
const PRESET_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * Extracts user-authored text when a message starts with a Pi Roam `<sender .../>` header.
 * Returns `undefined` when the sender is explicitly non-person (subagent, agent, conversation, plugin).
 */
export function stripLeadingPersonHeader(text: string): string | undefined {
	let rest = text;
	const sender = LEADING_SENDER.exec(rest);
	if (sender !== null) {
		if (!SENDER_KIND_PERSON.test(sender[1] ?? "")) return undefined;
		rest = rest.slice(sender[0].length);
		const chat = LEADING_CHAT.exec(rest);
		if (chat !== null) rest = rest.slice(chat[0].length);
	}
	return rest;
}

/** Parses `/swarm [--preset <name>|--preset=<name>] [task]`. Returns `undefined` if not a `/swarm` command. */
export function parseSwarmSlashCommand(rawText: string): ParsedSwarmCommand | undefined {
	const stripped = stripLeadingPersonHeader(rawText);
	if (stripped === undefined) return undefined;
	const match = SWARM_COMMAND.exec(stripped);
	if (match === null) return undefined;
	const rawArgs = (match[1] ?? "").trim();
	if (rawArgs === "") return { task: "", rawArgs: "" };

	const flag = PRESET_FLAG.exec(rawArgs);
	if (flag !== null) {
		const candidate = flag[1] ?? "";
		if (!PRESET_NAME.test(candidate)) {
			return { task: rawArgs, rawArgs };
		}
		return {
			preset: candidate,
			task: (flag[2] ?? "").trim(),
			rawArgs,
		};
	}

	return { task: rawArgs, rawArgs };
}

/** Builds the one-request instruction appended to the trailing `/swarm` user message. */
export function buildSwarmSlashInstruction(
	parsed: ParsedSwarmCommand,
	activeSwarmIds: readonly string[] = [],
): string {
	const lines: string[] = [SWARM_SLASH_MARKER];
	const presetArg = parsed.preset ? `, preset: "${parsed.preset}"` : "";
	if (parsed.task) {
		const suggestedTitle = parsed.task.replace(/\s+/g, " ").slice(0, 60);
		lines.push(
			`The user invoked /swarm to trigger the zzk.my-swarm plugin. Call \`tools.zzk__my_swarm__swarm__start({ title: ${JSON.stringify(suggestedTitle)}${presetArg} })\` now.`,
		);
	} else {
		lines.push(
			`The user invoked /swarm to trigger the zzk.my-swarm plugin with no task yet. Call \`tools.zzk__my_swarm__swarm__start({ title: "My Swarm"${presetArg} })\` (or inspect existing active board), confirm readiness concisely, and ask for the task/division of labor.`,
		);
	}
	if (parsed.preset) {
		lines.push(`Requested preset: "${parsed.preset}".`);
	}
	if (activeSwarmIds.length > 0) {
		lines.push(`Existing active swarm board(s) in this session: ${activeSwarmIds.join(", ")}.`);
	}
	lines.push(
		"If skill `my-swarm` is available, read its SKILL.md completely and follow its mode split, role boundaries, and gate flow.",
	);
	return lines.join("\n");
}

type TextBlock = { readonly type: "text"; readonly text: string };
type MessageLike = { readonly role?: unknown; readonly content?: unknown };

function extractLeadingText(content: unknown): string | undefined {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return undefined;
	for (const block of content) {
		if (
			block !== null &&
			typeof block === "object" &&
			"type" in block &&
			block.type === "text" &&
			"text" in block &&
			typeof block.text === "string"
		) {
			return block.text;
		}
		// Any non-text block before the first text block means this isn't a leading `/swarm` command.
		return undefined;
	}
	return undefined;
}

function contentContainsMarker(content: unknown): boolean {
	if (typeof content === "string") return content.includes(SWARM_SLASH_MARKER);
	if (!Array.isArray(content)) return false;
	return content.some(
		(block) =>
			block !== null &&
			typeof block === "object" &&
			"type" in block &&
			block.type === "text" &&
			"text" in block &&
			typeof block.text === "string" &&
			block.text.includes(SWARM_SLASH_MARKER),
	);
}

/**
 * Pure message transform for `GenerationTask.beforeRequest`.
 * Triggers only when the trailing message is a person `/swarm` command and is idempotent on retries.
 */
export function applySwarmSlashToMessages<M extends MessageLike>(
	messages: readonly M[],
	activeSwarmIds: readonly string[] = [],
): readonly M[] | undefined {
	if (messages.length === 0) return undefined;
	const last = messages[messages.length - 1]!;
	if (last.role !== "user") return undefined;
	if (contentContainsMarker(last.content)) return undefined;
	const leading = extractLeadingText(last.content);
	if (leading === undefined) return undefined;
	const parsed = parseSwarmSlashCommand(leading);
	if (parsed === undefined) return undefined;

	const note = buildSwarmSlashInstruction(parsed, activeSwarmIds);
	const nextLast: M =
		typeof last.content === "string"
			? { ...last, content: `${last.content}\n\n${note}` }
			: { ...last, content: [...(last.content as readonly unknown[]), { type: "text", text: `\n\n${note}` } satisfies TextBlock] };

	return [...messages.slice(0, -1), nextLast];
}
