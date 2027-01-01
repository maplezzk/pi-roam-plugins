// Request contract for interactive `confirm` approvals raised by `pi-safety-guards`.
import { bool, obj, participant, str } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { safetyGuardsPlugin } from "./plugin.ts";

export const COMMAND_MAX = 20_000;
export const BECAUSE_MAX = 800;

/** Interactive approval request shown under the parked bash call and in the Inbox. */
export const SafetyConfirm = safetyGuardsPlugin.request("confirm", {
	version: 1,
	input: obj({ command: str({ max: COMMAND_MAX }), because: str({ max: BECAUSE_MAX }) }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// Wakes the parked call directly via `RequestSettled` without starting an extra turn.
	notice: false,
	title: messages.message("requestTitle"),
	describe: ({ command, because }) => `${because}\n\nRun: ${command}`,
	waiting: "等待确认是否执行此命令",
});
