import { createTranslator, loadCatalog } from "./i18n-shim.ts";
export const i18n = createTranslator(loadCatalog(new URL("../locales/index.json", import.meta.url)));
