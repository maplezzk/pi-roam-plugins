// The head script (see `server.ts`), and the attribute it puts on `<html>` for the stylesheet.

const STEADY = "data-tenpi-steady-scroll";

/** Only WebKit (Apple vendor or -apple-system-body font support): Chromium keeps the reader's row well. */
export const HEAD_SCRIPT = `(() => {
	try {
		const isWebKit = navigator.vendor.startsWith("Apple") || CSS.supports("font", "-apple-system-body");
		if (!isWebKit || !CSS.supports("overflow-anchor", "auto")) return;
		const supports = CSS.supports.bind(CSS);
		CSS.supports = (...asked) => {
			if (asked.length >= 1 && typeof asked[0] === "string" && (asked[0] === "overflow-anchor" || asked[0].includes("overflow-anchor"))) {
				return false;
			}
			return supports(...asked);
		};
		document.documentElement.setAttribute("${STEADY}", "");
	} catch {}
})();`;

/** Whether this page needs the head script and was loaded without it. */
export function missing(): boolean {
	const isWebKit = navigator.vendor.startsWith("Apple") || CSS.supports("font", "-apple-system-body");
	return (
		isWebKit &&
		CSS.supports("overflow-anchor", "auto") &&
		!document.documentElement.hasAttribute(STEADY)
	);
}
