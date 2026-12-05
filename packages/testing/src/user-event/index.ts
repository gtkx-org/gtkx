import type * as Gtk from "@gtkx/gi/gtk";
import { delay } from "../timers.js";
import { usageError } from "../usage-error.js";
import { requireWidget } from "../widget-target.js";
import { scroll, slide } from "./adjustment.js";
import { click, dblClick, tripleClick } from "./click.js";
import { drag, dragAndDrop, drop, hover, longPress, rotate, swipe, unhover, zoom } from "./gesture.js";
import { focusedKeyWidget, heldModifiers, keyboard, tab } from "./keyboard.js";
import { pointer, type PointerInput } from "./pointer.js";
import { deselectOptions, selectOptions } from "./selection.js";
import { createInitialState, type UserEventState } from "./state.js";
import { clear, copy, cut, paste, type, type TypeOptions } from "./text.js";

/** Options shared by every helper on a {@link UserEvent} instance. */
type UserEventOptions = {
    /** Milliseconds to wait after each helper resolves; null, the default, waits not at all. */
    delay?: number | null | undefined;
};

/** User interactions exposed by {@link userEvent}. */
type UserEvent = {
    /**
     * Creates an instance with shared keyboard and pointer state. Called on `userEvent`, the instance holds its own
     * modifiers and buttons, which the per-test cleanup leaves alone; called on an instance, it shares that instance's
     * state. Unlike Testing Library's, it takes no `advanceTimers` option, and `delay` waits only after each helper
     * call resolves.
     */
    setup: (options?: UserEventOptions) => UserEvent;
    /**
     * Activates or presses and releases a widget. The click reaches GTK's own pointer handling of a widget only where
     * `@gtkx/testing` knows its outcome, as for buttons, rows and tabs. A click on a color swatch or a completion
     * proposal does nothing, so press `{Space}` or `{Enter}` on a swatch with `keyboard`, and choose a proposal with
     * the arrow keys and `{Enter}`. As in Testing Library, a click that nothing handles is not an error.
     */
    click: (widget: Gtk.Accessible) => Promise<void>;
    /** Delivers a double-click gesture. */
    dblClick: (widget: Gtk.Accessible) => Promise<void>;
    /** Delivers a triple-click gesture. */
    tripleClick: (widget: Gtk.Accessible) => Promise<void>;
    /** Moves focus forward or backward within the root. */
    tab: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof tab> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /**
     * Types into an editable widget, inserting each character as its own edit. Keys named in braces, such as `{Enter}`, `{Backspace}` or `{Tab}`, are pressed
     * as `keyboard` presses them, and a doubled opening brace types a literal `{`. Once a key moves focus out of the
     * widget, as `{Tab}` does, the rest of the text goes to the newly focused widget.
     */
    type: (widget: Gtk.Accessible, text: string, options?: TypeOptions) => Promise<void>;
    /** Deletes all text from an editable widget. */
    clear: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof clear> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Copies the current selection. */
    copy: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof copy> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Cuts the current selection. */
    cut: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof cut> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Pastes text or clipboard contents. */
    paste: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof paste> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /**
     * Selects positions without activating them. It takes positions rather than option values or labels, because
     * GTK drop-downs, lists and grids have no option values: `selectOptions(dropDown, 2)` selects the third item, and
     * an array selects several positions in a multiple-selection list. A position past the last item rejects with the
     * range of valid positions, an option label rejects too, and neither changes the selection.
     */
    selectOptions: typeof selectOptions;
    /**
     * Unselects positions without activating them. It takes positions as `selectOptions` does, and a position past
     * the last item or an option label rejects without changing the selection.
     */
    deselectOptions: typeof deselectOptions;
    /** Emits a motion `enter` on the widget, adding a motion controller when it has none. */
    hover: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof hover> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits a motion `leave` on the widget, adding a motion controller when it has none. */
    unhover: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof unhover> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits `angle-changed` on the rotate gestures of the widget or its nearest ancestor that has one. */
    rotate: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof rotate> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits `scale-changed` on the zoom gestures of the widget or its nearest ancestor that has one. */
    zoom: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof zoom> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits `swipe` with the given velocity on the swipe gestures of the widget or its nearest ancestor that has one. */
    swipe: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof swipe> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits `pressed` at the given point on the long-press gestures of the widget or its nearest ancestor that has one. */
    longPress: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof longPress> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /**
     * Runs a begin, update, and end sequence on the drag gestures of the widget or its nearest ancestor that has one,
     * ending at the given offset.
     */
    drag: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof drag> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits `drop` with the given content on the drop targets of the widget or its nearest ancestor that has one. */
    drop: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof drop> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /**
     * Begins a drag from the drag sources of the source widget or its nearest ancestor that has one, then emits `drop`
     * with the content on the drop targets of the target widget or its nearest ancestor that has one.
     */
    dragAndDrop: (
        source: Gtk.Accessible,
        target: Gtk.Accessible,
        ...args: Parameters<typeof dragAndDrop> extends [Gtk.Widget, Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Emits a jump `change-value` on a Gtk.Range so it moves to the given value. */
    slide: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof slide> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /** Adds the delta to the adjustments of the widget itself, or of its nearest scrollable ancestor. */
    scroll: (
        widget: Gtk.Accessible,
        ...args: Parameters<typeof scroll> extends [Gtk.Widget, ...infer Args] ? Args : never
    ) => Promise<void>;
    /**
     * Sends a key sequence through GTK's propagation chain. With a widget, the keys go to the focused widget inside
     * it, or to the widget itself. A given widget that can take focus, or passes it to a child as a menu button does
     * to its button, is focused first unless the focus is already inside it, as a user would before typing. Without a
     * widget, the keys go to the focused widget of the active window, as in Testing Library, or to the window itself
     * while its focus widget is not on screen.
     *
     * Keys go through GTK's key bindings and key controllers, including the ones GTK's own widgets add, so `{Space}`
     * or `{Enter}` selects a swatch in a `GtkColorChooserWidget`. Keys no widget handles reach the window's bindings,
     * so `{Tab}`, `{Shift>}{Tab}{/Shift}` and arrow keys move focus. Key controllers the app adds always receive the
     * keys. As in Testing Library, input that nothing handles is not an error.
     *
     * Some key handlers read the real key event, which `keyboard` cannot create, so they do not receive the keys:
     *
     * - GtkSourceView's own key handling, such as auto-indent and bracket completion. Keys in a `GtkSourceView`
     *   behave as in a plain `GtkTextView`, except that its completion list takes them while it shows: arrow keys
     *   move the selection, `{Enter}` chooses the selected proposal and `{Escape}` hides the list.
     * - The key capture of a `GtkSearchEntry` or `GtkSearchBar` that has a key capture widget.
     * - A file chooser's key forwarding.
     * - The interactive search of the deprecated `GtkTreeView`.
     * - A WebKit web view.
     */
    keyboard: {
        (input: string): Promise<void>;
        (widget: Gtk.Accessible, input: string): Promise<void>;
    };
    /**
     * Applies a pointer token, such as `[MouseLeft]` or `[MouseRight>]`, while preserving held-button state. It takes
     * Testing Library's [button tokens](https://testing-library.com/docs/user-event/pointer). `[MouseLeft]` clicks the
     * widget as `click` does, and `[MouseRight]` and `[MouseMiddle]` press and release the other buttons for the click
     * gestures on the widget and its ancestors that listen for them, so `pointer(cell, "[MouseRight]")` opens a
     * context menu that a `GtkGestureClick` with `button={Gdk.BUTTON_SECONDARY}` shows. A trailing `>` only presses a
     * button, as in `[MouseRight>]`, and a leading `/` releases it.
     *
     * A gesture's handlers read the pressed button with `getCurrentButton()` and the held modifiers with
     * `getCurrentEventState()`. No real pointer event exists, so `getCurrentEvent()` returns `null`: port upstream
     * code that reads the button from the event, such as `event.get_button()`, to `getCurrentButton()`.
     */
    pointer: (widget: Gtk.Accessible, input: PointerInput) => Promise<void>;
};

type KeyboardArgs = [input: string] | [widget: Gtk.Accessible, input: string];

const resolveKeyboardArgs = (args: KeyboardArgs): [Gtk.Widget, string] => {
    const [first, input] = args;

    if (typeof first === "string") {
        return [focusedKeyWidget(), first];
    }

    if (input === undefined) {
        throw usageError(new TypeError("Expected a key sequence after the widget"));
    }

    return [requireWidget(first), input];
};

const onWidget =
    <Args extends unknown[]>(helper: (widget: Gtk.Widget, ...args: Args) => Promise<void>) =>
    (target: Gtk.Accessible, ...args: Args): Promise<void> =>
        helper(requireWidget(target), ...args);

const onWidgetPair =
    <Args extends unknown[]>(helper: (source: Gtk.Widget, target: Gtk.Widget, ...args: Args) => Promise<void>) =>
    (source: Gtk.Accessible, target: Gtk.Accessible, ...args: Args): Promise<void> =>
        helper(requireWidget(source), requireWidget(target), ...args);

const silently =
    <Args extends unknown[]>(helper: (...args: Args) => Promise<unknown>) =>
    async (...args: Args): Promise<void> => {
        await helper(...args);
    };

/** Whether anything on the widget or its ancestors is known to have handled a click. */
type ClickReport = { isHandled: boolean };
/** The keys of a sequence whose presses nothing handled, named as `keyboard` input names them. */
type KeyboardReport = { unhandledKeys: string[] };

const defaultState = createInitialState();

/**
 * User interactions that dispatch GTK events and gestures. Keyboard modifiers and pointer buttons held with `>` stay
 * held across calls until released; the cleanup after a test that rendered clears those this default instance still
 * holds, without sending release events. Pointer helpers wait up to `actionabilityTimeout` until a pointer can reach
 * the target; when the target or an ancestor has `canTarget` off, they reject naming the nearest ancestor a pointer
 * would land on.
 */
const userEvent: UserEvent = {
    ...createInstance(defaultState, {}),
    setup: (options?: UserEventOptions): UserEvent => createInstance(createInitialState(), options ?? {}),
};

/**
 * `userEvent.click` and `userEvent.keyboard` with the default instance's state, reporting whether anything on the
 * target or its ancestors handled the input, and the modifiers that state still holds, for tools that tell an agent
 * when its input had no effect or will be modified.
 */
const userEventReports = {
    click: async (target: Gtk.Accessible): Promise<ClickReport> => ({
        isHandled: await click(defaultState, requireWidget(target)),
    }),
    keyboard: async (...args: KeyboardArgs): Promise<KeyboardReport> => ({
        unhandledKeys: await keyboard(defaultState, ...resolveKeyboardArgs(args)),
    }),
    heldModifiers: (): string[] => heldModifiers(defaultState),
};

/** Releases the modifiers and buttons the default instance still holds, so they do not carry into the next test. */
const resetUserEventState = (): void => {
    defaultState.modifierState = 0;
    defaultState.heldButtons.clear();
};

const settle = (ms: number | null | undefined): Promise<void> => {
    if (ms === null || ms === undefined) {
        return Promise.resolve();
    }

    return delay(ms);
};

function createInstance(state: UserEventState, options: UserEventOptions): UserEvent {
    const after =
        <Args extends unknown[]>(helper: (...args: Args) => Promise<void>) =>
        async (...args: Args): Promise<void> => {
            await helper(...args);
            await settle(options.delay);
        };

    return {
        setup: (overrides?: UserEventOptions): UserEvent => createInstance(state, { ...options, ...overrides }),
        click: after(onWidget(silently((widget: Gtk.Widget) => click(state, widget)))),
        dblClick: after(onWidget(silently((widget: Gtk.Widget) => dblClick(state, widget)))),
        tripleClick: after(onWidget(silently((widget: Gtk.Widget) => tripleClick(state, widget)))),
        tab: after(onWidget(tab)),
        type: after(
            onWidget((widget: Gtk.Widget, text: string, options?: TypeOptions): Promise<void> =>
                type(state, widget, text, options),
            ),
        ),
        clear: after(onWidget(clear)),
        copy: after(onWidget(copy)),
        cut: after(onWidget(cut)),
        paste: after(onWidget(paste)),
        selectOptions: after(onWidget(selectOptions)),
        deselectOptions: after(onWidget(deselectOptions)),
        hover: after(onWidget(hover)),
        unhover: after(onWidget(unhover)),
        rotate: after(onWidget(rotate)),
        zoom: after(onWidget(zoom)),
        swipe: after(onWidget(swipe)),
        longPress: after(onWidget(longPress)),
        drag: after(onWidget(drag)),
        drop: after(onWidget(drop)),
        dragAndDrop: after(onWidgetPair(dragAndDrop)),
        slide: after(onWidget(slide)),
        scroll: after(onWidget(scroll)),
        keyboard: after(silently((...args: KeyboardArgs) => keyboard(state, ...resolveKeyboardArgs(args)))),
        pointer: after(
            onWidget((widget: Gtk.Widget, input: PointerInput): Promise<void> => pointer(state, widget, input)),
        ),
    };
}

export type { ScrollDelta } from "./adjustment.js";
export type { DragOffset, DragOptions, DropContent, DropOptions } from "./gesture.js";
export type { TabOptions } from "./keyboard.js";
export type { PointerInput } from "./pointer.js";
export type { TypeOptions } from "./text.js";
export { resetClipboard } from "./text.js";
export {
    resetUserEventState,
    userEvent,
    userEventReports,
    type ClickReport,
    type KeyboardReport,
    type UserEvent,
    type UserEventOptions,
};
