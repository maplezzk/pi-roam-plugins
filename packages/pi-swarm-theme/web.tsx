import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { RailFootView, RailView } from "@earendil-works/pi-roam/v1/web/coding";
import { messages } from "./messages.ts";
import { SwarmRailFootView, SwarmRailView } from "./rail.tsx";
import "./shell.css";
import "./theme.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(Components, [
		componentOf(RailView, SwarmRailView, { replaces: true }),
		componentOf(RailFootView, SwarmRailFootView, { replaces: true }),
	]);
});
