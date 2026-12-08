import { STYLE_PROVIDER_PRIORITY_APPLICATION } from "@gtkx/gi/gtk";
import { createCss, type Css } from "./create-css.js";

const instance: Css = createCss(STYLE_PROVIDER_PRIORITY_APPLICATION);
const libraryInstance: Css = createCss(STYLE_PROVIDER_PRIORITY_APPLICATION - 1);

export { instance, libraryInstance };
