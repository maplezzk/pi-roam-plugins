import __catalog0 from "../locales/index.json" with { type: "json" };
import { createTranslator, loadCatalog } from "./i18n-shim.ts";
export const i18n = createTranslator(__catalog0);
