import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { offSignal, onceSignal, onSignal } from "@gtkx/runtime";

/**
 * What the renderer shows for an object an `Activity` boundary hides: its visibility and its anchored props, or for an
 * object below the hidden element only the props that open its popover, as they were when the boundary hid it and as the
 * renderer has written them since.
 */
type ActivityRecord = Map<string, unknown>;

const activityHidden: WeakMap<GObject.Object, ActivityRecord> = new WeakMap();
const revealing: WeakMap<GObject.Object, boolean> = new WeakMap();

/** Records that an `Activity` boundary hides `object`, which keeps it off screen whatever the renderer writes. */
const setActivityHidden = (object: GObject.Object, record: ActivityRecord): void => {
    activityHidden.set(object, record);
};

/**
 * Records that the `Activity` boundary hiding `object` reveals it, and returns what the renderer shows for it, or
 * `undefined` for an object the boundary never hid, such as one inserted in the revealing commit.
 */
const takeActivityHidden = (object: GObject.Object): ActivityRecord | undefined => {
    const record = activityHidden.get(object);
    activityHidden.delete(object);

    return record;
};

/**
 * While an `Activity` boundary hides `object`, records `value` as what the renderer shows for `name`, one of the props
 * the boundary keeps off screen, and returns `true`, so the reveal applies it instead of the write.
 */
const recordWhileHidden = (object: GObject.Object, name: string, value: unknown): boolean => {
    const record = activityHidden.get(object);

    if (record?.has(name) !== true) {
        return false;
    }

    record.set(name, value);

    return true;
};

/** What the renderer shows for `name` on `object`: the recorded value while an `Activity` boundary hides it. */
const shownValue = (object: GObject.Object, name: string): unknown => {
    const record = activityHidden.get(object);

    return record?.has(name) === true ? record.get(name) : Reflect.get(object, name);
};

/** Whether an `Activity` boundary hides `object`. */
const isActivityHidden = (object: GObject.Object): boolean => activityHidden.has(object);

/** Runs `reveal` while {@link revealedVisibility} reports the visibility the reveal applies to `object`. */
const whileRevealing = <T>(object: GObject.Object, wasVisible: boolean, reveal: () => T): T => {
    revealing.set(object, wasVisible);

    try {
        return reveal();
    } finally {
        revealing.delete(object);
    }
};

/** While the reconciler reveals `object`, the visibility the reveal applies to it; `undefined` otherwise. */
const revealedVisibility = (object: GObject.Object): boolean | undefined => revealing.get(object);

const hiddenContents: WeakMap<Gtk.Widget, () => void> = new WeakMap();

/**
 * Keeps `content`, the widget a page shows, off screen, also when its container shows the page. It stays `visible`, as a
 * stack or a notebook takes a page whose widget is not away from the user and shows another one.
 */
const hidePageContent = (content: Gtk.Widget): void => {
    const hide = hiddenContents.getOrInsertComputed(content, () => {
        const unmap = (): void => {
            content.setChildVisible(false);
        };
        onSignal(content, "map", unmap);

        return unmap;
    });
    hide();
};

/** Shows `content` again after {@link hidePageContent}, if its container shows its page. */
const showPageContent = (content: Gtk.Widget): void => {
    const hide = hiddenContents.get(content);

    if (hide === undefined) {
        return;
    }

    hiddenContents.delete(content);
    offSignal(content, "map", hide);
    const container = content.getParent();
    const isStacked = container instanceof Gtk.Stack || container instanceof Adw.ViewStack;
    content.setChildVisible(!isStacked || container.getVisibleChild() === content);
};

/** Whether an `Activity` boundary keeps `widget` off screen by hiding it or a widget around it. */
const isWithinHiddenActivity = (widget: Gtk.Widget): boolean => {
    let ancestor: Gtk.Widget | null = widget;

    while (ancestor !== null && !activityHidden.has(ancestor) && !hiddenContents.has(ancestor)) {
        ancestor = ancestor.getParent();
    }

    return ancestor !== null;
};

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

const paintOnce = (surface: Gdk.Surface, clock: Gdk.FrameClock): [GObject.Object, string] => {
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

    const clock = surface.getFrameClock();

    if (!surface.getMapped() || clock === null) {
        return [surface, "notify::mapped"];
    }

    return paintedSurfaces.has(surface) ? null : paintOnce(surface, clock);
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
    type ActivityRecord,
    hidePageContent,
    isActivityHidden,
    isWithinHiddenActivity,
    recordWhileHidden,
    revealedVisibility,
    screenWait,
    setActivityHidden,
    showOnScreen,
    showPageContent,
    shownValue,
    takeActivityHidden,
    whileRevealing,
};
