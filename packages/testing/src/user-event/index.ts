import type * as Gtk from "@gtkx/gi/gtk";
import { delay } from "../timers.js";
import { usageError } from "../usage-error.js";
import { requireWidget } from "../widget-target.js";
import { slide } from "./adjustment.js";
import { click, dblClick, deliverClick, tripleClick } from "./click.js";
import { waitForKeys } from "./event-wrapper.js";
import {
    type DragAndDropOptions,
    type DragOptions,
    type DropContent,
    type DropOptions,
    drag,
    dragAndDrop,
    drop,
    hover,
    longPress,
    type LongPressOptions,
    rotate,
    type StylusOptions,
    type StylusSample,
    stylus,
    swipe,
    type SwipeOptions,
    unhover,
    zoom,
} from "./gesture.js";
import {
    focusedKeyWidget,
    heldModifiers,
    keyboard,
    type KeyboardReport,
    reportHeldModifiers,
    reportKeyboard,
    tab,
    type TabOptions,
} from "./keyboard.js";
import { dropPointer, forgetPointer, type PointerOptions, type PressOptions } from "./pointer-sequence.js";
import { pointer, type PointerInput } from "./pointer.js";
import { type ScrollDelta, scroll } from "./scroll.js";
import { deselectOptions, selectOptions } from "./selection.js";
import { createInitialState, defaultState, type UserEventState } from "./state.js";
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
     * Presses and releases a widget at a point in it, or at its center, landing on the deepest widget there that can be
     * targeted, as GTK picks it. A widget that is scrolled out of view or covered, other than by a layer that
     * {@link userEvent} refuses, takes the click as if it were in view. Under `future.v3MissedPressErrors`, the click
     * rejects at a point that the widget does not take, such as one outside its bounds. Gestures on the widget get the
     * point exactly as given. `@gtkx/testing` runs GTK's own handling of buttons, switches, spin buttons, text fields,
     * label links, menu items, rows and tabs. Where a user's click does nothing, neither does this one: an expander
     * toggles only from its title, so click the text of its label. A click outside an open autohide popover, such as a
     * menu, closes it and reaches no widget, except that a click on a menu item beside an open submenu still chooses the
     * item. A click on a column view header replaces the sort with that column, where a real click keeps the columns
     * sorted before as tie-breakers, because the system's GTK offers no public way to add a column to the sort. As in
     * Testing Library, a click that nothing handles is not an error. Under `future.v3PointerCrossings`, the pointer
     * first moves onto the point as `hover` moves it, unless it is there already, and stays there.
     *
     * In a list box or a flow box that does not activate its children on a single click, Control held with `keyboard`
     * adds the clicked child to the selection or removes it, and Shift extends the selection to it, as the selection
     * mode allows.
     *
     * An autohide popover that opens during the press takes the pointer, as in GTK: the gestures that received the
     * press emit `cancel`, and no widget receives the release. The menu of a menu bar item does, and so does a context
     * menu that a press handler pops up. A popover that React state shows opens after the release of a click, so press
     * and release with `pointer` when a test needs it to open in between. A widget that is disabled or hidden during
     * the press cancels its gestures too.
     *
     * A click that lands on another widget with a click gesture of its own, such as a color swatch, an entry's icon or
     * a `VteTerminal`, is made with the headless display's pointer, so the gesture gets the real event it reads. That
     * pointer moves onto the point, clicks and moves off the window: motion controllers that `hover` has not moved the
     * pointer onto see it enter, move and leave, handlers get the nearest point Wayland's 1/256 pixel can express, and
     * the widget's window is raised as for {@link UserEvent.drop}. The widget's own gesture receives nothing, and the
     * others the click as usual, while a modifier or another button is held, when the point is out of view, and in an
     * app that `@gtkx/vitest` or `gtkx dev --headless` did not start.
     */
    click: (widget: Gtk.Accessible, options?: PressOptions) => Promise<void>;
    /**
     * Presses and releases a widget twice at a point in it, or at its center, as `click` presses it, so click gestures
     * count two presses and a text field or a selectable label selects the word under the pointer.
     */
    dblClick: (widget: Gtk.Accessible, options?: PressOptions) => Promise<void>;
    /**
     * Presses and releases a widget three times at a point in it, or at its center, as `click` presses it, so a text
     * view selects the line under the pointer, and an entry or a selectable label selects all of its text.
     */
    tripleClick: (widget: Gtk.Accessible, options?: PressOptions) => Promise<void>;
    /**
     * Moves focus forward or backward within the root, from the widget that has it. With `future.v3RealKeyEvents`,
     * presses and releases Tab as `keyboard` does, but without focusing the given widget first. A widget that handles
     * the key then receives it: a text view types a tab and keeps the focus.
     */
    tab: (widget: Gtk.Accessible, options?: TabOptions) => Promise<void>;
    /**
     * Types into an editable widget one character at a time, committing each as an input method commits a typed key, so
     * a character typed over a selection replaces it as a key press does. No key is pressed for a character, unless a
     * modifier such as Control is held, so key, shortcut and legacy controllers receive nothing for it, also under
     * `future.v3RealKeyEvents`: use `keyboard` to test them. Keys named in braces, such as `{Enter}`, `{Backspace}` or
     * `{Tab}`, are pressed as `keyboard` presses them, and a doubled opening brace types a literal `{`. Once a key moves
     * focus out of the widget, as `{Tab}` does, or a character makes the app remove it, the rest of the text goes to
     * the widget that has the focus by then.
     */
    type: (widget: Gtk.Accessible, text: string, options?: TypeOptions) => Promise<void>;
    /** Deletes all text from an editable widget. */
    clear: (widget: Gtk.Accessible) => Promise<void>;
    /** Copies the selection, emitting `copy-clipboard` on the widget's text or text view as Ctrl+C does. */
    copy: (widget: Gtk.Accessible) => Promise<void>;
    /** Cuts the selection, emitting `cut-clipboard` on the widget's text or text view as Ctrl+X does. */
    cut: (widget: Gtk.Accessible) => Promise<void>;
    /**
     * Pastes the clipboard, emitting `paste-clipboard` on the widget's text or text view as Ctrl+V does, so the
     * widget's paste handlers run and GTK replaces the selection with the pasted text. Given text, it puts the text on
     * the clipboard first. It resolves once GTK has pasted, and GTK leaves the text unchanged when the clipboard holds
     * no text, such as an image.
     */
    paste: (widget: Gtk.Accessible, text?: string) => Promise<void>;
    /**
     * Selects positions without activating them. It takes positions rather than option values or labels, because
     * GTK drop-downs, lists and grids have no option values: `selectOptions(dropDown, 2)` selects the third item, and
     * an array selects several positions in a multiple-selection list. A position past the last item rejects with the
     * range of valid positions, an option label rejects too, and neither changes the selection.
     */
    selectOptions: (widget: Gtk.Accessible, values: number | number[]) => Promise<void>;
    /**
     * Unselects positions without activating them. It takes positions as `selectOptions` does, and a position past
     * the last item or an option label rejects without changing the selection.
     */
    deselectOptions: (widget: Gtk.Accessible, values: number | number[]) => Promise<void>;
    /**
     * Moves the pointer onto a point in the widget, or its center, from where the last `hover` left it, or under
     * `future.v3PointerCrossings` the last pointer helper, or from outside the window. As in GTK, the motion
     * controllers of the widgets the pointer leaves receive `leave`, innermost first, and those of the widgets it
     * enters, the widget GTK picks there and its ancestors, receive `enter`, outermost first; then those on the picked
     * widget's path receive `motion` in GTK's propagation order. A stylus gesture on the path that is not for styluses
     * only emits `proximity`, as GTK's does for a mouse, and stops the motion there, so the widgets it would reach next
     * receive none. Each gets the point in its widget's coordinates, and those on the widget get it exactly as given.
     * The `containsPointer` and `isPointer` of a motion controller report the pointer as GTK's do, and notify after
     * `leave` and before `enter`. A property binding does not follow them: it reads the value GTK keeps, which only a
     * real pointer sets. `motion` and `proximity` handlers read the modifiers held with `keyboard` from
     * `getCurrentEventState()`, and `enter` and `leave` handlers read none, as GTK's crossings have no event. Under
     * `future.v3PointerCrossings`, the widgets the pointer leaves lose the `:hover` state and those it is over take it,
     * and a pointer that moves onto a popover or another window first leaves every widget it was over, as GTK's
     * crossings do.
     *
     * An item of a popover menu takes the focus and opens its submenu as the pointer enters it. While another submenu
     * of the menu is open, GTK waits until the pointer has rested on the item, so find the submenu's items with a
     * `findBy` query then. The pointer leaves the items of a menu that closes.
     *
     * Then it shows the tooltip of the widget the pointer is over, or of its nearest ancestor that gives one, without
     * the delay a user waits for: `onQueryTooltip` handlers run with the point, rounded to whole pixels, and queries
     * find the tooltip's text or custom widget in the widget's window. A widget without `hasTooltip` shows none, and
     * neither does a pointer with a button held. The tooltip hides when the pointer next moves, presses or scrolls, at
     * the next key press, or when its widget leaves the screen.
     *
     * The pointer moves with no button pressed, except under `future.v3PointerCrossings` while `pointer` holds one. The
     * motion then reaches only the widget that took the press and its ancestors, so their drag gestures emit
     * `drag-update`, and the pointer crosses onto the widget under it at the release. The drag rests at the point until
     * the next helper moves or releases the pointer.
     */
    hover: (widget: Gtk.Accessible, options?: PointerOptions) => Promise<void>;
    /**
     * Moves the pointer out of the window. When the pointer is over the widget, the motion controllers of the widgets
     * it is over receive `leave`, innermost first; otherwise those of the widget GTK picks at the widget's center and
     * of its ancestors do. While `pointer` holds a button under `future.v3PointerCrossings`, the widget that took the
     * press receives a motion instead, as in `hover`, and the crossings wait for the release.
     */
    unhover: (widget: Gtk.Accessible) => Promise<void>;
    /**
     * Puts two fingers on the given point in the widget, or its center, turns them and lifts them, so rotate gestures
     * emit `begin`, then `update` and `angle-changed`, then `end`. `deltaAngle` defaults to `angle`.
     * `getBoundingBoxCenter()` reports the point in the coordinates of the gesture's widget. The zoom gestures there
     * run too, at a scale of 1, as both kinds do on a touchscreen unless one that is not grouped with the other claims
     * the fingers. The first finger presses the other gestures of the widget and its ancestors, and the second one ends
     * those that follow a single finger. Rejects when neither the widget nor an ancestor has a rotate gesture.
     */
    rotate: (widget: Gtk.Accessible, angle: number, deltaAngle?: number, options?: PointerOptions) => Promise<void>;
    /**
     * Puts two fingers on the given point in the widget, or its center, spreads or pinches them and lifts them, so zoom
     * gestures emit `begin`, then `update` and `scale-changed`, then `end`. The fingers reach the other gestures of the
     * widget and its ancestors as for {@link UserEvent.rotate}, so rotate gestures there run too, turned by 0. Rejects
     * when neither the widget nor an ancestor has a zoom gesture.
     */
    zoom: (widget: Gtk.Accessible, scale: number, options?: PointerOptions) => Promise<void>;
    /**
     * Presses the pointer at the widget's center, moves it as far as the velocity carries it in 100 ms, and releases
     * it. Swipe gestures report the given velocity at the release, unless GTK's own gestures take the press as for
     * {@link UserEvent.drag}. Rejects when neither the widget nor an ancestor has a swipe gesture for the pointer: one
     * with `touchOnly` set needs `pointerType: "touch"`.
     */
    swipe: (widget: Gtk.Accessible, velocityX: number, velocityY: number, options?: SwipeOptions) => Promise<void>;
    /**
     * Presses the pointer at the given point, or the widget's center, holds it until long-press gestures emit `pressed`
     * there, and releases it, after `whileHeld` when it is given. The "+" or "−" of a spin button steps the value at
     * the press and once more while it is held. GTK's own gestures can take the press as for {@link UserEvent.drag}.
     * Rejects when neither the widget nor an ancestor is such a button or has a long-press gesture for the pointer: one
     * with `touchOnly` set needs `pointerType: "touch"`.
     */
    longPress: (widget: Gtk.Accessible, x?: number, y?: number, options?: LongPressOptions) => Promise<void>;
    /**
     * Presses the pointer at the start point, moves it through each offset and releases it at the given offset, so drag
     * gestures emit `drag-begin`, a `drag-update` for each offset and `drag-end`. Only gestures listening for the
     * pressed button run. GTK's own click gestures take a primary press as they do for a user: an entry, a selectable
     * label or a spin button's button claims it at once, so the gestures around it receive nothing, and a button claims
     * the release, so they emit `cancel` before `drag-end`. A drag that starts outside an open autohide popover only
     * closes it. As the press grabs the pointer, the motion controllers of the widget it lands on and of its ancestors
     * receive `motion` at each offset, even past the widget's edge, and those of other widgets receive nothing. GTK
     * lays the window out after each motion and reports the next one from where the widget is by then, so a widget that
     * moves by the offsets it receives falls behind the pointer, as it does for a user. No widget receives `enter` or
     * `leave`, so hover the start point first when a handler needs the pointer inside the widget. Under
     * `future.v3PointerCrossings`, the pointer first moves onto the start point as `hover` moves it, and at the release
     * it crosses from the widget it was pressed on onto the widget under it, before the gestures receive the release.
     * To rest at a point during a drag, press with `pointer` and move with `hover` under that flag. A stylus gesture
     * with `stylusOnly` off takes the drag too, and emits `down`, `motion` and `up`. Rejects when neither the widget
     * nor an ancestor has a drag gesture or such a stylus gesture for the pointer: one with `touchOnly` set needs
     * `pointerType: "touch"`.
     *
     * A drag that starts where a widget of GTK or of a widget library handles drags itself is made with the headless
     * display's pointer, so the widget does what it does for a user: it selects text, selects the children under a
     * rubber band, moves a pane's handle or a slider, or swipes a carousel. Once it takes the drag, the gestures around
     * it emit `cancel`. A drag from selected text drops the text where it ends. The title of a `GtkColumnView`'s column
     * resizes the column at its edge and reorders it elsewhere, and the columns stay in place where GTK does not let a
     * user reorder them either, because the title claims the press. The pointer moves onto the start point and off the
     * window again as for {@link UserEvent.click}, and drags no farther than the edge of the display. The widget's own
     * drag does not run by touch, while a modifier or another button is held, when the start point is out of view, and
     * in an app that `@gtkx/vitest` or `gtkx dev --headless` did not start. A drag of a `Gtk.Range` rejects then, and
     * `slide` sets its value.
     */
    drag: (widget: Gtk.Accessible, dx: number, dy: number, options?: DragOptions) => Promise<void>;
    /**
     * Draws a stroke with a pen, or the given tool, on a widget: the tool touches it at the first sample, moves through
     * the others and lifts at the last, so a single sample taps. The press, each motion and the release reach the
     * gestures of the widget and its ancestors as a mouse's do in {@link UserEvent.drag}, and stylus gestures emit
     * `down`, `motion` and `up` at each sample's point. In their handlers, `getAxis` reads the sample's axes: an axis
     * the sample omits keeps its earlier value, and one no sample gives reads 0. `getDeviceTool()` returns the tool,
     * whose `getAxes()` lists the axes the samples give. Each sample is an event of its own, and `getBacklog()` reports
     * the `backlog` it gives. The tool hovers only under `future.v3PointerCrossings`: it first moves onto the first
     * sample's point as `hover` moves a mouse, and stylus gestures emit `proximity` there with a pressure of 0. Rejects
     * when neither the widget nor an ancestor has a stylus gesture.
     */
    stylus: (widget: Gtk.Accessible, samples: StylusSample[], options?: StylusOptions) => Promise<void>;
    /**
     * Drops the content on a point of the widget, or its center, with the headless display's pointer, as a drag that
     * allows every action: the pointer moves to the point and presses there, a press no widget receives, a drag of the
     * content begins and the button is released. A `Gdk.ContentProvider` drops content by MIME type, such as a link
     * from a web browser. GTK runs the drop as it does for a user, so drop targets get a `Gdk.Drop` and run `accept`,
     * and motion controllers there see the pointer enter. The drag is an in-app one, so `getDrag()` on the `Gdk.Drop`
     * returns it, where a drop from another app gives `null`. Resolves once the drop ends, whether a target took it or
     * refused it. With `whileOver`, the drag rests on the widget before the button is released, and can go on to
     * another one. The display's pointer does not see the modifiers held with `keyboard`, so the drop cannot have an
     * action chosen with them, such as a copy with Control. When another window of the app covers the point, the
     * widget's window is raised and becomes active. Rejects when no drop target is attached to the widget the drag ends
     * on or an ancestor, or the pointer cannot reach the point, as when the widget is scrolled out of view or in a
     * popover.
     */
    drop: (widget: Gtk.Accessible, content: DropContent, options?: DropOptions) => Promise<void>;
    /**
     * Drags from a point of the source widget, or its center, to a point of the target, or its center, with the
     * headless display's pointer and releases the button there. The pointer rests after the press until GTK's drag
     * sources take a motion, so an item can be dragged out of a list that selects with a rubber band. The drag sources
     * of the source widget or its nearest ancestor that has one begin the drag with their content, or with the given
     * content when they provide none, and GTK runs the drag and the drop as it does for a user. A widget can also begin
     * the drag itself, as a tab of an `AdwTabBar` or a `GtkNotebook` and the selected text of an entry do. A tab
     * dragged onto another one of the same tab bar or notebook is reordered, as is a title dragged onto another one of
     * the same reorderable `GtkColumnView`, which GTK does without a drag. The columns stay in place where GTK does not
     * let a user reorder them either, because the title claims the press. A tab of an `AdwTabBar` dropped in the window
     * but outside the tab view moves to the view that the `create-window` signal returns. Resolves once the drag ends,
     * whether the target took the drop or refused it. With `whileOver`, the drag rests on the target before the button
     * is released, and can go on to a widget that has appeared meanwhile. As with `drop`, the drop cannot have an
     * action chosen with modifiers held with `keyboard`. Under `future.v3PointerCrossings`, the pointer first moves
     * onto the source as `hover` moves it, and leaves the widgets there once the drag has begun, so a handle that shows
     * only on hover can be dragged. The window of either widget is raised as for {@link UserEvent.drop}. Rejects when
     * no drag begins, content is given without a drag source or to drag sources that provide their own, no drop target
     * is attached to the widget the drag ends on or an ancestor, or the pointer cannot reach the target as for {@link
     * UserEvent.drop}.
     */
    dragAndDrop: (
        source: Gtk.Accessible,
        target: Gtk.Accessible,
        content?: DropContent,
        options?: DragAndDropOptions,
    ) => Promise<void>;
    /**
     * Sets the value of a widget that implements `Gtk.AccessibleRange`, such as a `Gtk.Scale`, a `Gtk.SpinButton`, a
     * `Gtk.Paned` or a slider of your own. A `Gtk.Range` emits a jump `change-value`, as when a user drags its slider,
     * and any other widget gets the value through `vfuncSetCurrentValue`, as from an assistive technology. Rejects
     * when that returns false, and for a progress bar or a level bar, whose value a user cannot set.
     */
    slide: (widget: Gtk.Accessible, value: number) => Promise<void>;
    /**
     * Turns the mouse wheel over a point in the widget, or its center. The scroll lands on the widget GTK picks there and reaches the
     * scroll controllers of that widget and its ancestors in GTK's order: capture-phase controllers from the window
     * down, then target-phase and bubble-phase controllers up to the window, until one handles it. Controllers receive
     * the delta in wheel notches, so `{ y: -1 }` is one notch up: their flags drop the axes they do not scroll, a
     * discrete controller emits whole notches and keeps a fraction for later scrolls, and, as with a real wheel, no
     * controller emits `scroll-begin`, `scroll-end` or `decelerate`. In their handlers, `getUnit()` reports
     * `Gdk.ScrollUnit.WHEEL` and `getCurrentEventState()` the modifiers held with `keyboard`. No real event exists, so
     * `getCurrentEvent()` and `getCurrentEventDevice()` return `null`. The pointer moves onto the point
     * first, as `hover` moves it, only under `future.v3PointerCrossings`: otherwise hover the point first when a handler
     * reads the pointer's position from a motion controller.
     *
     * A scrolled window that no controller stopped moves by the delta in pixels, where a real notch moves it by its
     * page size to the power 2/3. As in GTK, Shift scrolls it along the other axis, and it leaves the scroll to its
     * ancestors when it shows no scrollbar along the delta's axis or already shows the end the delta goes toward. GTK's
     * own scroll handling of spin buttons, scales, scale buttons, calendars and combo boxes receives the notches.
     * Rejects when nothing on the widget or its ancestors receives scrolls; a scroll that nothing handles is not an
     * error.
     *
     * A scroll that first reaches another widget with a scroll handler of its own, such as an `AdwCarousel` or a
     * `VteTerminal`, is made with the headless display's pointer where {@link UserEvent.click} would use it. The wheel
     * then turns by whole notches, rounded up, and a scrolled window the widget leaves the scroll to moves as for a
     * user, not in pixels. A carousel ignores the wheel for 150 ms after it turns a page.
     */
    scroll: (widget: Gtk.Accessible, delta: ScrollDelta, options?: PointerOptions) => Promise<void>;
    /**
     * Presses a key sequence as a user does on the keyboard. Each key goes to the focus widget of the window, or to the
     * window itself while its focus widget is not on screen, and propagates through its ancestors as a real key does.
     * While an autohide popover is open, a key whose focus widget is outside it goes to the popover. Once a key closes
     * the window, the rest go to the window that has the focus by then. A given widget is focused first unless it holds
     * or contains the focus, as a user would before typing; a menu button passes the focus to its button, and a
     * `GtkEditableLabel` that is not being edited keeps it, so `{Enter}` starts editing. A widget that cannot take
     * focus and passes it to no child leaves it where it is, so its own key controllers do not receive the keys.
     * Without a widget, the keys go to the focus widget of the active window, as in Testing Library. Only under
     * `future.v3WindowActivation` does a click in another open window, or its `present()`, make that window the active
     * one. A key pressed while a dialog opens waits until the dialog has the focus. A key pressed after the pointer
     * moved over an item of a popover menu waits until the pointer has rested on it, when GTK gives the item the focus.
     *
     * A plain character presses its key. Name any other key in braces, by its DOM name such as `{Enter}`,
     * `{ArrowUp}` or `{PrintScreen}`, or by its GDK name such as `{Print}` or `{XF86AudioMute}`. Hold a key with a
     * trailing `>`, as in `{Super>}`, and release it with a leading `/`, as in `{/Super}`. A count after the `>` presses
     * the key that often without a release in between, as a key that is held down repeats: `{ArrowDown>3}` then holds
     * it, and `{ArrowDown>3/}` releases it. A lock key such as `{CapsLock}` is pressed without changing the lock state.
     * A doubled opening brace types a literal `{`, and a brace that is never closed throws before any key is sent.
     *
     * Keys go through input methods, key bindings and key controllers, including the ones GTK's own widgets add, so
     * printable keys type into a focused text field and `{Space}` or `{Enter}` selects a swatch in a
     * `GtkColorChooserWidget`. As with real keys, a key an input method takes, such as a printable key in a text
     * field, reaches no key controller after it, and a key's release stops at the key controller that handled its
     * press. A character the keyboard layout lacks, such as `é` on a US layout, goes to the input method as committed
     * text. Keys no widget handles reach the window's bindings, so `{Tab}`, `{Shift>}{Tab}{/Shift}` and arrow keys
     * move focus. Each key has the modifiers held before it: the press of `{Control>}` has none and its
     * release has Control. Key controllers the app adds receive every key that reaches them, and emit `modifiers`
     * when the modifiers change. While a key or shortcut controller handles a key, its `getCurrentEventState()`
     * reports the key's modifiers. A key controller receives the keycode of the key that types the keyval with those
     * modifiers in the keyboard layout, and its `getCurrentEvent()` and `getGroup()` read the `Gdk.KeyEvent` GDK
     * builds for that key. GTK itself does not see that event, so the controller's `forward()` fails. A keyval the
     * layout types only at another Shift level, such as `A` without `{Shift>}`, or not at all, arrives with keycode 0
     * and no event. Legacy controllers the app adds receive the press and release of each key in the keyboard layout
     * as the `Gdk.KeyEvent` GDK builds for it, which their `getCurrentEvent()` returns meanwhile. These events have
     * no time, so their `getTime()` is 0. As in Testing Library, input that nothing handles is not an error.
     *
     * Some key handlers in GTK and its libraries read the event GTK is delivering to their controller, which
     * `keyboard` cannot set, so they do not receive the keys:
     *
     * - GtkSourceView's own key handling, such as auto-indent and bracket completion. Keys in a `GtkSourceView`
     *   behave as in a plain `GtkTextView`, except that its completion list takes them while it shows: arrow keys
     *   move the selection, `{Enter}` chooses the selected proposal and `{Escape}` hides the list.
     * - The key capture of a `GtkSearchEntry` or `GtkSearchBar` that has a key capture widget.
     * - A file chooser's key forwarding.
     * - The interactive search of the deprecated `GtkTreeView`.
     * - A `VteTerminal`, so its shell receives nothing.
     * - A WebKit web view.
     *
     * With `future.v3RealKeyEvents`, the window's surface emits each key as GDK emits a key from the compositor, and
     * GTK handles it as a real key: the handlers listed above receive it, every controller's `getCurrentEvent()` is the
     * key's event, with its time, and a key controller's `forward()` works. A key to a focus widget that is not on
     * screen stops there, a press continues through the widgets it started on after a handler moves the focus, and a
     * release goes to the window that holds the focus when it happens. `{Shift>}a` arrives as `A`, and a key that the
     * layout types only with Shift, such as `A`, gets a Shift press and release around it while Shift is up. A
     * character that the layout lacks or types only at an AltGr level reaches no key controller, and throws when the
     * focus widget has no input method that GTK lists among its controllers, such as a `VteTerminal`. Any other key
     * that the layout lacks, such as `{F13}` on a US layout, throws before any key is sent. After each key,
     * `modifierState` of the keyboard's `Gdk.Device` reports the modifiers that the instance which pressed it holds, so
     * a component that follows the property with `useProperty` changes while a modifier is down. GTK's own code still
     * reads the modifiers of the real keyboard.
     */
    keyboard: {
        (input: string): Promise<void>;
        (widget: Gtk.Accessible, input: string): Promise<void>;
    };
    /**
     * Applies a pointer token, such as `[MouseLeft]` or `[MouseRight>]`, while preserving held-button state. It takes
     * Testing Library's [button tokens](https://testing-library.com/docs/user-event/pointer). `[MouseLeft]` clicks the
     * widget as `click` does, and `[MouseRight]` and `[MouseMiddle]` press and release the other buttons for the
     * gestures on the widget and its ancestors that listen for them, so `pointer(cell, "[MouseRight]")` opens a context
     * menu that a `GtkGestureClick` with `button={Gdk.BUTTON_SECONDARY}` shows. When a widget there has such a gesture
     * of its own, as a text field, a tab of an `AdwTabBar` or a `VteTerminal` does for its menu, the headless display's
     * pointer makes the click as for {@link UserEvent.click}. A trailing `>` only presses a button, as in
     * `[MouseRight>]`, which reaches no such gesture, and a leading `/` releases it. On the "+" and "−" of a spin
     * button, the middle button moves the value by a page, and the release of the right one moves it to its limit. The
     * button is pressed at a point in the widget, or at its center, and released where it was pressed, whichever widget
     * the release names. However long a test waits before the release, only `longPress` holds a button. Under
     * `future.v3PointerCrossings`, the pointer first moves onto the press point as `hover` moves it, `hover` moves the
     * held pointer, and a release first moves it onto the point in the widget it names, then crosses onto the widget
     * under it as `drag` does at its release.
     *
     * A gesture's handlers read the pressed button with `getCurrentButton()` and the event's state with
     * `getCurrentEventState()`, as described for {@link userEvent}. Unless the headless display's pointer clicks, no
     * real event exists and `getCurrentEvent()` returns `null`: port upstream code that reads the button from the
     * event, such as `event.get_button()`, to `getCurrentButton()`.
     *
     * @example
     * ```ts
     * await userEvent.pointer(terminal, "[MouseRight]", { x: 20, y: 10 });
     * expect(await screen.findByText("Open Link")).toBeVisible();
     * ```
     */
    pointer: (widget: Gtk.Accessible, input: PointerInput, options?: PointerOptions) => Promise<void>;
};

