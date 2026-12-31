import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, registerClass, TYPE_INVALID, typeFromName, typeIsA } from "@gtkx/runtime";
import { emulatedProperties, getSharedClass, hasSignalListener, keepWrapper } from "@gtkx/runtime/internal";
import { future } from "virtual:gtkx-config";
import type { Step } from "../act.js";
import type { UserEventState } from "./state.js";
import { getEditableDelegate } from "../editable.js";
import { createEvent, emitEvent } from "../fire-event.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { now } from "../timers.js";
import { ancestors, children, descendants } from "../traversal.js";
import { usageError } from "../usage-error.js";
import { getWidgetTypeName } from "../widget-getters.js";
import { activeToplevel, mappedToplevels } from "../window-state.js";
import { controllersOn, queryAllControllers, receivesEventsFor } from "./controller.js";
import { getVisibleDialog, wrapEvent } from "./event-wrapper.js";
import { type EmulatedObject, patchMethods, runWithEventState } from "./pointer-sequence.js";

/** Options for `userEvent.tab`. */
type TabOptions = {
    /** Move focus backward instead of forward. With `future.v3RealKeyEvents`, holds Shift while it presses Tab. */
    isShiftHeld?: boolean;
};

type KeyAction = { keyval: number; isPress: boolean; time?: number };
type KeyToken = { keyval: number; pressCount: number; isRelease: boolean };
type TypedStep = { text: string } | { actions: KeyAction[] };
type ParseStep = { step: TypedStep; next: number };
type KeyEventController = Gtk.EventControllerKey | Gtk.EventControllerLegacy;
type KeyStopController = KeyEventController | Gtk.ShortcutController;
type ControllerStop = { widget: Gtk.Widget; controller: KeyStopController };
type LibraryKeyStop = { widget: Gtk.Widget; controller: Gtk.EventControllerKey };
type CompletionStop = { widget: Gtk.Widget; completionList: Gtk.Widget };
type KeyStop = ControllerStop | CompletionStop;
type KeyTarget = { root: Gtk.Root | null; focus: Gtk.Widget | null };
type MatchingShortcut = { shortcut: Gtk.Shortcut; host: Gtk.Widget; index: number };
type KeyPath = [Gtk.Widget, ...Gtk.Widget[]];
type KeyRoute = { path: KeyPath; captureWidgets: Set<Gtk.Widget>; treeSearchTexts: Set<Gtk.Widget> };
type KeyboardReport = { unhandledKeys: string[]; keyWidget: Gtk.Widget };
type KeySource = { surface: Gdk.Surface; keyboard: Gdk.Device };

const lastActivatedShortcuts: WeakMap<Gtk.ShortcutController, number> = new WeakMap();
const lastModifiers: WeakMap<Gtk.EventControllerKey, Gdk.ModifierType> = new WeakMap();
const handledPresses: WeakMap<Gtk.EventControllerKey, Set<number>> = new WeakMap();
let restoreKeyboard: (() => void) | null = null;

const KEY_MAP: Record<string, number> = {
    Enter: Gdk.KEY_Return,
    Backspace: Gdk.KEY_BackSpace,
    ArrowUp: Gdk.KEY_Up,
    ArrowDown: Gdk.KEY_Down,
    ArrowLeft: Gdk.KEY_Left,
    ArrowRight: Gdk.KEY_Right,
    PageUp: Gdk.KEY_Page_Up,
    PageDown: Gdk.KEY_Page_Down,
    Space: Gdk.KEY_space,
    Shift: Gdk.KEY_Shift_L,
    Control: Gdk.KEY_Control_L,
    Alt: Gdk.KEY_Alt_L,
    Meta: Gdk.KEY_Meta_L,
    Super: Gdk.KEY_Super_L,
    Hyper: Gdk.KEY_Hyper_L,
    CapsLock: Gdk.KEY_Caps_Lock,
    NumLock: Gdk.KEY_Num_Lock,
    ScrollLock: Gdk.KEY_Scroll_Lock,
    PrintScreen: Gdk.KEY_Print,
    ContextMenu: Gdk.KEY_Menu,
};

const KEY_CONTROLLER_SIGNALS = ["key-pressed", "key-released", "modifiers"];
const LEGACY_CONTROLLER_SIGNALS = ["event"];
const LITERAL_BRACE = "{{";
const HELD_KEY = /^(?<heldName>.+)>(?:(?<count>\d+)(?<release>\/?))?$/u;
const LEVEL_MODIFIERS = [0, Gdk.ModifierType.SHIFT_MASK];
const NO_TEXT_INPUT_MODIFIERS = Gdk.ModifierType.ALT_MASK | Gdk.ModifierType.CONTROL_MASK;
const CONTROL_CHARACTER = /\p{Cc}/u;
const DIALOG_OPENING_FRAMES = 2;
const SHORTCUT_MANAGER_CONTROLLER_NAMES = ["gtk-shortcut-manager-capture", "gtk-shortcut-manager-bubble"];

const MODIFIER_KEYVAL_TO_MASK: Record<number, number> = {
    [Gdk.KEY_Shift_L]: Gdk.ModifierType.SHIFT_MASK,
    [Gdk.KEY_Shift_R]: Gdk.ModifierType.SHIFT_MASK,
    [Gdk.KEY_Control_L]: Gdk.ModifierType.CONTROL_MASK,
    [Gdk.KEY_Control_R]: Gdk.ModifierType.CONTROL_MASK,
    [Gdk.KEY_Alt_L]: Gdk.ModifierType.ALT_MASK,
    [Gdk.KEY_Alt_R]: Gdk.ModifierType.ALT_MASK,
    [Gdk.KEY_Meta_L]: Gdk.ModifierType.META_MASK,
    [Gdk.KEY_Meta_R]: Gdk.ModifierType.META_MASK,
    [Gdk.KEY_Super_L]: Gdk.ModifierType.SUPER_MASK,
    [Gdk.KEY_Super_R]: Gdk.ModifierType.SUPER_MASK,
    [Gdk.KEY_Hyper_L]: Gdk.ModifierType.HYPER_MASK,
    [Gdk.KEY_Hyper_R]: Gdk.ModifierType.HYPER_MASK,
};

