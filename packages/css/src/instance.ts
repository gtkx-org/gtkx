import { STYLE_PROVIDER_PRIORITY_APPLICATION } from "@gtkx/gi/gtk";
import { createCss, createCssRegistry, type Css } from "./create-css.js";

const registry = createCssRegistry();
const instance: Css = createCss(registry, "gtkx", STYLE_PROVIDER_PRIORITY_APPLICATION);
const libraryInstance: Css = createCss(registry, "gtkx-library", STYLE_PROVIDER_PRIORITY_APPLICATION - 1);

export { instance, libraryInstance };