type KeyboardArgs = [input: string] | [widget: Gtk.Accessible, input: string];
type ClickReport = { isHandled: boolean };
type ClickReportOptions = PressOptions & { count?: number | undefined };
type DragAndDropReport = { isDropped: boolean };
type ScrollReport = { isHandled: boolean };

type HelperWrapper = <Args extends unknown[]>(
    helper: (...args: Args) => Promise<void>,
) => (...args: Args) => Promise<void>;

const userEventReports = {
    click: async (
        target: Gtk.Accessible,
        { count = 1, ...options }: ClickReportOptions = {},
    ): Promise<ClickReport> => ({
        isHandled: await deliverClick(defaultState, target, count, options),
    }),
    dragAndDrop: async (
        source: Gtk.Accessible,
        target: Gtk.Accessible,
        options?: DropOptions,
    ): Promise<DragAndDropReport> => ({
        isDropped: await dragAndDrop(defaultState, { dragged: source, destination: target }, undefined, options),
    }),
    keyboard: async (...args: KeyboardArgs): Promise<KeyboardReport> =>
        reportKeyboard(defaultState, ...(await resolveKeyboardArgs(args))),
    scroll: async (target: Gtk.Accessible, delta: ScrollDelta, options?: PointerOptions): Promise<ScrollReport> => ({
        isHandled: await scroll(defaultState, target, delta, options),
    }),
    heldModifiers: (): string[] => heldModifiers(defaultState),
};

