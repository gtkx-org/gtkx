import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { Step } from "../act.js";
import type { UserEventState } from "./state.js";
import { EDITABLE_ROLES, type EditableTarget, getEditableDelegate, isEditable, readEditableText } from "../editable.js";
import { formatRoleList } from "../role-helpers.js";
import { usageError } from "../usage-error.js";
import { callBooleanGetter } from "../widget-getters.js";
import { queryAllControllers } from "./controller.js";
import { wrapEvent } from "./event-wrapper.js";
import {
    characterActions,
    followKeyFocus,
    keySteps,
    parseTypedInput,
    type TypedStep,
    waitForDialogFocus,
} from "./keyboard.js";

type SignalWatchTarget = {
    on(signal: string, handler: (...args: unknown[]) => unknown, isAfter?: boolean): unknown;
    off(signal: string, handler: (...args: unknown[]) => unknown): unknown;
};

type TextWidget = Gtk.Text | Gtk.TextView;
type ClipboardSignal = "copy-clipboard" | "cut-clipboard" | "paste-clipboard";

/** Options for `userEvent.type`. */
type TypeOptions = {
    /**
     * Focus the widget before typing; defaults to true. The text goes into the widget either way, while keys named in
     * braces go to the window's focus widget, as `keyboard` presses them.
     */
    shouldFocus?: boolean | undefined;
    /** Select from this offset before typing, replacing the selected range with the typed text. */
    initialSelectionStart?: number | undefined;
    /** End offset of the initial selection (defaults to the start offset). */
    initialSelectionEnd?: number | undefined;
};

const EDITABLE_REQUIRED = `expected editable widget (${formatRoleList(EDITABLE_ROLES)})`;
const CLEAR_REFUSED = "Cannot clear element: the widget refuses to delete part of its text";
const TEXT_END_POSITION = -1;

const SHORTCUT_MODIFIERS =
    Gdk.ModifierType.CONTROL_MASK |
    Gdk.ModifierType.ALT_MASK |
    Gdk.ModifierType.META_MASK |
    Gdk.ModifierType.SUPER_MASK |
    Gdk.ModifierType.HYPER_MASK;

const isWidgetEditable = (widget: Gtk.Widget): boolean => callBooleanGetter(widget, "getEditable") ?? true;
const hasSelectedText = (widget: Gtk.Editable): boolean => widget.getSelectionBounds()[0];

const getDelegateText = (widget: Gtk.Editable): Gtk.Text | null => {
    const delegate = getEditableDelegate(widget) ?? widget;

    return delegate instanceof Gtk.Text ? delegate : null;
};

const focusPlainEditable = (widget: Gtk.Editable): void => {
    const [isSelected, start, end] = widget.getSelectionBounds();
    widget.grabFocus();

    if (isSelected) {
        widget.selectRegion(start, end);

        return;
    }

    widget.setPosition(TEXT_END_POSITION);
};

const focusEditable = (widget: EditableTarget): void => {
    if (widget instanceof Gtk.TextView) {
        widget.grabFocus();

        return;
    }

    const target = getDelegateText(widget);

    if (target === null) {
        focusPlainEditable(widget);

        return;
    }

    target.grabFocusWithoutSelecting();

    if (!hasSelectedText(widget)) {
        widget.setPosition(TEXT_END_POSITION);
    }
};

const commitText = (widget: TextWidget, text: string): void => {
    queryAllControllers(widget, Gtk.EventControllerKey).at(-1)?.getImContext()?.emit("commit", text);
};

const insertPlainText = (widget: Gtk.Editable, text: string): void => {
    if (!isWidgetEditable(widget)) {
        return;
    }

    if (hasSelectedText(widget)) {
        widget.deleteSelection();
    }

    const position = widget.getPosition();
    const newPosition = widget.insertText(text, -1, position);
    widget.setPosition(newPosition);
};