const LAYOUT_MODIFIER_KEYVALS = new Set([
    Gdk.KEY_Shift_L,
    Gdk.KEY_Shift_R,
    Gdk.KEY_Control_L,
    Gdk.KEY_Control_R,
    Gdk.KEY_Alt_L,
    Gdk.KEY_Alt_R,
    Gdk.KEY_Super_L,
    Gdk.KEY_Super_R,
    Gdk.KEY_Caps_Lock,
    Gdk.KEY_Num_Lock,
    Gdk.KEY_ISO_Level3_Shift,
    Gdk.KEY_ISO_Level5_Shift,
]);

const MODIFIER_NAMES: [string, number][] = [
    ["Control", Gdk.ModifierType.CONTROL_MASK],
    ["Shift", Gdk.ModifierType.SHIFT_MASK],
    ["Alt", Gdk.ModifierType.ALT_MASK],
    ["Meta", Gdk.ModifierType.META_MASK],
    ["Super", Gdk.ModifierType.SUPER_MASK],
    ["Hyper", Gdk.ModifierType.HYPER_MASK],
];

const SEARCH_BAR_CAPTURE_NAME = "gtk-search-bar-capture";
const ENTRY_COMPLETION_CLASS = "entry-completion";
const FILE_CHOOSER_ENTRY_TYPE_NAME = "GtkFileChooserEntry";
const CELL_EDITABLE_TYPE_NAME = "GtkCellEditableWidget";
const EVENT_READING_LIBRARY_TYPE_NAMES = ["WebKitWebViewBase"];
const TREE_SEARCH_MOVE_KEYVALS = new Set([Gdk.KEY_Up, Gdk.KEY_KP_Up, Gdk.KEY_Down, Gdk.KEY_KP_Down]);
const TREE_SEARCH_REPEAT_KEYVALS = new Set([Gdk.KEY_g, Gdk.KEY_G]);
const TREE_SEARCH_CANCEL_KEYVALS = new Set([Gdk.KEY_Escape, Gdk.KEY_Tab, Gdk.KEY_KP_Tab, Gdk.KEY_ISO_Left_Tab]);
const SOURCE_COMPLETION_CONTROLLER_NAME = "gtk-source-completion";
const SOURCE_COMPLETION_LIST_TYPE_NAME = "GtkSourceCompletionList";
const SOURCE_COMPLETION_LIST_BOX_TYPE_NAME = "GtkSourceCompletionListBox";

const heldModifiers = (state: UserEventState): string[] =>
    MODIFIER_NAMES.filter(([, mask]) => (state.modifierState & mask) !== 0).map(([name]) => name);

const characterKeyval = (keyName: string): number | undefined => {
    const [character, ...rest] = Array.from(keyName);

    return character === undefined || rest.length > 0 ? undefined : Gdk.unicodeToKeyval(character.codePointAt(0) ?? 0);
};

const namedKeyval = (keyName: string): number | undefined => {
    const keyval = Gdk.keyvalFromName(keyName);

    return keyval === Gdk.KEY_VoidSymbol ? undefined : keyval;
};

const findLayoutKey = (display: Gdk.Display, keyval: number): Gdk.KeymapKey | undefined =>
    display.mapKeyval(keyval)[1].find((candidate) => candidate.level < LEVEL_MODIFIERS.length);

const isCharacter = (keyval: number): boolean =>
    !CONTROL_CHARACTER.test(String.fromCodePoint(Gdk.keyvalToUnicode(keyval)));

const isTypeable = (keyval: number): boolean => {
    const display = Gdk.Display.getDefault();

    return isCharacter(keyval) || (display !== null && findLayoutKey(display, keyval) !== undefined);
};

const splitKeyToken = (token: string): Omit<KeyToken, "keyval"> & { keyName: string } => {
    if (token.startsWith("/")) {
        return { keyName: token.slice(1), pressCount: 0, isRelease: true };
    }

    const { heldName, count, release } = HELD_KEY.exec(token)?.groups ?? {};

    return heldName === undefined
        ? { keyName: token, pressCount: 1, isRelease: true }
        : { keyName: heldName, pressCount: Math.max(Number(count ?? 1), 1), isRelease: release === "/" };
};

const parseKeyToken = (token: string): KeyToken => {
    const { keyName, pressCount, isRelease } = splitKeyToken(token);
    const keyval = KEY_MAP[keyName] ?? characterKeyval(keyName) ?? namedKeyval(keyName);

    if (keyval === undefined) {
        throw usageError(new Error(`Unknown key: {${keyName}}`));
    }

    if (future.v3RealKeyEvents && !isTypeable(keyval)) {
        throw usageError(new Error(`No key of the keyboard layout types {${keyName}}`));
    }

    return { keyval, pressCount, isRelease };
};

const characterKeyActions = (character: string): KeyAction[] => {
    const keyval = Gdk.unicodeToKeyval(character.codePointAt(0) ?? 0);

    if (future.v3RealKeyEvents && !isTypeable(keyval)) {
        throw usageError(new Error(`No key of the keyboard layout types ${keyLabel(keyval)}`));
    }

    return [
        { keyval, isPress: true },
        { keyval, isPress: false },
    ];
};

const characterActions = (text: string): KeyAction[] => Array.from(text).flatMap(characterKeyActions);