const resolveKeyboardArgs = async (args: KeyboardArgs): Promise<[Gtk.Widget, string]> => {
    const [first, input] = args;

    if (typeof first === "string") {
        return [await waitForKeys(focusedKeyWidget), first];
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

const silently =
    <Args extends unknown[]>(helper: (...args: Args) => Promise<unknown>) =>
    async (...args: Args): Promise<void> => {
        await helper(...args);
    };

const createGestureHelpers = (state: UserEventState, after: HelperWrapper) => ({
    hover: after((target: Gtk.Accessible, options?: PointerOptions) => hover(state, target, options)),
    unhover: after((target: Gtk.Accessible) => unhover(state, target)),
    rotate: after((target: Gtk.Accessible, angle: number, deltaAngle?: number, options?: PointerOptions) =>
        rotate(state, target, { angle, deltaAngle }, options),
    ),
    zoom: after((target: Gtk.Accessible, scale: number, options?: PointerOptions) =>
        zoom(state, target, scale, options),
    ),
    swipe: after((target: Gtk.Accessible, velocityX: number, velocityY: number, options?: SwipeOptions) =>
        swipe(state, target, { x: velocityX, y: velocityY }, options),
    ),
    longPress: after((target: Gtk.Accessible, x?: number, y?: number, options?: LongPressOptions) =>
        longPress(state, target, { x, y }, options),
    ),
    drag: after((target: Gtk.Accessible, dx: number, dy: number, options?: DragOptions) =>
        drag(state, target, { x: dx, y: dy }, options),
    ),
    stylus: after((target: Gtk.Accessible, samples: StylusSample[], options?: StylusOptions) =>
        stylus(state, target, samples, options),
    ),
    drop: after((target: Gtk.Accessible, content: DropContent, options?: DropOptions) =>
        drop(state, target, content, options),
    ),
    dragAndDrop: after(
        silently(
            (source: Gtk.Accessible, target: Gtk.Accessible, content?: DropContent, options?: DragAndDropOptions) =>
                dragAndDrop(state, { dragged: source, destination: target }, content, options),
        ),
    ),
});

/**
 * User interactions that dispatch GTK events and gestures. Keyboard modifiers and pointer buttons held with `>` stay
 * held across calls until released, and the pointer stays where `hover`, or under `future.v3PointerCrossings` any
 * pointer helper, moved it; the cleanup after a test that rendered clears what this default instance still holds,
 * without sending release or leave events. Pointer helpers wait up to `actionabilityTimeout` until a pointer can reach
 * the target, and until GTK's next layout, so they act where the target is after a state change; when the target or an
 * ancestor inside its window or popover has `canTarget` off, they reject with the nearest ancestor a pointer would land
 * on.
 *
 * Helpers refuse a widget that a user cannot reach because of an open dialog, the open sheet of a modal
 * `AdwBottomSheet` or the overlay sidebar of a collapsed `AdwOverlaySplitView`, with an error that says which. Keys
 * still reach a widget that has kept the focus behind such a sheet, as they do for a user.
 *
 * Helpers send one key, click or pointer motion after another, and React commits the state its handlers set, also from
 * a promise or a timer without a delay, before the next one. A helper resolves while work that a handler started goes on
 * setting state.
 *
 * Pointer helpers also take an accessible object that is not a widget, such as the link of a label, the page of a stack
 * or an item that a widget draws and exposes. They act in the widget that exposes the object, at the middle of the
 * object's bounds, and count the coordinates you give from the top-left corner of these bounds. A link that wraps has
 * the bounds of its first line. They reject when the object reports no bounds. The other helpers, such as `keyboard` and
 * `type`, take widgets only.
 *
 * Pointer helpers press, move and release the pointer in separate steps, and React renders between them. Each step
 * reaches the click, drag, long-press, stylus and swipe gestures an app added to the widget the pointer lands on and
 * its ancestors, except those with `touchOnly` set unless a finger presses, in GTK's order: capture-phase gestures from
 * the window down, then target-phase and bubble-phase gestures up to the window. Each motion reaches the motion
 * controllers there in the same order. Each gesture emits `begin` when the press reaches it and `end` when the release
 * does, and click gestures emit `stopped` after the last release, as GTK does once the double-click time runs out. Once
 * a gesture claims the sequence with `setState`, later steps stop at its widget, and the other gestures are cancelled
 * or denied as GTK does. Until the release, a gesture reports the press from methods such as `isActive()` and
 * `getPoint()`, `reset()` cancels it, and the pressed widget and its ancestors are in the `:active` state. Handlers
 * read each event's state from `getCurrentEventState()` as GDK reports it: the modifiers held with `keyboard`, and from
 * the first motion to the release the pressed button's mask, such as `Gdk.ModifierType.BUTTON1_MASK`. Handlers GTK runs
 * from a timer, such as a long press's `pressed` and a click gesture's `stopped` after the last release, read none.
 * Legacy controllers receive no pointer events from these helpers, `hover` or `scroll`, because GDK has no public
 * constructor for pointer events; they do receive the keys `keyboard` presses and the events of the headless display's
 * pointer, which `drop` and `dragAndDrop` move and which `click`, `pointer`, `drag` and `scroll` use for widgets that
 * handle the pointer themselves.
 */
const userEvent: UserEvent = {
    ...createInstance(defaultState, {}),
    setup: (options?: UserEventOptions): UserEvent => createInstance(createInitialState(), options ?? {}),
};

const resetUserEventState = (): void => {
    defaultState.modifierState = 0;
    defaultState.shiftedKeys.clear();
    reportHeldModifiers(defaultState.modifierState);
    defaultState.presses.forEach(dropPointer);
    defaultState.heldButtons.clear();
    forgetPointer(defaultState);
};

const settle = (ms: number | null | undefined): Promise<void> => {
    if (ms === null || ms === undefined) {
        return Promise.resolve();
    }

    return delay(ms);
};

function createInstance(state: UserEventState, options: UserEventOptions): UserEvent {
    const after: HelperWrapper =
        <Args extends unknown[]>(helper: (...args: Args) => Promise<void>) =>
        async (...args: Args): Promise<void> => {
            await helper(...args);
            await settle(options.delay);
        };

    return {
        setup: (overrides?: UserEventOptions): UserEvent => createInstance(state, { ...options, ...overrides }),
        click: after(silently((target: Gtk.Accessible, options?: PressOptions) => click(state, target, options))),
        dblClick: after(silently((target: Gtk.Accessible, options?: PressOptions) => dblClick(state, target, options))),
        tripleClick: after(
            silently((target: Gtk.Accessible, options?: PressOptions) => tripleClick(state, target, options)),
        ),
        tab: after(onWidget((widget: Gtk.Widget, options?: TabOptions) => tab(state, widget, options))),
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
        ...createGestureHelpers(state, after),
        slide: after(onWidget(slide)),
        scroll: after(
            silently((target: Gtk.Accessible, delta: ScrollDelta, options?: PointerOptions) =>
                scroll(state, target, delta, options),
            ),
        ),
        keyboard: after(async (...args: KeyboardArgs) => keyboard(state, ...(await resolveKeyboardArgs(args)))),
        pointer: after((target: Gtk.Accessible, input: PointerInput, options?: PointerOptions) =>
            pointer(state, target, input, options),
        ),
    };
}

export type { ScrollDelta } from "./scroll.js";
export { endActiveDrags, type HeldDrag } from "./display-drag.js";
export type {
    DragAndDropOptions,
    DragOffset,
    DragOptions,
    DropContent,
    DropOptions,
    HeldPress,
    LongPressOptions,
    StylusOptions,
    StylusSample,
    SwipeOptions,
} from "./gesture.js";
export type { TabOptions } from "./keyboard.js";
export type { PointerInput } from "./pointer.js";
export type { PointerOptions, PressOptions } from "./pointer-sequence.js";
export type { TypeOptions } from "./text.js";
export { resetClipboard } from "./text.js";
export {
    resetUserEventState,
    userEvent,
    userEventReports,
    type ClickReport,
    type DragAndDropReport,
    type KeyboardReport,
    type ScrollReport,
    type UserEvent,
    type UserEventOptions,
};