const typeEditableText = (widget: EditableTarget, text: string): void => {
    if (widget instanceof Gtk.TextView) {
        commitText(widget, text);

        return;
    }

    const target = getDelegateText(widget);

    if (target === null) {
        insertPlainText(widget, text);

        return;
    }

    commitText(target, text);
};

const deleteAllText = (widget: EditableTarget): void => {
    if (widget instanceof Gtk.TextView) {
        const buffer = widget.getBuffer();
        buffer.deleteInteractive(buffer.getStartIter(), buffer.getEndIter(), widget.getEditable());

        return;
    }

    widget.deleteText(0, -1);
};

const applyInitialSelection = (widget: EditableTarget, options: TypeOptions): void => {
    if (options.initialSelectionStart === undefined) {
        return;
    }

    const start = options.initialSelectionStart;
    const end = options.initialSelectionEnd ?? start;

    if (widget instanceof Gtk.TextView) {
        const buffer = widget.getBuffer();
        buffer.selectRange(buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));

        return;
    }

    widget.selectRegion(start, end);
};

const resetClipboard = (): void => {
    Gdk.Display.getDefault()?.getClipboard().setContent(null);
};

const requireEditable = (widget: Gtk.Widget, failure: string): EditableTarget => {
    if (!isEditable(widget)) {
        throw usageError(new Error(`${failure}: ${EDITABLE_REQUIRED}`));
    }

    return widget;
};

const runEditableEvent = (
    widget: Gtk.Widget,
    failure: string,
    action: (editable: EditableTarget) => void | Promise<void>,
): Promise<void> => wrapEvent(widget, [() => action(requireEditable(widget, failure))]);

const typedSteps = function* (widget: Gtk.Widget, state: UserEventState, input: TypedStep): Generator<Step> {
    if ("actions" in input) {
        yield* keySteps(widget, state, input.actions);
    } else if (!isEditable(widget) || (state.modifierState & SHORTCUT_MODIFIERS) !== 0) {
        yield* keySteps(widget, state, characterActions(input.text));
    } else {
        yield () => {
            typeEditableText(widget, input.text);
        };
    }
};

const type = (state: UserEventState, widget: Gtk.Widget, text: string, options: TypeOptions = {}): Promise<void> => {
    const inputs = parseTypedInput(text);

    const steps = function* (): Generator<Step> {
        const editable = requireEditable(widget, "Cannot type into element");
        let keyWidget = (): Gtk.Widget => widget;

        yield () => {
            if (options.shouldFocus ?? true) {
                focusEditable(editable);
            }

            applyInitialSelection(editable, options);
            keyWidget = followKeyFocus(widget);
        };

        for (const input of inputs) {
            yield () => waitForDialogFocus(widget);
            yield* typedSteps(keyWidget(), state, input);
        }
    };

    return wrapEvent(widget, steps());
};

const hasNonEditableChar = (iter: Gtk.TextIter, isDefaultEditable: boolean): boolean => {
    while (!iter.isEnd()) {
        if (!iter.editable(isDefaultEditable)) {
            return true;
        }

        if (!iter.forwardChar()) {
            return false;
        }
    }

    return false;
};

const hasProtectedText = (widget: EditableTarget): boolean =>
    widget instanceof Gtk.TextView && hasNonEditableChar(widget.getBuffer().getStartIter(), widget.getEditable());

const requireClearableText = (editable: EditableTarget): void => {
    if (!isWidgetEditable(editable)) {
        throw usageError(new Error("Cannot clear element: the widget is not editable"));
    }

    if (hasProtectedText(editable)) {
        throw usageError(new Error(CLEAR_REFUSED));
    }
};

const deletionSignalFor = (widget: EditableTarget): [SignalWatchTarget, string] =>
    widget instanceof Gtk.TextView ? [widget.getBuffer(), "delete-range"] : [widget, "delete-text"];

const isDeletionApplied = (emitter: SignalWatchTarget, signal: string, apply: () => void): boolean => {
    let isApplied = false;

    const watch = (): void => {
        isApplied = true;
    };

    emitter.on(signal, watch, true);

    try {
        apply();
    } finally {
        emitter.off(signal, watch);
    }

    return isApplied;
};

