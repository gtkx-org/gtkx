import type { ReactNode } from "react";
import { GtkDropDown } from "@gtkx/jsx/gtk";
import type { DropDownBaseProps } from "./internal/drop-down.js";
import type { DropDownProps } from "./types.js";
import { DropDownBase } from "./internal/drop-down.js";

/** Call signature of {@link DropDown}, generic in the item value, section value and item id types. */
type DropDownComponent = <T = unknown, S = unknown, I extends string = string>(
    props: DropDownProps<T, S, I>,
) => ReactNode;

/**
 * Renders a `Gtk.DropDown` backed by a collection model, with customizable renderers for the
 * collapsed display, popup rows, and popup section headers, and controlled selection. Without
 * `future.v3UseGlitter`, GTK names the drop-down after the item its button shows, even when it has an
 * `accessibleLabel`; to give it a fixed name there, pass a visible label in `accessibleLabelledBy`.
 */
const DropDown: DropDownComponent = function DropDown(props: DropDownBaseProps): ReactNode {
    return <DropDownBase {...props} component={GtkDropDown} componentName="DropDown" />;
} as DropDownComponent;

export { DropDown };
