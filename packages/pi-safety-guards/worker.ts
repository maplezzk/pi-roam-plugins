// Pi Roam 1.12 worker facet for pi-safety-guards: intercepts `bash` calls via `ToolTask.beforeTool`
// using ~/.pi/agent/extensions/pi-safety-guards/config.json.
// - `block`: immediately refuses the call.
// - `confirm`: raises an interactive `SafetyConfirm` card under the call & in the Inbox,
//   parking the call on `RequestSettled` until a person approves or declines (survives restarts).
// - `warn`: lets the call run and appends the warning in `afterTool`.
import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { contribute, defineFacet, type JsonValue, type RequestId } from "@earendil-works/pi-roam/v1";
import {
	defineExtension,
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { BECAUSE_MAX, COMMAND_MAX, SafetyConfirm } from "./contract.ts";
import { safetyGuardsPlugin } from "./plugin.ts";
import { configPath, loadConfig } from "./src/config.ts";
import { type CompiledRule, compileRules, evaluateRules } from "./src/engine.ts";
import { i18n } from "./src/i18n.ts";

type Asked = { readonly request: RequestId; readonly command: string };
const ASKED = safetyGuardsPlugin.id("asked");
const WHY = "Bash 安全规则需要你确认后才会执行此命令。";

let cachedKey = "";
let cachedRules: readonly CompiledRule[] = [];

async function ensureRules(): Promise<{ rules: readonly CompiledRule[]; error?: string }> {
	try {
		const path = configPath();
		if (!existsSync(path)) {
			cachedKey = "missing";
			cachedRules = [];
			return { rules: [] };
		}
		const st = statSync(path);
		const key = `${path}:${st.mtimeMs}:${st.size}`;
		if (key !== cachedKey) {
			cachedRules = await compileRules(loadConfig(path), dirname(path));
			cachedKey = key;
		}
		return { rules: cachedRules };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { rules: [], error: msg };
	}
}

function isAllow(result: JsonValue | undefined): boolean {
	return typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}

function approved({ status, result }: RequestSettledValue): boolean {
	return status === "resolved" && isAllow(result);
}

function refusalText({ status }: Pick<RequestSettledValue, "status">, details: string): string {
	if (status === "expired") return `审批已超时，未执行。\n${details}`;
	if (status === "closed") return `审批请求已关闭，未执行。\n${details}`;
	return i18n.t("confirmationRejected", { details });
}

export default defineFacet((host) => {
	const warnings = new Map<string, string>();
	contribute(host, safetyGuardsPlugin.id("guard"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: safetyGuardsPlugin.id("bash-guard"),
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							if (call.name !== "bash") return undefined;
							const loaded = await ensureRules();
							if (loaded.error !== undefined) {
								return { block: i18n.t("configLoadFailed", { error: loaded.error }) };
							}
							if (loaded.rules.length === 0) return undefined;
							const command = typeof call.arguments?.command === "string"
								? call.arguments.command
								: String(call.arguments?.command ?? "");
							const env = await api.env(context).catch(() => undefined);
							const cwd = env?.cwd ?? process.cwd();
							let decision: Awaited<ReturnType<typeof evaluateRules>>;
							try {
								decision = await evaluateRules(loaded.rules, command, cwd, []);
							} catch (err) {
								return { block: err instanceof Error ? err.message : String(err) };
							}
							if (decision === undefined) return undefined;
							const details = decision.matches
								.map((rule) => {
									const msg = rule.message ? i18n.text(rule.message) : i18n.t("ruleMatched", { id: rule.id });
									const evidence = decision!.pathEvidence.get(rule.id);
									return evidence?.paths?.length ? `${msg} (${evidence.paths.join(", ")})` : msg;
								})
								.join("\n");
							if (decision.action === "block") {
								return { block: i18n.t("blocked", { details }) };
							}
							if (decision.action === "confirm") {
								const asked = await api.memo<Asked>(ASKED, context);
								if (asked !== undefined && asked.command !== command) {
									return { block: "命令在等待审批期间发生变化，已拒绝执行。" };
								}
								if (command.length > COMMAND_MAX) {
									return { block: `命令过长（${command.length} 字符），无法完整展示确认。\n${details}` };
								}
								const settled =
									asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
								if (settled?.kind === "value") {
									if (!approved(settled.value)) return { block: refusalText(settled.value, details) };
									const warnMatches = decision.matches.filter((r) => r.action === "warn");
									if (warnMatches.length > 0) {
										const warnText = warnMatches
											.map((r) => (r.message ? i18n.text(r.message) : i18n.t("ruleMatched", { id: r.id })))
											.join("\n");
										warnings.set(call.id, `[pi-safety-guards warn]\n${warnText}`);
									}
									return undefined;
								}
								const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
								const input = { command, because: details.slice(0, BECAUSE_MAX) };
								let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
								try {
									receipt = await raiseAsAgents(
										SafetyConfirm,
										{ input, why: WHY },
										withRequestInvocation(gated, context),
									);
								} catch (error) {
									if (asked === undefined) throw error;
									return { sleep: { signals: [RequestSettled.key(asked.request)] } };
								}
								if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, command }, context);
								if (receipt.status !== "open" && receipt.status !== "resolved") {
									return { block: refusalText({ status: receipt.status }, details) };
								}
								return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
							}
							warnings.set(call.id, `[pi-safety-guards warn]\n${details}`);
							return undefined;
						},
						afterTool: (call, result) => {
							const warning = warnings.get(call.id);
							if (warning === undefined) return undefined;
							warnings.delete(call.id);
							const prev = Array.isArray(result.output) ? result.output : [];
							return {
								...result,
								output: [...prev, { type: "text", text: `\n\n${warning}` }],
							};
						},
					}),
				],
			}),
		]);
	});
});