const parseCharAt = (input: string, i: number): ParseStep => {
    const text = String.fromCodePoint(input.codePointAt(i) ?? 0);

    return { step: { text }, next: i + text.length };
};

const parseBraceAt = (input: string, i: number): ParseStep => {
    const endBrace = input.indexOf("}", i);

    if (endBrace === -1) {
        throw usageError(new Error(`Unclosed key descriptor at ${String(i)} in "${input}"; type a literal { as {{`));
    }

    const { keyval, pressCount, isRelease } = parseKeyToken(input.slice(i + 1, endBrace));
    const actions = Array.from({ length: pressCount }, (): KeyAction => ({ keyval, isPress: true }));

    if (isRelease) {
        actions.push({ keyval, isPress: false });
    }

    return { step: { actions }, next: endBrace + 1 };
};

const parseStepAt = (input: string, i: number): ParseStep => {
    if (input.startsWith(LITERAL_BRACE, i)) {
        return { step: { text: "{" }, next: i + LITERAL_BRACE.length };
    }

    return input[i] === "{" ? parseBraceAt(input, i) : parseCharAt(input, i);
};

const parseTypedInput = (input: string): TypedStep[] => {
    const steps: TypedStep[] = [];
    let i = 0;

    while (i < input.length) {
        const { step, next } = parseStepAt(input, i);
        steps.push(step);
        i = next;
    }

    return steps;
};

const parseKeyboardInput = (input: string): KeyAction[] =>
    parseTypedInput(input).flatMap((step) => ("actions" in step ? step.actions : characterActions(step.text)));

const updateModifierState = (state: UserEventState, action: KeyAction): void => {
    const mask = MODIFIER_KEYVAL_TO_MASK[action.keyval];

    if (!mask) {
        return;
    }

    if (action.isPress) {
        state.modifierState |= mask;
    } else {
        state.modifierState &= ~mask;
    }
};

const reportHeldModifiers = (modifierState: Gdk.ModifierType): void => {
    const keyboard = Gdk.Display.getDefault()?.getDefaultSeat()?.getKeyboard();

    if (!keyboard) {
        return;
    }

    const previous = keyboard.getModifierState();
    restoreKeyboard?.();

    restoreKeyboard =
        modifierState === Gdk.ModifierType.NO_MODIFIER_MASK
            ? null
            : patchMethods<EmulatedObject<Gdk.Device>>(keyboard, {
                  modifierState,
                  getModifierState: () => modifierState,
                  [emulatedProperties]: new Map([["modifier-state", modifierState]]),
              });

    if (keyboard.getModifierState() !== previous) {
        keyboard.notify("modifier-state");
    }
};

const isTriggerMatch = (
    trigger: Gtk.ShortcutTrigger | null,
    keyval: number,
    modifiers: Gdk.ModifierType,
    areMnemonicsEnabled: boolean,
): boolean => {
    if (trigger instanceof Gtk.KeyvalTrigger) {
        return trigger.getKeyval() === keyval && trigger.getModifiers() === modifiers;
    }

    if (trigger instanceof Gtk.MnemonicTrigger) {
        const mnemonicKeyval = keyval === Gdk.KEY_ISO_Left_Tab ? Gdk.KEY_Tab : Gdk.keyvalToLower(keyval);

        return areMnemonicsEnabled && trigger.getKeyval() === mnemonicKeyval;
    }

    if (trigger instanceof Gtk.AlternativeTrigger) {
        return (
            isTriggerMatch(trigger.getFirst(), keyval, modifiers, areMnemonicsEnabled) ||
            isTriggerMatch(trigger.getSecond(), keyval, modifiers, areMnemonicsEnabled)
        );
    }

    return false;
};

const isManagedController = (controller: Gtk.EventController): controller is Gtk.ShortcutController =>
    controller instanceof Gtk.ShortcutController && controller.getScope() !== Gtk.ShortcutScope.LOCAL;

const shortcutsOn = function* (controller: Gtk.ShortcutController): Generator<Gtk.Shortcut> {
    const count = controller.getNItems();

    for (let i = 0; i < count; i++) {
        const shortcut = controller.getItem(i);

        if (shortcut instanceof Gtk.Shortcut) {
            yield shortcut;
        }
    }
};

const managedShortcuts = function* (widget: Gtk.Widget): Generator<[Gtk.Shortcut, Gtk.Widget]> {
    for (const controller of controllersOn(widget).filter(isManagedController)) {
        for (const shortcut of shortcutsOn(controller)) {
            yield [shortcut, widget];
        }
    }

    for (const child of children(widget)) {
        yield* managedShortcuts(child);
    }
};

const managedShortcutHosts = (manager: Gtk.Widget, shortcuts: Gtk.Shortcut[]): Map<Gtk.Shortcut, Gtk.Widget> => {
    const hosts: Map<Gtk.Shortcut, Gtk.Widget> = new Map();

    for (const [shortcut, host] of managedShortcuts(manager)) {
        if (shortcuts.includes(shortcut)) {
            hosts.set(shortcut, host);
        }

        if (hosts.size === shortcuts.length) {
            break;
        }
    }

    return hosts;
};

const isShortcutManager = (controller: Gtk.ShortcutController): boolean =>
    SHORTCUT_MANAGER_CONTROLLER_NAMES.includes(controller.getName() ?? "");

const isShortcutLive = (host: Gtk.Widget): boolean => host.isSensitive() && host.getMapped();

const didRunShortcutAction = (shortcut: Gtk.Shortcut, host: Gtk.Widget, flags: Gtk.ShortcutActionFlags): boolean => {
    const action = shortcut.getAction();

    if (action === null || !isShortcutLive(host)) {
        return false;
    }

    return action.activate(flags, host, shortcut.getArguments());
};

