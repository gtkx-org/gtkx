import type { Css } from "./create-css.js";
import { instance } from "./instance.js";

/**
 * Serializes and inserts GTK4 styles, returning their generated class. Interpolating a generated class includes its
 * declarations. Keyframe names are global, so give them an application or component prefix.
 */
const css: Css["css"] = instance.css;
/**
 * Combines class names and merges generated styles. Keeps non-empty class names and drops boolean, `null` and
 * `undefined` arguments, so `canSave && "suggested-action"` adds the class only while `canSave` holds. When several
 * generated classes are combined, their declarations merge into one class, and later arguments win on conflicting
 * declarations. As within one `css` call, nested selectors and `@media` blocks follow all plain declarations, so an
 * earlier argument's `@media` rule still overrides a later argument's plain declaration while its query matches. Give
 * the later class its own `@media` rule when it must win there too:
 *
 * ```ts
 * import { css, cx } from "@gtkx/css";
 *
 * const chip = css`
 *     background: alpha(var(--accent-bg-color), 0.15);
 *     @media (prefers-color-scheme: dark) {
 *         background: alpha(var(--accent-bg-color), 0.35);
 *     }
 * `;
 *
 * const warning = css`
 *     background: alpha(var(--warning-bg-color), 0.2);
 *     @media (prefers-color-scheme: dark) {
 *         background: alpha(var(--warning-bg-color), 0.35);
 *     }
 * `;
 *
 * const unsaved = cx(chip, warning);
 * ```
 *
 * Classes that a component library generates rank below the application's, as its rules do. They merge only with each
 * other, so where a library class and an application class set the same declaration, the application's wins whatever
 * the order of the arguments.
 */
const cx: Css["cx"] = instance.cx;
/**
 * Inserts unscoped GTK4 styles. As in Emotion, styles whose text was inserted before are skipped, so inserting them
 * again does not make them win over styles inserted since. Set a value that changes while the app runs, such as a
 * theme color, through a widget's `style` prop instead. When you edit a module's rules under `gtkx dev`, the earlier
 * ones stay beside the edited ones until the app restarts.
 *
 * The styles stay until the app ends, also after the component that inserted them unmounts. When they belong to one part
 * of the app, such as the page of a plugin, nest the same selectors in a `css` class on its root widget instead: they
 * then apply only to the widgets inside it, and to none once it unmounts.
 */
const injectGlobal: Css["injectGlobal"] = instance.injectGlobal;

export { css, cx, injectGlobal };
