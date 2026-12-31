// The automation plugin on a session's worker: the schedule tools (`tools.ts`) through the automation tools thing in
// effect, each while its switch is on (`switchedTools`), in the kind's namespace `badlogic__automation__tools` with its
// own make, config and switch. Code mode lists the namespace in every request in one line; how to use it comes on
// demand (`api("badlogic__automation__tools")`).

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionSettings, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { AUTOMATION_SWITCHES, AutomationToolsKind } from "./contract.ts";
import { automationPlugin } from "./plugin.ts";
import { AUTOMATION_DESCRIPTION, AUTOMATION_INSTRUCTIONS, automationTools } from "./tools.ts";

export default defineFacet((host, self) => {
	const settingsRef: { value: { readonly known: boolean; readonly main?: ConversationKey } | undefined } = {
		value: undefined,
	};
	contribute(host, automationPlugin.id("settings"), (part) => {
		const settings = part.registry(SessionSettings);
		settingsRef.value = settings.value;
		part.on(settings, ({ value }) => {
			settingsRef.value = value;
		});
	});
	switchedTools(self, AutomationToolsKind, automationTools(settingsRef));
	switchesTools(self, AutomationToolsKind, {
		description: AUTOMATION_DESCRIPTION,
		instructions: AUTOMATION_INSTRUCTIONS,
		names: AUTOMATION_SWITCHES,
		seed: "Automation tools",
		scope: "main",
	});
});
