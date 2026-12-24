import type { GtkDrawingAreaProps } from "@gtkx/jsx/gtk";
import type { ReactNode } from "react";

/** The component that the behaviors-module configuration names for `GtkDrawingArea`. */
const captioned =
    (Component: (props: GtkDrawingAreaProps) => ReactNode) =>
    (props: GtkDrawingAreaProps): ReactNode => <Component tooltipText={props.accessibleLabel} {...props} />;

export { captioned };