const mnemonicModifiersFor = (widget: Gtk.Widget, keyval: number, modifiers: Gdk.ModifierType): Gdk.ModifierType => {
    const display = widget.getDisplay();
    const [, keys] = display.mapKeyval(keyval);
    const key = keys[0];
    const consumed = key === undefined ? 0 : display.translateKey(key.keycode, modifiers, key.group)[4];

    return modifiers & ~consumed & Gtk.acceleratorGetDefaultModMask();
};

const matchingShortcuts = (
    controller: Gtk.ShortcutController,
    widget: Gtk.Widget,
    keyval: number,
    modifiers: Gdk.ModifierType,
): MatchingShortcut[] => {
    const count = controller.getNItems();

    if (count === 0) {
        return [];
    }

    const areMnemonicsEnabled = mnemonicModifiersFor(widget, keyval, modifiers) === controller.getMnemonicsModifiers();
    const offset = areMnemonicsEnabled ? (lastActivatedShortcuts.get(controller) ?? 0) + 1 : 0;
    const matches: Omit<MatchingShortcut, "host">[] = [];

    for (let j = 0; j < count; j++) {
        const index = (offset + j) % count;
        const shortcut = controller.getItem(index);

        if (
            shortcut instanceof Gtk.Shortcut &&
            isTriggerMatch(shortcut.getTrigger(), keyval, modifiers, areMnemonicsEnabled)
        ) {
            matches.push({ shortcut, index });
        }
    }

    const hosts =
        matches.length > 0 && isShortcutManager(controller)
            ? managedShortcutHosts(
                  widget,
                  matches.map(({ shortcut }) => shortcut),
              )
            : new Map<Gtk.Shortcut, Gtk.Widget>();

    return matches
        .map((match) => ({ ...match, host: hosts.get(match.shortcut) ?? widget }))
        .filter(({ host }) => isShortcutLive(host));
};

const didActivateMatchingShortcut = (
    controller: Gtk.ShortcutController,
    widget: Gtk.Widget,
    keyval: number,
    modifiers: number,
): boolean => {
    const matches = matchingShortcuts(controller, widget, keyval, modifiers);

    for (const [index, match] of matches.entries()) {
        const flags = index === matches.length - 1 ? Gtk.ShortcutActionFlags.EXCLUSIVE : 0;

        if (didRunShortcutAction(match.shortcut, match.host, flags)) {
            lastActivatedShortcuts.set(controller, match.index);
            keepWrapper(controller);

            return true;
        }
    }

    return false;
};

