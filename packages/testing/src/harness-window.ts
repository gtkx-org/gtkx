import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, useEffect } from "react";
import { mappedToplevels } from "./window-state.js";

type HarnessWindow = {
    window: Gtk.Window;
    content: Gtk.Box;
};

const HARNESS_WINDOW_WIDTH = 800;
const HARNESS_WINDOW_HEIGHT = 600;
/* TODO: Clip the content at the tallest window buffer GTK's cairo renderer can create, until a supported
 * GTK fails without crashing when it cannot create a taller one.
 * https://github.com/gtkx-org/gtkx/issues/1508
 */
const MAX_HARNESS_WINDOW_HEIGHT = 32_767;
const TEXT_END_POSITION = -1;

const heightLimitFor = (orientation: Gtk.Orientation): number =>
    orientation === Gtk.Orientation.VERTICAL ? MAX_HARNESS_WINDOW_HEIGHT : Number.POSITIVE_INFINITY;

const limitHeight = (content: Gtk.Widget): Gtk.LayoutManager =>
    Gtk.CustomLayout.new(
        () => content.getRequestMode(),
        (_widget, orientation, forSize) => {
            const [minimum, natural] = content.measure(orientation, forSize);
            const limit = heightLimitFor(orientation);

            return [Math.min(minimum, limit), Math.min(natural, limit), -1, -1];
        },
        (_widget, width, height, baseline) => {
            const [minimum] = content.measure(Gtk.Orientation.VERTICAL, width);
            content.allocate(width, Math.max(height, minimum), baseline, null);
        },
    );

const createHarnessWindow = (): HarnessWindow => {
    const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    const window = new Gtk.Window({
        defaultWidth: HARNESS_WINDOW_WIDTH,
        defaultHeight: HARNESS_WINDOW_HEIGHT,
        decorated: false,
        child: new Adw.Bin({ child: content, layoutManager: limitHeight(content) }),
    });

    return { window, content };
};

/**
 * Presents the harness window and runs the main loop until it has drawn, so that the compositor maps it before the
 * windows a tree opens over it, and activates those. It does not wait asynchronously: a promise that rejects before the
 * tree reads it would go unhandled.
 */
const presentHarnessWindow = (window: Gtk.Window | null): void => {
    if (window) {
        window.present();
        Gtk.testWidgetWaitForDraw(window);
    }
};

const placeCaretAtEnd = (window: Gtk.Window): void => {
    const focus = window.getFocus();

    if (focus instanceof Gtk.Text) {
        focus.setPosition(TEXT_END_POSITION);
    }
};

const focusInitialWidget = (window: Gtk.Window): void => {
    if (window.getFocus() === null) {
        window.childFocus(Gtk.DirectionType.TAB_FORWARD);
    }

    placeCaretAtEnd(window);
};

/**
 * Gives the harness window its initial focus, unless an effect of the tree has set one. GTK focuses the first focusable
 * widget of a window as it shows it, before its first layout, and the harness window is shown empty. The microtask runs
 * before that layout too, once React has made the commits that follow the first, such as one of an error boundary.
 */
const InitialFocus = ({ window }: { window: Gtk.Window }): ReactNode => {
    useEffect(() => {
        queueMicrotask(() => {
            focusInitialWidget(window);
        });
    }, [window]);

    return null;
};

/** The windows open over a window, oldest first. */
const findTransients = (window: Gtk.Window): Gtk.Window[] =>
    mappedToplevels()
        .filter((toplevel) => toplevel.getTransientFor() === window)
        .toReversed();

export { createHarnessWindow, findTransients, InitialFocus, placeCaretAtEnd, presentHarnessWindow };