const didDeleteAllText = (widget: EditableTarget): boolean => {
    const [emitter, signal] = deletionSignalFor(widget);

    return isDeletionApplied(emitter, signal, () => {
        deleteAllText(widget);
    });
};

const clearEditable = (editable: EditableTarget): void => {
    requireClearableText(editable);
    focusEditable(editable);

    if (readEditableText(editable) === "") {
        return;
    }

    if (!didDeleteAllText(editable)) {
        throw usageError(new Error(CLEAR_REFUSED));
    }
};

const clear = (widget: Gtk.Widget): Promise<void> => runEditableEvent(widget, "Cannot clear element", clearEditable);

const getTextWidget = (editable: EditableTarget): TextWidget | null =>
    editable instanceof Gtk.TextView ? editable : getDelegateText(editable);

const runClipboardEvent = (
    widget: Gtk.Widget,
    signal: ClipboardSignal,
    action: (target: TextWidget) => void | Promise<void>,
): Promise<void> =>
    runEditableEvent(widget, `Cannot ${signal}`, (editable) => {
        const target = getTextWidget(editable);

        if (target === null) {
            throw usageError(new TypeError("The editable widget has no native clipboard action"));
        }

        return action(target);
    });

const emitClipboardSignal = (widget: Gtk.Widget, signal: ClipboardSignal): Promise<void> =>
    runClipboardEvent(widget, signal, (target) => {
        target.emit(signal);
    });

const copy = (widget: Gtk.Widget): Promise<void> => emitClipboardSignal(widget, "copy-clipboard");
const cut = (widget: Gtk.Widget): Promise<void> => emitClipboardSignal(widget, "cut-clipboard");

const didRunDefaultPaste = (target: TextWidget): boolean => {
    let isDefaultRun = false;

    const watch = (): void => {
        isDefaultRun = true;
    };

    target.on("paste-clipboard", watch, true);

    try {
        target.emit("paste-clipboard");
    } finally {
        target.off("paste-clipboard", watch);
    }

    return isDefaultRun;
};

const nextEmission = (instance: GObject.Object, signalId: number): { emitted: Promise<void>; cancel: () => void } => {
    const { promise, resolve } = Promise.withResolvers<void>();

    const hookId = GObject.signalAddEmissionHook(signalId, 0, (_hint, values) => {
        if (values[0]?.getObject() !== instance) {
            return true;
        }

        resolve();

        return false;
    });

    return {
        emitted: promise,
        cancel: () => {
            GObject.signalRemoveEmissionHook(signalId, hookId);
        },
    };
};

const pasteLanding = (target: TextWidget): [GObject.Object, number] =>
    target instanceof Gtk.TextView
        ? [target.getBuffer(), GObject.signalLookup("paste-done", Gtk.TextBuffer)]
        : [target, GObject.signalLookup("insert-text", Gtk.Text)];

const findsPastedContent = async (target: TextWidget): Promise<boolean> => {
    const clipboard = target.getClipboard();

    try {
        if (target instanceof Gtk.Text) {
            return target.getEditable() && (await clipboard.readTextAsync()) !== null;
        }

        return (await clipboard.readValueAsync(Gtk.TextBuffer, GLib.PRIORITY_DEFAULT)).getSelectionBounds()[0];
    } catch (error) {
        if (error instanceof GLib.Error) {
            return false;
        }

        throw error;
    }
};

const paste = (widget: Gtk.Widget, text?: string): Promise<void> =>
    runClipboardEvent(widget, "paste-clipboard", async (target) => {
        if (text !== undefined) {
            target.getClipboard().set(text);
        }

        if (!didRunDefaultPaste(target)) {
            return;
        }

        const landing = nextEmission(...pasteLanding(target));

        if (await findsPastedContent(target)) {
            await landing.emitted;
        } else {
            landing.cancel();
        }
    });

export { resetClipboard, type, clear, copy, cut, paste, type TypeOptions };
