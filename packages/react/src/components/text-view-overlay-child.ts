import type { ReactNode } from "react";
import type { GtkTextViewOverlayChildProps } from "../prop-types.js";
import { OVERLAY_CHILD_TYPE } from "../utils/text-view-overlay.js";
import { createElementComponent } from "./element.js";
import { nameComponent } from "./named-component.js";

/**
 * Puts a widget in the `overlay` of a `GtkTextView` at a place over its text, where it scrolls with the text. The widget
 * gets its minimum size, and later ones are drawn over earlier ones. A press on it also reaches the text view, which moves
 * its cursor there.
 *
 * @example
 * ```tsx
 * const startOfLine = (view: Gtk.TextView, line: number) =>
 *     view.getIterLocation(view.getBuffer().getIterAtLine(line)[1]);
 *
 * <GtkTextView
 *     overlay={tasks.map(({ line, title }) => (
 *         <GtkTextViewOverlayChild key={title} position={(view) => startOfLine(view, line)}>
 *             <GtkCheckButton accessibleLabel={title} />
 *         </GtkTextViewOverlayChild>
 *     ))}
 * >
 *     <GtkTextBuffer>{note}</GtkTextBuffer>
 * </GtkTextView>
 * ```
 */
const GtkTextViewOverlayChild: (props: GtkTextViewOverlayChildProps) => ReactNode = nameComponent(
    createElementComponent<GtkTextViewOverlayChildProps>(OVERLAY_CHILD_TYPE),
    "GtkTextViewOverlayChild",
);

export { GtkTextViewOverlayChild };
