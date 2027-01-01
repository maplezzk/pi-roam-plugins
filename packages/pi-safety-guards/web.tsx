import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { PolicyIcon, requestForm } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { SafetyConfirm } from "./contract.ts";
import { messages } from "./messages.ts";
import { SafetyGuardsSection } from "./settings-section.tsx";

export default defineFacet((_host, self) => {
	requestForm(self, SafetyConfirm);
	preferenceSection(self, {
		name: "safety-guards",
		title: messages.message("sectionTitle"),
		icon: PolicyIcon,
		component: SafetyGuardsSection,
	});
	self.contribute(Translations, messages.translations);
});
