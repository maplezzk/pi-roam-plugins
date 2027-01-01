import { readFileSync } from "node:fs";

export type Locale = "zh-CN" | "en-US";
export type NoticeLevel = "info" | "warning" | "error";

type Entry = Record<string, string>;
type Catalog = Record<string, Entry>;

export function loadCatalog(url: URL): Catalog {
	try {
		return JSON.parse(readFileSync(url, "utf-8")) as Catalog;
	} catch {
		return {};
	}
}

export function createTranslator(catalog: Catalog, preferred: Locale = "zh-CN") {
	const getLocale = (): Locale => preferred;
	const t = (key: string, params?: Record<string, string | number | boolean | undefined>): string => {
		const entry = catalog[key];
		const raw = entry?.[preferred] ?? entry?.["zh-CN"] ?? entry?.["en-US"] ?? key;
		if (!params) return raw;
		return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
			const value = params[name];
			return value === undefined ? match : String(value);
		});
	};
	const text = (msg: string | { "zh-CN": string; "en-US": string }): string =>
		typeof msg === "string" ? msg : (msg[preferred] ?? msg["zh-CN"] ?? msg["en-US"]);
	return { t, text, getLocale };
}
