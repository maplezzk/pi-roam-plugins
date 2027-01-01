// Owner-only server facet exposing redacted ~/.pi/agent/extensions/pi-tool-supervisor/config.json settings.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { ToolSupervisorSettingsApi } from "./contract.ts";
import { readSupervisorSettings, saveSupervisorSettings } from "./src/settings-store.ts";

export default defineFacet((host) => {
	host.serve(
		ToolSupervisorSettingsApi,
		() => ({
			load: () => readSupervisorSettings(),
			save: (input) => saveSupervisorSettings(input),
		}),
		// untraced prevents write-only newApiKey inputs from entering RPC traces.
		{ admit: admitOwner, untraced: true },
	);
});
