import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { offSignal, onSignal } from "@gtkx/runtime";
import type { Props } from "./registry.js";
import { type ElementNode, elementNodes } from "./node.js";
import { applyWrite, connectInternalHandler, disconnectHandler } from "./signals.js";

type ActionWidget = Gtk.Button | Gtk.CheckButton | Gtk.ListBoxRow | Gtk.Switch;
type WritableCheck = () => boolean;

const SENSITIVE_PROP = "sensitive";
const SENSITIVE_SIGNAL = "notify::sensitive";
const ACTION_HANDLER = "action:sensitive";
const boundKeys: WeakMap<Gtk.Widget, Set<WritableCheck>> = new WeakMap();

const followsAction = (widget: Gtk.Widget): widget is ActionWidget =>
    (widget instanceof Gtk.Button ||
        widget instanceof Gtk.CheckButton ||
        widget instanceof Gtk.ListBoxRow ||
        widget instanceof Gtk.Switch) &&
    widget.getActionName() !== null;

const isActionEnabled = (widget: ActionWidget): boolean => {
    const probe = new Gtk.Button({ sensitive: false, visible: false });
    probe.setParent(widget);
    probe.setActionTargetValue(widget.getActionTargetValue());
    probe.setActionName(widget.getActionName());
    const isEnabled = probe.getSensitive();
    probe.unparent();

    return isEnabled;
};

const canBeSensitive = (widget: Gtk.Widget): boolean =>
    [...(boundKeys.get(widget) ?? [])].every((isWritable) => isWritable()) &&
    (!followsAction(widget) || isActionEnabled(widget));

const allowedValue = (object: GObject.Object, name: string, value: unknown): unknown =>
    value === true && name === SENSITIVE_PROP && object instanceof Gtk.Widget ? canBeSensitive(object) : value;

const writeSensitive = (widget: Gtk.Widget, isWanted: boolean): void => {
    applyWrite(SENSITIVE_PROP, () => {
        widget.setSensitive(isWanted && canBeSensitive(widget));
    });
};

const refuseAction = (widget: Gtk.Widget): void => {
    if (followsAction(widget)) {
        writeSensitive(widget, false);
    }
};

const watchActionSensitivity = (node: ElementNode, next: Props): void => {
    const { object } = node;

    if (next[SENSITIVE_PROP] === false && object instanceof Gtk.Widget) {
        connectInternalHandler(node, ACTION_HANDLER, SENSITIVE_SIGNAL, () => {
            refuseAction(object);
        });
    } else {
        disconnectHandler(node, ACTION_HANDLER);
    }
};

const bindSensitivity = (widget: Gtk.Widget, settings: Gio.Settings, key: string): (() => void) => {
    const keys = boundKeys.getOrInsertComputed(widget, () => new Set());
    const writableSignal = `writable-changed::${key}`;
    const isWritable = (): boolean => settings.isWritable(key);

    const update = (): void => {
        writeSensitive(widget, elementNodes.get(widget)?.props[SENSITIVE_PROP] !== false);
    };

    const updateLocked = (): void => {
        if (!isWritable()) {
            update();
        }
    };

    const refuseWhileLocked = (): void => {
        if (!isWritable()) {
            refuseAction(widget);
        }
    };

    keys.add(isWritable);
    updateLocked();
    onSignal(settings, writableSignal, update);
    onSignal(widget, SENSITIVE_SIGNAL, refuseWhileLocked);

    return () => {
        offSignal(settings, writableSignal, update);
        offSignal(widget, SENSITIVE_SIGNAL, refuseWhileLocked);
        keys.delete(isWritable);
        updateLocked();
    };
};

export { allowedValue, bindSensitivity, SENSITIVE_PROP, watchActionSensitivity, writeSensitive };
