// Pi Roam 1.12 worker facet for pi-safety-guards: intercepts `bash` calls via `ToolTask.beforeTool`
// using the exact config at ~/.pi/agent/extensions/pi-safety-guards/config.json.
import { dirname } from "node:path";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { safetyGuardsPlugin } from "./plugin.ts";
import { loadConfigDocument } from "./src/config.ts";
import { type CompiledRule, compileRules, evaluateRules } from "./src/engine.ts";
import { i18n } from "./src/i18n.ts";

let cachedMtime = -1;
let cachedRules: readonly CompiledRule[] = [];
let cachedError: string | undefined;

async function ensureRules(): Promise<{ rules: readonly CompiledRule[]; error?: string }> {
	try {
		const doc = loadConfigDocument();
		const mtime = doc.exists ? Date.now() : 0;
		if (!doc.exists) {
			cachedMtime = 0;
			cachedRules = [];
			cachedError = undefined;
			return { rules: [] };
		}
		if (cachedMtime === -1 || doc.raw.length !== cachedMtime) {
			cachedRules = await compileRules(doc.config, dirname(doc.path));
			cachedMtime = doc.raw.length;
			cachedError = undefined;
		}
		return { rules: cachedRules };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		cachedError = msg;
		return { rules: [], error: msg };
	}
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
							if (call.toolName !== "bash") return undefined;
							const loaded = await ensureRules();
							if (loaded.error !== undefined) {
								return { block: i18n.t("configLoadFailed", { error: loaded.error }) };
							}
							if (loaded.rules.length === 0) return undefined;
							const command = String((call.arguments as { command?: unknown })?.command ?? "");
							const env = await api.env(context).catch(() => undefined);
							const cwd = env?.cwd ?? process.cwd();
							let decision: Awaited<ReturnType<typeof evaluateRules>>;
							try {
								decision = await evaluateRules(loaded.rules, command, cwd, []);
							} catch (err) {
								const reason = err instanceof Error ? err.message : String(err);
								return { block: reason };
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
								// Non-interactive worker hook: fail closed with clear rule details.
								return { block: i18n.t("confirmationUnavailable", { details }) };
							}
							warnings.set(call.toolCallId, `[pi-safety-guards warn]\n${details}`);
							return undefined;
						},
						afterTool: (call, result) => {
							const warning = warnings.get(call.toolCallId);
							if (warning === undefined) return undefined;
							warnings.delete(call.toolCallId);
							return {
								...result,
								content: [...result.content, { type: "text", text: `\n\n${warning}` }],
							};
						},
					}),
				],
			}),
		]);
	});
});
