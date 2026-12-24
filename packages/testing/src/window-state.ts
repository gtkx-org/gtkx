import * as Gtk from "@gtkx/gi/gtk";

const WINDOW_NOT_ALLOCATED = "it was never allocated a size";
const WINDOW_NOT_ACTIVATED = "it never became active";
const NO_WINDOW_ACTIVATED = "no window of the application ever became active";

const decidedWindows: WeakSet<Gtk.Window> = new WeakSet();

const canDisplayDeliverActivation = (window: Gtk.Window): boolean => window.getDisplay().getDefaultSeat() !== null;
const isWindow = (widget: Gtk.Widget): widget is Gtk.Window => widget instanceof Gtk.Window;

/**
 * Records, until disposed, when the compositor has decided whether to activate a window. A compositor
 * gives keyboard focus as it maps a window, on the window's first drawn frame, so after a round trip
 * that follows that frame, a window still inactive never takes keyboard focus, as a layer surface
 * without keyboard interactivity or a window over a fullscreen one.
 */
const watchActivationDecision = (window: Gtk.Window): Disposable => {
    const clock = window.getFrameClock();

    const syncAfterDrawnFrame = (): void => {
        if (!window.getSurface()?.getMapped()) {
            return;
        }

        clock?.off("after-paint", syncAfterDrawnFrame);
        window.getDisplay().sync();
        decidedWindows.add(window);
    };

    decidedWindows.delete(window);
    clock?.on("after-paint", syncAfterDrawnFrame);

    return {
        [Symbol.dispose]: () => {
            clock?.off("after-paint", syncAfterDrawnFrame);
        },
    };
};

const mappedToplevels = (): Gtk.Window[] =>
    Gtk.Window.listToplevels()
        .filter(isWindow)
        .filter((window) => window.getMapped());

/** Whether a widget asks for no width beyond its padding, border and margins, so that a layout leaves its content empty. */
const isContentless = (widget: Gtk.Widget): boolean => {
    const [, naturalWidth] = widget.measure(Gtk.Orientation.HORIZONTAL, -1);

    return naturalWidth <= widget.getAllocatedWidth() + widget.getMarginStart() + widget.getMarginEnd();
};

/** Whether a widget has been given a size. Its bounds alone do not tell, as they include its padding from the start. */
const isAllocated = (widget: Gtk.Widget): boolean => {
    const [isComputed, bounds] = widget.computeBounds(widget);

    return isComputed && bounds.getWidth() > 0 && (widget.getWidth() > 0 || isContentless(widget));
};

const activeToplevel = (): Gtk.Window | null => mappedToplevels().find((toplevel) => toplevel.isActive()) ?? null;

const isWindowActivated = (window: Gtk.Window): boolean => !canDisplayDeliverActivation(window) || window.isActive();

const isApplicationActivated = (window: Gtk.Window): boolean =>
    !canDisplayDeliverActivation(window) || activeToplevel() !== null;

const isTransientDescendant = (window: Gtk.Window, ancestor: Gtk.Window): boolean => {
    for (let parent = window.getTransientFor(); parent !== null; parent = parent.getTransientFor()) {
        if (parent === ancestor) {
            return true;
        }
    }

    return false;
};

/** The mapped windows, in the order they were last shown or made modal, which is when GTK gives a modal one the grab. */
const shownWindows: Set<Gtk.Window> = new Set();

const recordShown = (window: Gtk.Window): void => {
    shownWindows.delete(window);

    if (window.getMapped()) {
        shownWindows.add(window);
    }
};

const watchShown = (window: Gtk.Window): void => {
    const record = (): void => {
        recordShown(window);
    };

    window.on("map", record).on("unmap", record).on("notify::modal", record);
    record();
};

const toplevels = Gtk.Window.getToplevels();

const watchAdded = (position: number, _removed: number, added: number): void => {
    for (let index = position; index < position + added; index++) {
        const toplevel = toplevels.getItem(index);

        if (toplevel instanceof Gtk.Window) {
            watchShown(toplevel);
        }
    }
};

toplevels.on("items-changed", watchAdded);
watchAdded(0, 0, toplevels.getNItems());

/** Whether a modal window keeps input from a window: of a group's modals, only the one shown last holds GTK's grab. */
const isWindowBlockedByModal = (window: Gtk.Window): boolean => {
    const modal = [...shownWindows].findLast((shown) => shown.getModal() && shown.getGroup() === window.getGroup());

    return modal !== undefined && modal !== window && !isTransientDescendant(window, modal);
};

/** Why a window that was presented is not readable yet. One the app has closed since has nothing left to wait for. */
const findPresentedWindowFailure = (window: Gtk.Window): string | null => {
    if (!window.getMapped()) {
        return null;
    }

    if (!isAllocated(window)) {
        return WINDOW_NOT_ALLOCATED;
    }

    return isWindowActivated(window) || decidedWindows.has(window) ? null : WINDOW_NOT_ACTIVATED;
};

const findRenderedWindowFailure = (window: Gtk.Window): string | null => {
    if (!isAllocated(window)) {
        return WINDOW_NOT_ALLOCATED;
    }

    return isApplicationActivated(window) || decidedWindows.has(window) ? null : NO_WINDOW_ACTIVATED;
};

export {
    activeToplevel,
    findPresentedWindowFailure,
    findRenderedWindowFailure,
    isWindowActivated,
    isAllocated,
    isWindowBlockedByModal,
    mappedToplevels,
    watchActivationDecision,
};
