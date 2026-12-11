import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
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

const presentWithCaretAtEnd = (window: Gtk.Window): void => {
    window.present();
    const focus = window.getFocus();

    if (focus instanceof Gtk.Text) {
        focus.setPosition(TEXT_END_POSITION);
    }
};

const findTransients = (window: Gtk.Window): Gtk.Window[] =>
    mappedToplevels()
        .filter((toplevel) => toplevel.getTransientFor() === window)
        .toReversed();

/**
 * Presents the harness window after the windows its tree already opened over it, which are hidden
 * first and returned oldest first for `presentHarnessTransient`, because a compositor activates a
 * newly mapped window but not one that is presented again.
 */
const presentHarnessWindow = (window: Gtk.Window | null): Gtk.Window[] => {
    if (!window) {
        return [];
    }

    const transients = findTransients(window);

    for (const transient of transients) {
        transient.setVisible(false);
    }

    presentWithCaretAtEnd(window);

    return transients;
};

/**
 * Presents a window `presentHarnessWindow` returned. The compositor maps windows in the order their
 * first frames reach it and activates the last, so each must be shown before the next is presented.
 */
const presentHarnessTransient: (transient: Gtk.Window) => void = presentWithCaretAtEnd;

export { createHarnessWindow, presentHarnessTransient, presentHarnessWindow };
