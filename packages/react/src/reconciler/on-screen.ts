import * as Gdk from "@gtkx/gi/gdk";
import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import { onceSignal, onSignal } from "@gtkx/runtime";

/** What an object showed when an `Activity` boundary first hid it: its visibility and its anchored props. */
type ActivityRecord = { isVisible: boolean; anchored: Map<string, unknown> };

const activityHidden: WeakMap<GObject.Object, ActivityRecord> = new WeakMap();
const revealing: WeakMap<GObject.Object, boolean> = new WeakMap();

/**
 * Records that an `Activity` boundary hides `object`, which keeps it off screen whatever it renders, with what it
 * showed before. Only the first hide is recorded: React hides an already hidden object again when its subtree updates.
 */
const setActivityHidden = (object: GObject.Object, record: () => ActivityRecord): void => {
    if (!activityHidden.has(object)) {
        activityHidden.set(object, record());
    }
};

/**
 * Records that the `Activity` boundary hiding `object` reveals it, and returns what it showed before, or `undefined`
 * for an object the boundary never hid, such as one inserted in the revealing commit.
 */
const takeActivityHidden = (object: GObject.Object): ActivityRecord | undefined => {
    const record = activityHidden.get(object);
    activityHidden.delete(object);

    return record;
};

/** Whether an `Activity` boundary hides `object`. */
const isActivityHidden = (object: GObject.Object): boolean => activityHidden.has(object);

/** Runs `reveal` while {@link revealedVisibility} reports that `object` was visible or not before it was hidden. */
const whileRevealing = <T>(object: GObject.Object, wasVisible: boolean, reveal: () => T): T => {
    revealing.set(object, wasVisible);

    try {
        return reveal();
    } finally {
        revealing.delete(object);
    }
};

/**
 * While the reconciler reveals `object` without a rendered `visible`, whether it was visible when an `Activity`
 * boundary first hid it; `undefined` otherwise.
 */
const revealedVisibility = (object: GObject.Object): boolean | undefined => revealing.get(object);

const paintedSurfaces: WeakSet<Gdk.Surface> = new WeakSet();
const watchedSurfaces: WeakSet<Gdk.Surface> = new WeakSet();

const forgetPaintWhenUnmapped = (surface: Gdk.Surface): void => {
    if (watchedSurfaces.has(surface)) {
        return;
    }

    watchedSurfaces.add(surface);
    onSignal(surface, "notify::mapped", () => {
        if (!surface.getMapped()) {
            paintedSurfaces.delete(surface);
        }
    });
};

const paintOnce = (surface: Gdk.Surface): [GObject.Object, string] => {
    const clock = surface.getFrameClock();

    forgetPaintWhenUnmapped(surface);
    onceSignal(clock, "after-paint", () => {
        if (surface.getMapped()) {
            paintedSurfaces.add(surface);
        }
    });
    clock.requestPhase(Gdk.FrameClockPhase.AFTER_PAINT);

    return [clock, "after-paint"];
};

/**
 * The object and signal to wait for before something anchored to `widget`, such as a popover, can be shown: the
 * widget mapping, the compositor configuring its surface, then a frame painted on that surface. GTK blocks until the
 * compositor configures a popup, and the compositor never configures one on a surface it has not shown, so showing
 * it any earlier stops the application. `null` once all of these have happened.
 */
const screenWait = (widget: Gtk.Widget): [GObject.Object, string] | null => {
    const surface = widget.getMapped() ? (widget.getNative()?.getSurface() ?? null) : null;

    if (surface === null) {
        return [widget, "map"];
    }

    if (!surface.getMapped()) {
        return [surface, "notify::mapped"];
    }

    return paintedSurfaces.has(surface) ? null : paintOnce(surface);
};

/** Runs `show` once `widget` is on screen, as {@link screenWait} describes, never inside the signal that got it there. */
const showOnScreen = (widget: Gtk.Widget, show: () => void): void => {
    const wait = screenWait(widget);

    if (wait === null) {
        show();

        return;
    }

    onceSignal(...wait, () => {
        queueMicrotask(() => {
            showOnScreen(widget, show);
        });
    });
};

export {
    isActivityHidden,
    revealedVisibility,
    screenWait,
    setActivityHidden,
    showOnScreen,
    takeActivityHidden,
    whileRevealing,
};
