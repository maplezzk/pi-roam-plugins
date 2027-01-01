// Pure message board helpers: @mention parsing, wake target resolution, alert detection, and name validation.

export interface SwarmMentions {
	members: string[];
	groups: string[];
	channels: string[];
	all: boolean;
}

export interface MentionableMember {
	readonly name: string;
	readonly group?: string;
	readonly channels: readonly string[];
	readonly state: string;
	readonly conversation?: string;
}

export interface ParsedChannelToken {
	readonly name: string;
}

const VALID_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/;
const MENTION_TOKEN_RE = /(?:^|[\s([{"'`:,;])@(#?[a-zA-Z0-9][a-zA-Z0-9._-]*)/g;

/** Clip a string to at most `max` characters with an ellipsis. */
export function clip(value: string, max: number): string {
	return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Return a short alphanumeric ID safe for git branch names and folder segments. */
export function makeShortId(raw: string): string {
	const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "").replace(/^swarm-/, "");
	return (cleaned || "swarm").slice(0, 8);
}

/** Validate a member or channel name. */
export function assertValidName(raw: string, kind: "member" | "channel" | "group"): string {
	const trimmed = raw.trim();
	if (!VALID_NAME_RE.test(trimmed)) {
		throw new Error(`Invalid ${kind} name "${raw}": use 1-48 chars of letters, digits, ".", "_" or "-".`);
	}
	return trimmed;
}

/** Detect completion or alert messages for the alerts-only filter and immediate wakes. */
export function isAlertOrDoneMessage(text: string): boolean {
	return (
		/^\s*(?:@[^\s]+\s+)*\[(?:done|stopped)\]/i.test(text) ||
		/\b(error|failed|blocked|stall|stuck|timeout|超时|失败|阻塞|告警|提醒)\b/i.test(text)
	);
}

/** Parse `@name`, `@group`, `@all`, and `@#channel` mentions against current swarm rosters. */
export function parseMentions(
	text: string,
	memberNames: ReadonlySet<string>,
	groupNames: ReadonlySet<string>,
	channelNames: ReadonlySet<string>,
): SwarmMentions {
	const members = new Set<string>();
	const groups = new Set<string>();
	const channels = new Set<string>();
	let all = false;

	MENTION_TOKEN_RE.lastIndex = 0;
	for (const match of text.matchAll(MENTION_TOKEN_RE)) {
		const rawToken = match[1];
		if (!rawToken) continue;
		const token = rawToken.replace(/[.,;:!?)'"\]]+$/, "");
		if (!token) continue;
		if (token === "all") {
			all = true;
			continue;
		}
		if (token.startsWith("#")) {
			const ch = token.slice(1);
			if (ch && channelNames.has(ch)) channels.add(ch);
			continue;
		}
		if (token === "coordinator" || memberNames.has(token)) {
			members.add(token);
			continue;
		}
		if (groupNames.has(token)) {
			groups.add(token);
		}
	}

	return {
		members: [...members],
		groups: [...groups],
		channels: [...channels],
		all,
	};
}

/**
 * Resolve which recipients should be woken by a board post.
 * Never wakes the author; `@all` and `@#channel` skip `killed` / `done` members.
 * Explicit `@member` wakes active/idle/planned/working members (skips `killed`).
 */
export function resolveWakeTargets(
	author: string,
	channel: string,
	mentions: SwarmMentions,
	members: readonly MentionableMember[],
): string[] {
	const targets = new Set<string>();
	const isAlive = (m: MentionableMember) => m.state !== "killed" && m.state !== "done";

	if (mentions.all) {
		if (author !== "coordinator") targets.add("coordinator");
		for (const m of members) {
			if (m.name !== author && isAlive(m)) targets.add(m.name);
		}
	}

	for (const ch of mentions.channels) {
		if (ch !== channel && !mentions.all) {
			// Mentioning @#channel wakes members subscribed to that channel.
		}
		for (const m of members) {
			if (m.name !== author && isAlive(m) && m.channels.includes(ch)) targets.add(m.name);
		}
	}

	for (const group of mentions.groups) {
		for (const m of members) {
			if (m.name !== author && isAlive(m) && m.group === group) targets.add(m.name);
		}
	}

	for (const name of mentions.members) {
		if (name === author) continue;
		if (name === "coordinator") {
			targets.add("coordinator");
			continue;
		}
		const found = members.find((m) => m.name === name);
		if (found && found.state !== "killed") targets.add(name);
	}

	return [...targets];
}
