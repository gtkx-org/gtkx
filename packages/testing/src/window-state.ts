import * as Gtk from "@gtkx/gi/gtk";

const WINDOW_NOT_ALLOCATED = "it was never allocated a size";
const WINDOW_NOT_ACTIVATED = "it never became active";
const NO_WINDOW_ACTIVATED = "no window of the application ever became active";
const decidedWindows: WeakSet<Gtk.Window> = new WeakSet();
const shownWindows: Set<Gtk.Window> = new Set();
const toplevels = Gtk.Window.getToplevels();

const canDisplayDeliverActivation = (window: Gtk.Window): boolean => window.getDisplay().getDefaultSeat() !== null;
const isWindow = (widget: Gtk.Widget): widget is Gtk.Window => widget instanceof Gtk.Window;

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

const isWidgetRooted = (widget: Gtk.Widget): boolean => {
    const root = widget.getRoot();

    if (root === null) {
        return false;
    }

    if (root instanceof Gtk.Window) {
        return Gtk.Window.listToplevels().includes(root);
    }

    return true;
};

const isContentless = (widget: Gtk.Widget): boolean => {
    const [, naturalWidth] = widget.measure(Gtk.Orientation.HORIZONTAL, -1);

    return naturalWidth <= widget.getAllocatedWidth() + widget.getMarginStart() + widget.getMarginEnd();
};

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

const watchAdded = (position: number, _removed: number, added: number): void => {
    for (let index = position; index < position + added; index++) {
        const toplevel = toplevels.getItem(index);

        if (toplevel instanceof Gtk.Window) {
            watchShown(toplevel);
        }
    }
};

const isWindowBlockedByModal = (window: Gtk.Window): boolean => {
    const modal = [...shownWindows].findLast((shown) => shown.getModal() && shown.getGroup() === window.getGroup());

    return modal !== undefined && modal !== window && !isTransientDescendant(window, modal);
};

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

toplevels.on("items-changed", watchAdded);
watchAdded(0, 0, toplevels.getNItems());

export {
    activeToplevel,
    findPresentedWindowFailure,
    findRenderedWindowFailure,
    isWindowActivated,
    isAllocated,
    isWidgetRooted,
    isWindowBlockedByModal,
    mappedToplevels,
    watchActivationDecision,
};
