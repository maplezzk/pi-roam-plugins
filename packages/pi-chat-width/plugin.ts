import { oneOf, plugin } from "@earendil-works/pi-roam/v1";

export const chatWidthPlugin = plugin("zzk.chat-width");

export type WidthOption = "70%" | "80%" | "90%" | "100%" | "default";

export const ChatWidth = chatWidthPlugin.preference<WidthOption>("width", {
	version: 1,
	schema: oneOf("70%", "80%", "90%", "100%", "default"),
	default: "80%",
});
