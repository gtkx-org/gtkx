import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkEventControllerKey } from "@gtkx/jsx/gtk";
import { useState } from "react";

const ESCAPE_KEYVAL = Gdk.KEY_Escape;

/** Keeps an Escape that the content leaves unhandled from the widgets around it. */
const EscapeGuard = (): ReactNode => (
    <GtkEventControllerKey
        propagationPhase={Gtk.PropagationPhase.BUBBLE}
        onKeyPressed={(keyval) => keyval === ESCAPE_KEYVAL}
    />
);

const isFocusInside = (content: Gtk.Widget | null): boolean => {
    const focus = content?.getRoot()?.getFocus() ?? null;

    return content !== null && focus !== null && (focus === content || focus.isAncestor(content));
};

/** Keeps Escape from an `AdwDialog` whose content does not have the focus, where an {@link EscapeGuard} misses it. */
const OuterEscapeGuard = (): ReactNode => {
    const [controller, setController] = useState<Gtk.EventControllerKey | null>(null);

    return (
        <GtkEventControllerKey
            ref={setController}
            propagationPhase={Gtk.PropagationPhase.CAPTURE}
            onKeyPressed={(keyval) => {
                const dialog = controller?.getWidget();

                return keyval === ESCAPE_KEYVAL && dialog instanceof Adw.Dialog && !isFocusInside(dialog.getChild());
            }}
        />
    );
};

export { EscapeGuard, OuterEscapeGuard };
