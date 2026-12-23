import type { ReactNode } from "react";
import * as Pango from "@gtkx/gi/pango";
import { AdwComboRow } from "@gtkx/jsx/adw";
import type { DropDownBaseProps } from "./internal/drop-down.js";
import type { ComboRowProps } from "./types.js";
import { DropDownBase } from "./internal/drop-down.js";

/** Call signature of {@link ComboRow}, generic in the item value, section value and item id types. */
type ComboRowComponent = <T = unknown, S = unknown, I extends string = string>(
    props: ComboRowProps<T, S, I>,
) => ReactNode;

/**
 * Renders an `Adw.ComboRow` backed by a collection model, presenting the same choice as a
 * `DropDown` in the shape of a preferences row, with customizable renderers for the row
 * display, popup rows, and popup section headers, and controlled selection. Libadwaita names the row after its
 * `title`, through a labelled-by relation that outranks `accessibleLabel`; set `title`, or pass a visible label in
 * `accessibleLabelledBy`, to name it.
 */
const ComboRow: ComboRowComponent = ComboRowImpl as ComboRowComponent;

const ITEM_LABEL = { ellipsize: Pango.EllipsizeMode.END, maxWidthChars: 20, widthChars: 1 };

function ComboRowImpl(props: DropDownBaseProps): ReactNode {
    return <DropDownBase {...props} component={AdwComboRow} componentName="ComboRow" itemLabel={ITEM_LABEL} />;
}

export { ComboRow };
