import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { DistillSettingsApi } from "./contract.ts";
import { messages } from "./messages.ts";
import { DistillConfigValidationError, loadDistillSettings, saveDistillSettings } from "./settings-store.ts";

export default defineFacet((host) => {
	host.serve(
		DistillSettingsApi,
		() => ({
			load: async () => loadDistillSettings(),
			save: async (args) => {
				try {
					return saveDistillSettings(args);
				} catch (err) {
					const detail =
						err instanceof DistillConfigValidationError
							? err.message
							: err instanceof Error
								? err.message
								: String(err);
					throw invalid("args", detail, { message: messages.message("saveFailedDetail", detail) });
				}
			},
		}),
		{ admit: admitOwner },
	);
});