const isTextViewKeyController = (controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    controllersOn(widget)
        .filter((current) => current instanceof Gtk.EventControllerKey)
        .toArray()
        .at(-1) === controller;

const isTextViewLibraryController = (controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.TextView && !isTextViewKeyController(controller, widget);

const isSearchBarKeyCapture = (controller: Gtk.EventController): boolean =>
    controller.getName() === SEARCH_BAR_CAPTURE_NAME;

const isFontChooserForwarder = (controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.FontChooserDialog && controller.getName() === null;

const isFileChooserForwarder = (_controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.FileChooserWidget || getWidgetTypeName(widget) === FILE_CHOOSER_ENTRY_TYPE_NAME;

const isLibraryEventReader = (_controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    EVENT_READING_LIBRARY_TYPE_NAMES.some((name) => {
        const type = typeFromName(name);

        return type !== TYPE_INVALID && typeIsA(getInstanceType(widget), type);
    });

const isDeprecatedPopup = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Popover &&
    (widget.getParent() instanceof Gtk.ComboBox || widget.hasCssClass(ENTRY_COMPLETION_CLASS));

const isDeprecatedWidgetForwarder = (_controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.TreeView ||
    getWidgetTypeName(widget) === CELL_EDITABLE_TYPE_NAME ||
    isDeprecatedPopup(widget);

const REAL_EVENT_KEY_HANDLERS: ((controller: Gtk.EventController, widget: Gtk.Widget) => boolean)[] = [
    isTextViewLibraryController,
    isSearchBarKeyCapture,
    isFileChooserForwarder,
    isFontChooserForwarder,
    isDeprecatedWidgetForwarder,
    isLibraryEventReader,
];

const needsRealKeyEvent = (controller: Gtk.EventController, widget: Gtk.Widget): boolean =>
    REAL_EVENT_KEY_HANDLERS.some((needsEvent) => needsEvent(controller, widget));

const isTreeSearchPopover = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Popover &&
    widget.getParent() instanceof Gtk.TreeView &&
    widget.getChild() instanceof Gtk.Text;

const isTreeSearchMove = (keyval: number, modifiers: Gdk.ModifierType): boolean =>
    TREE_SEARCH_MOVE_KEYVALS.has(keyval) ||
    (TREE_SEARCH_REPEAT_KEYVALS.has(keyval) && (modifiers & Gdk.ModifierType.CONTROL_MASK) !== 0);

const completionListFor = (controller: Gtk.EventController, widget: Gtk.Widget): Gtk.Widget | null =>
    controller.getName() === SOURCE_COMPLETION_CONTROLLER_NAME
        ? (children(widget).find((child) => getWidgetTypeName(child) === SOURCE_COMPLETION_LIST_TYPE_NAME) ?? null)
        : null;

const isKeyStopController = (controller: Gtk.EventController, widget: Gtk.Widget): controller is KeyStopController => {
    if (controller instanceof Gtk.ShortcutController) {
        return controller.getScope() === Gtk.ShortcutScope.LOCAL;
    }

    if (controller instanceof Gtk.EventControllerLegacy) {
        return hasSignalListener(controller, LEGACY_CONTROLLER_SIGNALS);
    }

    return (
        controller instanceof Gtk.EventControllerKey &&
        (hasSignalListener(controller, KEY_CONTROLLER_SIGNALS) || !needsRealKeyEvent(controller, widget))
    );
};

const keyStopFor = (controller: Gtk.EventController, widget: Gtk.Widget): KeyStop | null => {
    const completionList = completionListFor(controller, widget);

    if (completionList !== null) {
        return { widget, completionList };
    }

    return isKeyStopController(controller, widget) ? { widget, controller } : null;
};

const keyStopsInPhase = (widget: Gtk.Widget, phase: Gtk.PropagationPhase, target: Gtk.Widget): KeyStop[] => {
    const stops: KeyStop[] = [];

    for (const controller of controllersOn(widget)) {
        const stop =
            controller.getPropagationPhase() === phase &&
            receivesEventsFor(widget, controller.getPropagationLimit(), target)
                ? keyStopFor(controller, widget)
                : null;

        if (stop !== null) {
            stops.push(stop);
        }
    }

    return stops;
};

const forwardedKeyStops = (target: Gtk.Widget): KeyStop[] =>
    [Gtk.PropagationPhase.CAPTURE, Gtk.PropagationPhase.TARGET, Gtk.PropagationPhase.BUBBLE].flatMap((phase) =>
        keyStopsInPhase(target, phase, target),
    );

const holdsFocus = (widget: Gtk.Widget): boolean => {
    const focus = widget.getRoot()?.getFocus();

    return focus?.getMapped() === true && (focus === widget || focus.isAncestor(widget));
};

const isGrabbingPopover = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Popover && widget.getAutohide() && widget.getMapped();

const findKeyWindow = (widget: Gtk.Widget): Gtk.Root | null => {
    const root = widget.getRoot();

    return root?.getMapped() ? root : (activeToplevel() ?? mappedToplevels()[0] ?? null);
};

const waitForDialogFocus = async (widget: Gtk.Widget): Promise<void> => {
    const dialog = getVisibleDialog(findKeyWindow(widget) ?? widget);

    for (let frame = 0; frame < DIALOG_OPENING_FRAMES && dialog !== null && !holdsFocus(dialog); frame++) {
        await scheduleNextFrame(dialog);
    }
};

const getKeyFocus = (window: Gtk.Root): Gtk.Widget => {
    const focus = window.getFocus();

    return focus?.getMapped() ? focus : window;
};

const keyPropagationPath = (window: Gtk.Root, grab: Gtk.Widget | null): KeyPath => {
    const focus = getKeyFocus(window);
    const eventWidget = grab === null || (focus.isSensitive() && focus.isAncestor(grab)) ? focus : grab;
    const path: KeyPath = [eventWidget];

    for (const ancestor of ancestors(eventWidget)) {
        path.push(ancestor);

        if (ancestor === grab) {
            break;
        }
    }

    return path;
};

const findTreeSearchText = (tree: Gtk.TreeView): Gtk.Widget | null => {
    const entry = tree.getSearchEntry();

    return entry && getEditableDelegate(entry);
};

const addFound = (widgets: Set<Gtk.Widget>, found: Gtk.Widget | null): void => {
    if (found !== null) {
        widgets.add(found);
    }
};

const keyRouteThrough = (window: Gtk.Root): KeyRoute => {
    const captureWidgets = new Set<Gtk.Widget>();
    const treeSearchTexts = new Set<Gtk.Widget>();
    let grab: Gtk.Widget | null = null;

    for (const widget of descendants(window)) {
        if (isGrabbingPopover(widget)) {
            grab = widget;
        } else if (widget instanceof Gtk.SearchEntry) {
            addFound(captureWidgets, widget.getKeyCaptureWidget());
        } else if (widget instanceof Gtk.TreeView) {
            addFound(treeSearchTexts, findTreeSearchText(widget));
        }
    }

    return { path: keyPropagationPath(window, grab), captureWidgets, treeSearchTexts };
};

const isLibraryKeyStop = (stop: KeyStop): stop is LibraryKeyStop =>
    "controller" in stop &&
    stop.controller instanceof Gtk.EventControllerKey &&
    !hasSignalListener(stop.controller, KEY_CONTROLLER_SIGNALS);

const isSearchEntryKeyCapture = (stop: KeyStop, { captureWidgets }: KeyRoute): boolean =>
    isLibraryKeyStop(stop) && captureWidgets.has(stop.widget) && stop.controller.getName() === null;

const keyPropagationChain = (route: KeyRoute): KeyStop[] => {
    const { path } = route;
    const [eventWidget] = path;

    return [
        ...path.toReversed().flatMap((current) => keyStopsInPhase(current, Gtk.PropagationPhase.CAPTURE, eventWidget)),
        ...keyStopsInPhase(eventWidget, Gtk.PropagationPhase.TARGET, eventWidget),
        ...path.flatMap((current) => keyStopsInPhase(current, Gtk.PropagationPhase.BUBBLE, eventWidget)),
    ].filter((stop) => !isSearchEntryKeyCapture(stop, route));
};

const keySourceFor = (widget: Gtk.Widget): KeySource => {
    const surface = widget.getRoot()?.getSurface();
    const keyboard = widget.getDisplay().getDefaultSeat()?.getKeyboard();

    if (!surface || !keyboard) {
        throw new Error("Keys need a realized window on a display with a keyboard");
    }

    return { surface, keyboard };
};

const didCommitCharacter = (inputMethod: Gtk.IMContext, keyval: number, modifiers: Gdk.ModifierType): boolean => {
    const character = String.fromCodePoint(Gdk.keyvalToUnicode(keyval));

    if ((modifiers & NO_TEXT_INPUT_MODIFIERS) !== 0 || CONTROL_CHARACTER.test(character)) {
        return false;
    }

    inputMethod.emit("commit", character);

    return true;
};

const didInputMethodFilter = (
    inputMethod: Gtk.IMContext,
    widget: Gtk.Widget,
    action: KeyAction,
    modifiers: Gdk.ModifierType,
): boolean => {
    const key = findLayoutKey(widget.getDisplay(), action.keyval);

    if (key === undefined) {
        return action.isPress && didCommitCharacter(inputMethod, action.keyval, modifiers);
    }

    const { surface, keyboard } = keySourceFor(widget);
    const levelModifiers = LEVEL_MODIFIERS[key.level] ?? 0;

    return inputMethod.filterKey(
        action.isPress,
        surface,
        keyboard,
        action.time ?? Gdk.CURRENT_TIME,
        key.keycode,
        modifiers | levelModifiers,
        key.group,
    );
};

const createKeyEvent = (widget: Gtk.Widget, action: KeyAction, modifiers: Gdk.ModifierType): Gdk.KeyEvent | null => {
    const source = new KeyEventSourceClass();
    didInputMethodFilter(source, widget, action, modifiers);
    const { event } = source;

    if (event !== null) {
        const isModifier = LAYOUT_MODIFIER_KEYVALS.has(action.keyval);
        patchMethods(event, { isModifier: () => isModifier });
    }

    return event;
};

const createHeldKeyEvent = (
    widget: Gtk.Widget,
    action: KeyAction,
    modifiers: Gdk.ModifierType,
): Gdk.KeyEvent | null => {
    const event = createKeyEvent(widget, action, modifiers);

    return event?.getKeyval() === action.keyval && event.getModifierState() === modifiers ? event : null;
};

const currentEventMethods = (event: Gdk.Event) => ({
    getCurrentEvent: () => event,
    getCurrentEventDevice: () => event.getDevice(),
    getCurrentEventState: () => event.getModifierState(),
    getCurrentEventTime: () => event.getTime(),
});

const didLegacyControllerHandle = (
    controller: Gtk.EventControllerLegacy,
    widget: Gtk.Widget,
    action: KeyAction,
    modifiers: Gdk.ModifierType,
): boolean => {
    const event = createKeyEvent(widget, action, modifiers);

    if (event === null) {
        return false;
    }

    const restore = patchMethods<Gtk.EventController>(controller, currentEventMethods(event));

    try {
        return controller.emit("event", event);
    } finally {
        restore();
    }
};

const didInputMethodTake = (
    controller: Gtk.EventControllerKey,
    widget: Gtk.Widget,
    action: KeyAction,
    modifiers: Gdk.ModifierType,
): boolean => {
    const inputMethod = controller.getImContext();

    if (inputMethod === null || !didInputMethodFilter(inputMethod, widget, action, modifiers)) {
        return false;
    }

    controller.emit("im-update");

    return true;
};

const emitModifiersChange = (controller: Gtk.EventControllerKey, modifiers: Gdk.ModifierType): void => {
    if ((lastModifiers.get(controller) ?? Gdk.ModifierType.NO_MODIFIER_MASK) === modifiers) {
        return;
    }

    lastModifiers.set(controller, modifiers);
    keepWrapper(controller);
    controller.emit("modifiers", modifiers);
};

const didKeyControllerHandle = (
    controller: Gtk.EventControllerKey,
    widget: Gtk.Widget,
    action: KeyAction,
    modifiers: Gdk.ModifierType,
): boolean => {
    const event = createHeldKeyEvent(widget, action, modifiers);
    const keycode = event?.getKeycode() ?? 0;

    const restore = patchMethods<Gtk.EventControllerKey>(
        controller,
        event === null
            ? { getCurrentEventState: () => modifiers }
            : { ...currentEventMethods(event), getGroup: () => event.getLayout() },
    );

    try {
        if (didInputMethodTake(controller, widget, action, modifiers)) {
            return true;
        }

        emitModifiersChange(controller, modifiers);

        if (!action.isPress) {
            controller.emit("key-released", action.keyval, keycode, modifiers);

            return handledPresses.get(controller)?.delete(action.keyval) === true;
        }

        const isHandled = controller.emit("key-pressed", action.keyval, keycode, modifiers);

        if (isHandled) {
            handledPresses.set(controller, (handledPresses.get(controller) ?? new Set()).add(action.keyval));
            keepWrapper(controller);
        }

        return isHandled;
    } finally {
        restore();
    }
};

const didKeyOrLegacyControllerHandle = (
    controller: KeyEventController,
    widget: Gtk.Widget,
    action: KeyAction,
    modifiers: Gdk.ModifierType,
): boolean =>
    controller instanceof Gtk.EventControllerLegacy
        ? didLegacyControllerHandle(controller, widget, action, modifiers)
        : didKeyControllerHandle(controller, widget, action, modifiers);

const didCompletionHandlePress = (completionList: Gtk.Widget, keyval: number, modifiers: Gdk.ModifierType): boolean => {
    if (!completionList.getVisible()) {
        return false;
    }

    if (keyval === Gdk.KEY_Escape) {
        completionList.setVisible(false);

        return false;
    }

    const box = descendants(completionList).find(
        (descendant) => getWidgetTypeName(descendant) === SOURCE_COMPLETION_LIST_BOX_TYPE_NAME,
    );

    return box !== undefined && forwardedKeyStops(box).some((stop) => didStopHandlePress(stop, keyval, modifiers));
};

function didStopHandlePress(stop: KeyStop, keyval: number, modifiers: Gdk.ModifierType): boolean {
    if ("completionList" in stop) {
        return didCompletionHandlePress(stop.completionList, keyval, modifiers);
    }

    const { controller, widget } = stop;

    if (controller instanceof Gtk.ShortcutController) {
        return runWithEventState(controller, modifiers, () =>
            didActivateMatchingShortcut(controller, widget, keyval, modifiers),
        );
    }

    return didKeyOrLegacyControllerHandle(controller, widget, { keyval, isPress: true }, modifiers);
}

const keyTargetFor = (widget: Gtk.Widget): KeyTarget => {
    const root = widget.getRoot();

    return { root, focus: root instanceof Gtk.Window ? root.getFocus() : null };
};

const isKeyTargetInvalidated = (widget: Gtk.Widget, target: KeyTarget): boolean => {
    const current = keyTargetFor(widget);

    return current.root !== target.root || current.focus !== target.focus || !widget.getMapped();
};

const isTreeSearchForwarded = (
    { widget }: LibraryKeyStop,
    { treeSearchTexts }: KeyRoute,
    keyval: number,
    modifiers: Gdk.ModifierType,
): boolean =>
    !isTreeSearchMove(keyval, modifiers) &&
    (isTreeSearchPopover(widget) ? !TREE_SEARCH_CANCEL_KEYVALS.has(keyval) : treeSearchTexts.has(widget));

const didRouteStopHandlePress = (
    stop: KeyStop,
    route: KeyRoute,
    keyval: number,
    modifiers: Gdk.ModifierType,
): boolean =>
    isLibraryKeyStop(stop) && isTreeSearchForwarded(stop, route, keyval, modifiers)
        ? didInputMethodTake(stop.controller, stop.widget, { keyval, isPress: true }, modifiers)
        : didStopHandlePress(stop, keyval, modifiers);

const didHandlePress = (route: KeyRoute, keyval: number, modifiers: Gdk.ModifierType): boolean => {
    const [widget] = route.path;
    const target = keyTargetFor(widget);

    for (const stop of keyPropagationChain(route)) {
        if (didRouteStopHandlePress(stop, route, keyval, modifiers) || isKeyTargetInvalidated(widget, target)) {
            return true;
        }
    }

    return false;
};

const didStopHandleRelease = (stop: KeyStop, keyval: number, modifiers: Gdk.ModifierType): boolean =>
    "controller" in stop &&
    !(stop.controller instanceof Gtk.ShortcutController) &&
    didKeyOrLegacyControllerHandle(stop.controller, stop.widget, { keyval, isPress: false }, modifiers);

const emitKeyReleased = (route: KeyRoute, keyval: number, modifiers: Gdk.ModifierType): void => {
    const [widget] = route.path;

    for (const stop of keyPropagationChain(route)) {
        if (didStopHandleRelease(stop, keyval, modifiers) || !widget.getRealized()) {
            return;
        }
    }
};

const didApplyKeyPress = (route: KeyRoute, keyval: number, modifiers: Gdk.ModifierType): boolean => {
    const [widget] = route.path;

    if (didHandlePress(route, keyval, modifiers)) {
        return true;
    }

    if (keyval === Gdk.KEY_Return && widget instanceof Gtk.Editable) {
        emitEvent(createEvent(widget, "activate"));

        return true;
    }

    return false;
};

const didCommitToFocus = (window: Gtk.Root, keyval: number, modifiers: Gdk.ModifierType): boolean => {
    const inputMethod = queryAllControllers(getKeyFocus(window), Gtk.EventControllerKey)
        .map((controller) => controller.getImContext())
        .find((context) => context !== null);

    if (!inputMethod) {
        throw usageError(
            new Error(
                `No key of the keyboard layout types ${keyLabel(keyval)}, and the focus widget has no input method ` +
                    "that takes it as committed text",
            ),
        );
    }

    return didCommitCharacter(inputMethod, keyval, modifiers);
};

const didGtkHandleKey = (widget: Gtk.Widget, action: KeyAction, modifiers: Gdk.ModifierType): boolean => {
    const window = findKeyWindow(widget);
    const surface = window?.getSurface();

    if (!window || !surface) {
        return false;
    }

    const event = createKeyEvent(window, { ...action, time: Math.trunc(now()) }, modifiers);

    if (event === null) {
        return action.isPress && didCommitToFocus(window, action.keyval, modifiers);
    }

    return surface.emit("event", event) === true;
};

const didGtkHandleAction = (widget: Gtk.Widget, state: UserEventState, action: KeyAction): boolean => {
    const modifiers = state.modifierState;
    updateModifierState(state, action);
    const isHandled = didGtkHandleKey(widget, action, modifiers);
    reportHeldModifiers(state.modifierState);

    return isHandled;
};

const needsShift = (widget: Gtk.Widget, state: UserEventState, keyval: number): boolean => {
    const key = findLayoutKey(widget.getDisplay(), keyval);

    return (
        key !== undefined &&
        LEVEL_MODIFIERS[key.level] === Gdk.ModifierType.SHIFT_MASK &&
        (state.modifierState & Gdk.ModifierType.SHIFT_MASK) === 0 &&
        MODIFIER_KEYVAL_TO_MASK[keyval] === undefined
    );
};

const isUnhandledGtkPress = (widget: Gtk.Widget, state: UserEventState, action: KeyAction): boolean => {
    if (MODIFIER_KEYVAL_TO_MASK[action.keyval] === Gdk.ModifierType.SHIFT_MASK) {
        state.shiftedKeys.clear();
    } else if (action.isPress && needsShift(widget, state, action.keyval)) {
        state.shiftedKeys.add(action.keyval);
        didGtkHandleAction(widget, state, { keyval: Gdk.KEY_Shift_L, isPress: true });
    }

    const isHandled = didGtkHandleAction(widget, state, action);

    if (!action.isPress && state.shiftedKeys.delete(action.keyval)) {
        didGtkHandleAction(widget, state, { keyval: Gdk.KEY_Shift_L, isPress: false });
    }

    return action.isPress && !isHandled && MODIFIER_KEYVAL_TO_MASK[action.keyval] === undefined;
};

const isUnhandledPress = (widget: Gtk.Widget, state: UserEventState, action: KeyAction): boolean => {
    if (action.isPress) {
        state.hideTooltip?.();
    }

    if (future.v3RealKeyEvents) {
        return isUnhandledGtkPress(widget, state, action);
    }

    const modifiers = state.modifierState;
    updateModifierState(state, action);
    const window = findKeyWindow(widget);
    const route = window && keyRouteThrough(window);

    if (!action.isPress) {
        if (route) {
            emitKeyReleased(route, action.keyval, modifiers);
        }

        return false;
    }

    const isHandled = route !== null && didApplyKeyPress(route, action.keyval, modifiers);

    return !isHandled && MODIFIER_KEYVAL_TO_MASK[action.keyval] === undefined;
};

const followKeyFocus = (widget: Gtk.Widget): (() => Gtk.Widget) => {
    const window = widget.getRoot() ?? widget;
    const { focus: startFocus } = keyTargetFor(widget);

    return () => {
        const keyWindow = findKeyWindow(window);

        if (keyWindow === null) {
            return window;
        }

        const focus = getKeyFocus(keyWindow);
        const isKept = focus === keyWindow || focus === startFocus || focus.isAncestor(widget);

        return widget.getMapped() && isKept ? widget : focus;
    };
};

const keySteps = function* (
    widget: Gtk.Widget,
    state: UserEventState,
    actions: KeyAction[],
    unhandled: number[] = [],
): Generator<Step> {
    const window = widget.getRoot() ?? widget;

    for (const action of actions) {
        yield async () => {
            await waitForDialogFocus(window);

            if (isUnhandledPress(window, state, action)) {
                unhandled.push(action.keyval);
            }
        };
    }
};

const tab = (state: UserEventState, widget: Gtk.Widget, options: TabOptions = {}): Promise<void> => {
    if (future.v3RealKeyEvents) {
        const input = options.isShiftHeld ? "{Shift>}{Tab}{/Shift}" : "{Tab}";

        return wrapEvent(widget, keySteps(widget, state, parseKeyboardInput(input)));
    }

    const direction = options.isShiftHeld ? Gtk.DirectionType.TAB_BACKWARD : Gtk.DirectionType.TAB_FORWARD;

    return wrapEvent(widget, [
        () => {
            widget.getRoot()?.childFocus(direction);
        },
    ]);
};

const keyLabel = (keyval: number): string => {
    const name = Object.keys(KEY_MAP).find((key) => KEY_MAP[key] === keyval);
    const character = String.fromCodePoint(Gdk.keyvalToUnicode(keyval));

    if (name !== undefined) {
        return `{${name}}`;
    }

    return CONTROL_CHARACTER.test(character) ? `{${Gdk.keyvalName(keyval) ?? String(keyval)}}` : character;
};

const canTakeFocus = (widget: Gtk.Widget): boolean => widget.getFocusable() && widget.getCanFocus();

const focusKeyTarget = async (widget: Gtk.Widget): Promise<void> => {
    await waitForDialogFocus(widget);

    if (holdsFocus(widget)) {
        return;
    }

    const delegate = getEditableDelegate(widget);

    if (delegate instanceof Gtk.Text && delegate.getMapped() && canTakeFocus(delegate)) {
        delegate.grabFocusWithoutSelecting();
    } else {
        widget.grabFocus();
    }
};

const keyboard = (state: UserEventState, widget: Gtk.Widget, input: string): Promise<void> => {
    const steps = function* (): Generator<Step> {
        const window = widget.getRoot() ?? widget;
        yield () => focusKeyTarget(widget);
        yield* keySteps(window, state, parseKeyboardInput(input));
    };

    return wrapEvent(widget, steps());
};

const reportKeyboard = async (state: UserEventState, widget: Gtk.Widget, input: string): Promise<KeyboardReport> => {
    const unhandled: number[] = [];
    let keyWidget = widget;

    const steps = function* (): Generator<Step> {
        const window = widget.getRoot() ?? widget;

        yield async () => {
            await focusKeyTarget(widget);
            const keyWindow = findKeyWindow(widget);
            keyWidget = keyWindow ? keyRouteThrough(keyWindow).path[0] : widget;
        };

        yield* keySteps(window, state, parseKeyboardInput(input), unhandled);
    };

    await wrapEvent(widget, steps());

    return { unhandledKeys: [...new Set(unhandled.map(keyLabel))], keyWidget };
};

const focusedKeyWidget = (): Gtk.Widget => {
    const window = activeToplevel() ?? mappedToplevels()[0];

    if (window === undefined) {
        throw usageError(new Error("No window is open to receive the keys"));
    }

    return getKeyFocus(window);
};

class KeyEventSource extends Gtk.IMContext {
    event: Gdk.KeyEvent | null = null;

    protected override vfuncFilterKeypress(event: Gdk.Event): boolean {
        this.event = event instanceof Gdk.KeyEvent ? event : null;

        return false;
    }
}

const KeyEventSourceClass = getSharedClass(Symbol.for("gtkx.testing.key-event-source"), KeyEventSource, () =>
    registerClass(KeyEventSource, { typeName: "GtkxTestingKeyEventSource" }),
);

export {
    characterActions,
    focusedKeyWidget,
    followKeyFocus,
    heldModifiers,
    keyboard,
    type KeyboardReport,
    keySteps,
    parseTypedInput,
    reportHeldModifiers,
    reportKeyboard,
    tab,
    type TabOptions,
    type TypedStep,
    waitForDialogFocus,
};
