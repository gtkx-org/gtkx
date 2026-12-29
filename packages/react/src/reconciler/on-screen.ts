import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { offSignal, onceSignal, onSignal } from "@gtkx/runtime";

type ActivityRecord = Map<string, unknown>;

const activityHidden: WeakMap<GObject.Object, ActivityRecord> = new WeakMap();
const revealing: WeakMap<GObject.Object, boolean> = new WeakMap();
const hiddenContents: WeakMap<Gtk.Widget, () => void> = new WeakMap();
const paintedSurfaces: WeakSet<Gdk.Surface> = new WeakSet();
const watchedSurfaces: WeakSet<Gdk.Surface> = new WeakSet();

const setActivityHidden = (object: GObject.Object, record: ActivityRecord): void => {
    activityHidden.set(object, record);
};

const takeActivityHidden = (object: GObject.Object): ActivityRecord | undefined => {
    const record = activityHidden.get(object);
    activityHidden.delete(object);

    return record;
};

const recordWhileHidden = (object: GObject.Object, name: string, value: unknown): boolean => {
    const record = activityHidden.get(object);

    if (record?.has(name) !== true) {
        return false;
    }

    record.set(name, value);

    return true;
};

const shownValue = (object: GObject.Object, name: string): unknown => {
    const record = activityHidden.get(object);

    return record?.has(name) === true ? record.get(name) : Reflect.get(object, name);
};

const isActivityHidden = (object: GObject.Object): boolean => activityHidden.has(object);

const whileRevealing = <T>(object: GObject.Object, wasVisible: boolean, reveal: () => T): T => {
    revealing.set(object, wasVisible);

    try {
        return reveal();
    } finally {
        revealing.delete(object);
    }
};

const revealedVisibility = (object: GObject.Object): boolean | undefined => revealing.get(object);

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

const isWithinHiddenActivity = (widget: Gtk.Widget): boolean => {
    let ancestor: Gtk.Widget | null = widget;

    while (ancestor !== null && !activityHidden.has(ancestor) && !hiddenContents.has(ancestor)) {
        ancestor = ancestor.getParent();
    }

    return ancestor !== null;
};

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
