import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	preferenceView,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect } from "react";
import { ChatWidth, chatWidthPlugin, type WidthOption } from "./plugin.ts";
import "./width.css";

const messages = chatWidthPlugin.messages({
	en: {
		group: "Transcript",
		title: "Chat width",
		hint: "How wide the conversation column is on desktop",
		option: (value: WidthOption): string =>
			value === "default" ? "Default (832px)" : value === "100%" ? "100% (Full width)" : value,
	},
	"zh-Hans": {
		group: "对话记录",
		title: "对话宽度",
		hint: "控制桌面端对话正文与输入框的宽度比例（窄屏自动保底）",
		option: (value: WidthOption): string =>
			value === "default" ? "原生 (832px)" : value === "100%" ? "100% (全宽)" : value,
	},
});

const OPTIONS: readonly WidthOption[] = ["70%", "80%", "90%", "100%", "default"];

function WidthPicker(named: PreferenceControlProps) {
	const [width, set] = usePreference(ChatWidth);
	const { t } = useMessages(messages);
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": ChatWidth.name }}
			onPick={set}
			options={OPTIONS.map((value) => ({ value, label: t("option", value) }))}
			value={width}
			{...named}
		/>
	);
}

function WidthSync() {
	const [width] = usePreference(ChatWidth);
	useEffect(() => {
		document.documentElement.dataset.zzkChatWidth = width;
		return () => {
			delete document.documentElement.dataset.zzkChatWidth;
		};
	}, [width]);
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, WidthSync);
	preferenceView(self, {
		preference: ChatWidth,
		title: messages.message("title"),
		group: messages.message("group"),
		description: messages.message("hint"),
		component: WidthPicker,
	});
});
