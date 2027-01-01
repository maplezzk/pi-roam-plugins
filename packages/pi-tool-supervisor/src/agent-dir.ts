import { homedir } from "node:os";
import { join } from "node:path";

export type ExtensionContext = {
	readonly cwd: string;
	readonly signal?: AbortSignal;
	readonly mode?: string;
	readonly hasUI?: boolean;
};

export type ToolCallEvent = {
	readonly toolName: string;
	readonly toolCallId: string;
	readonly input: Record<string, unknown>;
};

export type ToolResultEvent = {
	readonly toolName: string;
	readonly toolCallId: string;
	readonly content: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
	readonly details?: unknown;
	readonly isError?: boolean;
};

export function getAgentDir(): string {
	const env = process.env.PI_CODING_AGENT_DIR?.trim();
	if (!env) return join(homedir(), ".pi", "agent");
	if (env === "~") return homedir();
	if (env.startsWith("~/")) return join(homedir(), env.slice(2));
	return env;
}
