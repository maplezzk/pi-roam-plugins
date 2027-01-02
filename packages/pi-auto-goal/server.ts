import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import {
	type AutoGoalSaveInput,
	AutoGoalSettingsApi,
	type AutoGoalSettingsSnapshot,
} from "./contract.ts";
import {
	configPath,
	DEFAULT_AUTO_GOAL_CONFIG,
	loadConfigDocument,
	parseConfig,
	parseConfigJson,
	saveConfig,
} from "./src/config.ts";
import { loadRoamSettings, roamSettingsPath, saveRoamSettings } from "./src/roam-settings.ts";

function buildSnapshot(path = configPath()): AutoGoalSettingsSnapshot {
	const doc = loadConfigDocument(path);
	const roam = loadRoamSettings(roamSettingsPath(path));
	return {
		configPath: doc.configPath,
		exists: doc.exists,
		config: doc.config,
		defaults: { ...DEFAULT_AUTO_GOAL_CONFIG },
		rawJson: doc.rawJson,
		thinkingLevel: roam.thinkingLevel,
		...(doc.warning !== undefined ? { warning: doc.warning } : {}),
	};
}

function errorMessage(error: unknown): string {
	return error instanceof Error && error.message ? error.message : String(error);
}

export default defineFacet((host) => {
	host.serve(
		AutoGoalSettingsApi,
		() => ({
			load: async (): Promise<AutoGoalSettingsSnapshot> => buildSnapshot(),
			save: async (input: AutoGoalSaveInput): Promise<AutoGoalSettingsSnapshot> => {
				const path = configPath();
				let validated;
				try {
					if (input.rawJson !== undefined) {
						validated = parseConfigJson(input.rawJson);
					} else if (input.config !== undefined) {
						validated = parseConfig(input.config);
					} else {
						throw new Error("Either config or rawJson must be provided");
					}
					saveConfig(validated, path);
					if (input.thinkingLevel !== undefined) {
						saveRoamSettings({ thinkingLevel: input.thinkingLevel }, roamSettingsPath(path));
					}
				} catch (error) {
					throw invalid("args", `auto-goal: ${errorMessage(error)}`);
				}
				return buildSnapshot(path);
			},
		}),
		{ admit: admitOwner },
	);
});
