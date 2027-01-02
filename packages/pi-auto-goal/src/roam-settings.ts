import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configPath } from "./config.ts";

export type AutoGoalThinkingLevel = "" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface AutoGoalRoamSettings {
	thinkingLevel: AutoGoalThinkingLevel;
}

const VALID_THINKING_LEVELS = new Set<string>([
	"",
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
]);

export function roamSettingsPath(baseConfigPath = configPath()): string {
	return join(dirname(baseConfigPath), "roam-settings.json");
}

export function loadRoamSettings(path = roamSettingsPath()): AutoGoalRoamSettings {
	try {
		if (!existsSync(path)) return { thinkingLevel: "" };
		const raw = JSON.parse(readFileSync(path, "utf8")) as { thinkingLevel?: unknown };
		if (typeof raw?.thinkingLevel === "string" && VALID_THINKING_LEVELS.has(raw.thinkingLevel)) {
			return { thinkingLevel: raw.thinkingLevel as AutoGoalThinkingLevel };
		}
		return { thinkingLevel: "" };
	} catch {
		return { thinkingLevel: "" };
	}
}

export function saveRoamSettings(next: AutoGoalRoamSettings, path = roamSettingsPath()): void {
	const level = VALID_THINKING_LEVELS.has(next.thinkingLevel) ? next.thinkingLevel : "";
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
	const body = level ? `${JSON.stringify({ thinkingLevel: level }, null, 2)}\n` : "{}\n";
	try {
		writeFileSync(tmp, body, { encoding: "utf8", mode: 0o600 });
		renameSync(tmp, path);
	} catch (err) {
		try {
			unlinkSync(tmp);
		} catch {
			// best-effort cleanup
		}
		throw err;
	}
}
