import type { Css } from "./create-css.js";
import { instance, libraryInstance } from "./instance.js";

const injectGlobalFor: Css["injectGlobalFor"] = instance.injectGlobalFor;
/**
 * Inserts unscoped GTK4 styles that a component library ships. They rank below the application's styles, so an
 * application rule overrides a library rule whatever their order and specificity, as it overrides Adwaita's.
 */
const injectLibraryGlobal: Css["injectGlobal"] = libraryInstance.injectGlobal;
/**
 * Removes the library styles injected for `owner` and returns an {@link injectLibraryGlobal} whose styles belong to
 * `owner`. They keep the position of the owner's first styles.
 */
const injectLibraryGlobalFor: Css["injectGlobalFor"] = libraryInstance.injectGlobalFor;

export { attachParsingErrorLogger, registerProviderForDefaultDisplay } from "./provider.js";
export { scopedRule } from "./scoped-rule.js";
export { injectGlobalFor, injectLibraryGlobal, injectLibraryGlobalFor };
