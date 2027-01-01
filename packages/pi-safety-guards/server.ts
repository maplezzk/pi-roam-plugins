import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { SafetyConfirm, SafetyGuardsSettingsApi } from "./contract.ts";
import {
	readSafetyGuardsSettings,
	saveSafetyGuardsJson,
	saveSafetyGuardsRules,
} from "./src/settings-store.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [SafetyConfirm]);
	host.serve(
		SafetyGuardsSettingsApi,
		() => ({
			load: () => readSafetyGuardsSettings(),
			save: (input) => {
				if (input.mode === "json") {
					return saveSafetyGuardsJson(input.rawJson ?? "");
				}
				return saveSafetyGuardsRules(input.rules ?? []);
			},
		}),
		{ admit: admitOwner },
	);
});
