import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { SafetyConfirm } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	requestForm(self, SafetyConfirm);
	self.contribute(Translations, messages.translations);
});
