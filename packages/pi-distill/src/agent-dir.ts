import { homedir } from "node:os";
import { join } from "node:path";

export function getAgentDir(): string {
	const env = process.env.PI_CODING_AGENT_DIR?.trim();
	if (!env) return join(homedir(), ".pi", "agent");
	if (env === "~") return homedir();
	if (env.startsWith("~/")) return join(homedir(), env.slice(2));
	return env;
}
