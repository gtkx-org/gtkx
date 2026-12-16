import type { Css } from "./create-css.js";
import { libraryInstance } from "./instance.js";

/**
 * The `css` of a component library's modules, which the GTKX CLI loads in place of the application's. Its classes rank
 * below the application's styles, so an application rule overrides a library rule whatever their order and specificity.
 */
const css: Css["css"] = libraryInstance.css;
/** The `cx` of a component library's modules, which the GTKX CLI loads in place of the application's. */
const cx: Css["cx"] = libraryInstance.cx;
/**
 * The `injectGlobal` of a component library's modules, which the GTKX CLI loads in place of the application's. Its rules
 * rank below the application's styles.
 */
const injectGlobal: Css["injectGlobal"] = libraryInstance.injectGlobal;

export { css, cx, injectGlobal };
