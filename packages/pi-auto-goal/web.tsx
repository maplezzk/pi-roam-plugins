import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { TaskAltIcon } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { messages } from "./messages.ts";
import { AUTO_GOAL_SECTION, AutoGoalSettingsSection } from "./settings-section.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	preferenceSection(self, {
		name: AUTO_GOAL_SECTION,
		title: messages.message("sectionTitle"),
		icon: TaskAltIcon,
		component: AutoGoalSettingsSection,
	});
});
