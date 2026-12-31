import type { Css } from "./create-css.js";
import { instance, libraryInstance } from "./instance.js";

const injectGlobalFor: Css["injectGlobalFor"] = instance.injectGlobalFor;
const injectLibraryGlobal: Css["injectGlobal"] = libraryInstance.injectGlobal;
const injectLibraryGlobalFor: Css["injectGlobalFor"] = libraryInstance.injectGlobalFor;

export { createRuleLoader } from "./provider.js";
export { scopedRule, serializeDeclarations } from "./scoped-rule.js";
export { injectGlobalFor, injectLibraryGlobal, injectLibraryGlobalFor };
