import { type ControlledProp, defaultPropName } from "@gtkx/config/elements";
import type { SignalHandler } from "@gtkx/runtime";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import {
    coerceProperty,
    getInstanceType,
    isReadableProperty as isReadableObjectProperty,
    onceSignal,
    signalForHandlerName,
    TYPE_INVALID,
    typeFromName,
} from "@gtkx/runtime";
import { getExactWrapperClass, getObjectPropertyDefault, isDerivedType, signalNamesFor } from "@gtkx/runtime/internal";
import {
    camelCase,
    CONSTRUCT_ONLY_PROP_CHANGE,
    createLogger,
    drain,
    isDeepEqual,
    kebabCase,
    type Logger,
    lowerFirst,
    toCamelIdentifier,
    unsanitizeIdentifier,
    upperFirst,
} from "@gtkx/utils";
import { closestMatch } from "leven";
import { Fragment, isValidElement, type ReactElement } from "react";
import type { ElementBehavior, Props } from "./registry.js";
import {
    applyAccessibleProps,
    isAccessibleProp,
    isNeutralWidgetProp,
    updateAccessibleProps,
} from "../utils/accessible-props.js";
import { describeElement, warnDismissal, warnMissingChild } from "../utils/dismissal.js";
import { replacedPropsFor, slotNameFor, valuePropFor } from "./behaviors.js";
import { runCommitWork, runPropWrite } from "./commit-errors.js";
import { startEditing, watchHiddenFocus } from "./focus.js";
import { keepingMenuPlace } from "./menu-places.js";
import {
    getPropertyName,
    hasProperty,
    isKnownProp,
    isReadableProperty,
    propertyNameFor,
    type TypeInfo,
    typeInfoFor,
} from "./metadata.js";
import {
    type AnyNode,
    childNodes,
    DEFAULT_SLOT,
    ELEMENT_KIND,
    type ElementNode,
    elementNodes,
    isBoundaryHidden,
    isPageNode,
    isUncommitted,
    type LazyNode,
    lazyTarget,
    markCommitted,
    markUncommitted,
    type PlacedChild,
    type SignalTarget,
} from "./node.js";
import {
    type ActivityRecord,
    hidePageContent,
    isActivityHidden,
    recordWhileHidden,
    setActivityHidden,
    showOnScreen,
    shownValue,
    showPageContent,
    takeActivityHidden,
    whileRevealing,
} from "./on-screen.js";
import { replaceRemovedPage } from "./removed-pages.js";
import {
    applyMutation,
    applyPlacement,
    applyWrite,
    connectHandler,
    disconnectHandler,
    isApplyingWrite,
    releaseNotifies,
    scheduleQueuedNotifies,
    settleQueuedNotifies,
    whileInserting,
} from "./signals.js";
import { commitStyle, updateStyle } from "./style.js";
import {
    hasSameText,
    heldText,
    isContentPaintableProp,
    keepingBufferSelection,
    keepingEditableSelection,
    deferTagProps,
    flushTextHosts,
    markTextDirty,
    replaceBufferText,
    TEXT_PROP,
    watchHistory,
    writeEditableText,
} from "./text.js";

type PropDelta = { name: string; value: unknown; prevValue: unknown };
/** What waits for the end of the commit: `take` writes a prop, after the value it had, `replaced`, has left its place. */
type Handover = { replaced?: unknown; take: () => void };
type LeftHolder = { holder: WeakRef<GObject.Object>; name: string };
type StackPage = Gtk.StackPage | Adw.ViewStackPage;
type BehaviorUpdateContext = { target: SignalTarget; prev: Props; next: Props; consumed: Set<string> };
type PropChange = { prev: Props; next: Props };

const CHILDREN_PROP = "children";
const REACT_RESERVED_PROPS = new Set([CHILDREN_PROP, "ref", "key"]);
const UNWRITTEN_PROPS = new Set(["ref", "key", "style"]);
const NOTIFY_PREFIX = "onNotify";
const NOTIFY_SIGNAL_PREFIX = "notify::";
const HANDLER_NAME = /^on[A-Z]/;
const VISIBLE_PROP = "visible";
const EDITING_PROP = "editing";
const GROUP_PROP = "group";
const ACTIVE_PROP = "active";
const TITLEBAR_PROP = "titlebar";
const LAYOUT_MANAGER_PROP = "layoutManager";
const PAGE_NAME_PROP = "name";

/**
 * A write of `true` to an anchored prop waiting for the widget to be on screen: written unseen by any handler when a
 * default or a reveal asked for it, and also made while the prop is left out when they did.
 */
type Opening = { isQuiet: boolean; isUncontrolled: boolean };

/** The layout manager a widget has of its own, and the props React removed since the widget last got another one. */
type OwnLayout = { manager: Gtk.LayoutManager | null; removed: Set<string> };

/** A popover that opened, and whether GTK found room for it, which it decides as it lays out the next frame. */
type ShownPopover = { isPlaced: boolean };
const accessibleDirty: Map<ElementNode, Props | null> = new Map();
const insertedElements: Set<ElementNode> = new Set();
const mountingWindows: Set<ElementNode> = new Set();
const dependentPropsDirty: Set<ElementNode> = new Set();
const dependentValuesBefore: Map<ElementNode, Props> = new Map();
const committedControlled: Set<ElementNode> = new Set();
const changedControlled: Set<ElementNode> = new Set();
const pendingOpenings: WeakMap<ElementNode, Opening> = new WeakMap();
const shownPopovers: WeakMap<ElementNode, ShownPopover> = new WeakMap();
const uncommittedPlacements: WeakMap<ElementNode, Map<string, () => void>> = new WeakMap();
const waitingDefaults: WeakMap<ElementNode, Set<string>> = new WeakMap();
const placedPositions: Map<ElementNode, Set<string>> = new Map();
const changedElements: Set<ElementNode> = new Set();
const groupedButtons: Set<ElementNode> = new Set();
const changedGroups: Map<unknown, ElementNode> = new Map();
const changedActives: Set<ElementNode> = new Set();
const heldProps: WeakMap<ElementNode, Set<string>> = new WeakMap();
const leftHolders: WeakMap<Gtk.Widget | Gtk.LayoutManager, LeftHolder[]> = new WeakMap();
const pendingHandovers: Map<ElementNode, Map<string, Handover>> = new Map();
const ownLayouts: WeakMap<GObject.Object, OwnLayout> = new WeakMap();
const takenPageNames: Map<StackPage, { name: string; interim: string }> = new Map();
const log: Logger = createLogger("react");

const isHandlerName = (name: string): boolean => HANDLER_NAME.test(name);
const notifiedAccessor = (name: string): string => lowerFirst(name.slice(NOTIFY_PREFIX.length));

const unknownSignalError = (typeName: string, type: bigint, name: string): Error => {
    const nearest = nearestProp(name, signalNamesFor(type).map(handlerNameFor));
    const declaring = isDerivedType(type)
        ? `, or declare the one '${name}' stands for when its class is registered`
        : "";
    const hint = nearest === undefined ? `Name a signal the element has${declaring}.` : `Did you mean '${nearest}'?`;

    return new Error(`The handler prop '${name}' of <${typeName}> matches no signal of ${typeName}. ${hint}`);
};

const FOREIGN_PROPS: Map<string, string> = new Map([
    ["child", "children"],
    ["childWidget", "children"],
    ["class", "cssClasses"],
    ["className", "cssClasses"],
    ["content", "children"],
    ["disabled", "sensitive"],
    ["hidden", "visible"],
]);

const nearestProp = (name: string, candidates: string[]): string | undefined => {
    const spelled = FOREIGN_PROPS.get(name) ?? camelCase(name);

    if (spelled !== name && candidates.includes(spelled)) {
        return spelled;
    }

    return closestMatch(name, candidates, { maxDistance: Math.max(2, Math.floor(name.length / 3)) });
};

const isSlotName = (info: TypeInfo, name: string): boolean =>
    info.behaviors.some((behavior) => slotNameFor(behavior) === name);

/** Whether `value` is one that React renders nothing for, such as `false` or an empty array. */
const isEmptyNode = (value: unknown): boolean =>
    value === undefined ||
    value === null ||
    value === "" ||
    typeof value === "boolean" ||
    (Array.isArray(value) && value.every(isEmptyNode));

const wrapperPrototype = (typeName: string): object => getExactWrapperClass(typeFromName(typeName), typeName).prototype;

/**
 * Whether an element passed as `name` has a place on the type: a property or setter that holds its object, or a
 * behavior whose `attach` can claim it. A hand-written `attach` has no slot, so it can claim any.
 */
const canPlaceElement = (info: TypeInfo, name: string): boolean =>
    isKnownProp(info, wrapperPrototype(info.typeName), name) ||
    info.behaviors.some((behavior) => behavior.attach !== undefined && (slotNameFor(behavior) ?? name) === name);

const unknownPropHint = (typeName: string): string => {
    const lead = isDerivedType(typeFromName(typeName))
        ? "Declare a property of that name when its class is registered."
        : `Check the element reference for the props <${typeName}> takes.`;

    return (
        `${lead} A custom prop needs the element behavior that applies it, in the module that elements.behaviors ` +
        "names in gtkx.config.ts."
    );
};

const unknownPropError = (typeName: string, info: TypeInfo, name: string, consumed: Set<string>): Error => {
    const candidates = [...Object.keys(info.properties), ...consumed, ...(info.isLazy ? ["children"] : [])].filter(
        (candidate) => !info.omittedProps.has(candidate),
    );
    const nearest = nearestProp(name, candidates);
    const hint = nearest === undefined ? unknownPropHint(typeName) : `Did you mean '${nearest}'?`;

    return new Error(`<${typeName}> has no prop '${name}'. ${hint}`);
};

const unknownNotifyError = (typeName: string, info: TypeInfo, name: string): Error => {
    const nearest = nearestProp(notifiedAccessor(name), Object.keys(info.properties));
    const hint =
        nearest === undefined ? `Name a property of ${typeName}.` : `Did you mean 'onNotify${upperFirst(nearest)}'?`;

    return new Error(`The handler prop '${name}' of <${typeName}> matches no property of ${typeName}. ${hint}`);
};

/**
 * Throws for a prop named in `names` that the lazy element `typeName` does not take, including the construct-only
 * props its container sets and handlers for signals it does not have or properties it does not have. It runs before
 * the container creates the object, which a page with no children never gets, so the prop is reported whether or not
 * the page has a child. A behavior whose `update` may consume props it does not name leaves the other names to the
 * check {@link applyAdoptedProps} makes once the object exists.
 */
const refuseUnknownLazyProps = (typeName: string, names: Iterable<string>): void => {
    const info = typeInfoFor(typeName);
    const consumed = new Set(info.behaviors.map(valuePropFor).filter((name) => name !== undefined));
    const takesUnnamedProps = info.behaviors.some(
        (behavior) => behavior.update !== undefined && valuePropFor(behavior) === undefined,
    );

    for (const name of names) {
        if (isHandlerName(name) && !hasProperty(info, name)) {
            signalForHandler(typeName, info, name, null);
        } else {
            const isTaken =
                !info.omittedProps.has(name) &&
                (takesUnnamedProps ||
                    isReservedName(name, info) ||
                    consumed.has(name) ||
                    isKnownProp(info, wrapperPrototype(typeName), name));

            if (!isTaken && !isSlotName(info, name)) {
                throw unknownPropError(typeName, info, name, consumed);
            }
        }
    }
};

/** The error for a prop that `typeName` inherits but its library does not support. */
const unsupportedPropError = (typeName: string, name: string): Error =>
    new Error(
        `<${typeName}> does not support ${name}: its library crashes the process or logs criticals when the property ` +
            "is set.",
    );

/**
 * Throws for a prop that the library of `typeName` does not support, and warns in development about one that throws
 * only under `future.v3ExactPropTypes`.
 */
const refuseUnsupportedProp = (typeName: string, info: TypeInfo, name: string): void => {
    if (info.unsupportedProps.has(name)) {
        throw unsupportedPropError(typeName, name);
    }

    if (process.env.NODE_ENV !== "production" && info.flaggedUnsupportedProps.has(name)) {
        const { message } = unsupportedPropError(typeName, name);
        log.warn(`${message} GTKX 3 will throw here; set future.v3ExactPropTypes to throw now.`);
    }
};

/**
 * Whether `target` has a property or setter to write the prop to. A slot and a prop the element does not know have
 * none: they take a value React renders nothing for as they take `null`, and an unknown prop throws for any other.
 */
const isWritableProp = (
    target: SignalTarget,
    info: TypeInfo,
    { name, value }: Omit<PropDelta, "prevValue">,
    consumed: Set<string>,
): boolean => {
    if (value !== null && value !== undefined) {
        refuseUnsupportedProp(target.typeName, info, name);
    }

    if (isKnownProp(info, Reflect.getPrototypeOf(target.object), name)) {
        return true;
    }

    if (!isEmptyNode(value) && !isSlotName(info, name)) {
        throw unknownPropError(target.typeName, info, name, consumed);
    }

    return false;
};

/**
 * The signal that the handler prop `name` of `typeName` connects to on `object`, or on an object of that type before
 * it exists. An `onNotify…` handler is for a property of the element or a readable property GObject finds on its type.
 * Throws for a handler matching no such property or signal.
 */
const signalForHandler = (typeName: string, info: TypeInfo, name: string, object: GObject.Object | null): string => {
    if (name === NOTIFY_PREFIX) {
        return "notify";
    }

    const type = object === null ? typeFromName(typeName) : getInstanceType(object);

    if (name.startsWith(NOTIFY_PREFIX)) {
        const accessor = notifiedAccessor(name);
        const property =
            (object === null ? undefined : getPropertyName(object, accessor)) ??
            propertyNameFor(info, accessor) ??
            unsanitizeIdentifier(kebabCase(accessor));

        if (!hasProperty(info, accessor) && (type === TYPE_INVALID || !isReadableObjectProperty(type, property))) {
            throw unknownNotifyError(typeName, info, name);
        }

        return `notify::${property}`;
    }

    const signal = info.signals[name] ?? (type === TYPE_INVALID ? undefined : signalForHandlerName(type, name));

    if (signal === undefined) {
        throw unknownSignalError(typeName, type, name);
    }

    return signal;
};

const isReservedName = (name: string, info: TypeInfo): boolean =>
    REACT_RESERVED_PROPS.has(name) ||
    (isHandlerName(name) && !hasProperty(info, name)) ||
    (isAccessibleProp(name) && !hasProperty(info, name)) ||
    info.createProps.has(name) ||
    info.constructOnly.has(name);

const isSkippedValueName = (name: string, info: TypeInfo, consumed: Set<string>): boolean =>
    isReservedName(name, info) || consumed.has(name);

/**
 * TODO: GTK 4.22 logs criticals when one of these props is set to `null`, so clear it another way. Set the `null` once a
 * GTK release takes it and GTKX requires it.
 */
const writeProperty = (object: GObject.Object, name: string, value: unknown): void => {
    if (value === null && name === "extraMenu" && object instanceof Gtk.Entry) {
        object.setExtraMenu(new Gio.Menu());
    } else if (value === null && name === "tabs" && object instanceof Gtk.Label) {
        object.setTabs(Pango.TabArray.new(0, false));
    } else if (value === null && name === "widget" && object instanceof Gtk.TreeViewColumn) {
        object.setWidget(new Gtk.Label());
        object.setWidget(null);
    } else {
        Reflect.set(object, name, value);
    }
};

/**
 * Gives `widget` the layout manager `manager` and keeps the widget's own one, which a grid and a fixed go on using for
 * their children. A center box only tells its layout manager about a widget when that widget changes.
 */
const setLayoutManager = (widget: Gtk.Widget, manager: Gtk.LayoutManager | null): void => {
    const current = widget.getLayoutManager();
    const own = ownLayouts.get(widget);

    if (own === undefined || own.manager === current) {
        ownLayouts.set(widget, { manager: current, removed: new Set() });
    }

    if (widget instanceof Gtk.CenterBox && manager instanceof Gtk.CenterLayout) {
        manager.setStartWidget(widget.getStartWidget());
        manager.setCenterWidget(widget.getCenterWidget());
        manager.setEndWidget(widget.getEndWidget());
    }

    widget.setLayoutManager(manager);
};

const writeValue = (object: GObject.Object, name: string, value: unknown): void => {
    if (hasSameText(object, name, value) || recordWhileHidden(object, name, value)) {
        return;
    }

    if (name === VISIBLE_PROP && value === false && object instanceof Gtk.Widget) {
        watchHiddenFocus(object);
    }

    applyWrite(name, () => {
        runPropWrite(object, name, value, () => {
            if (name === TEXT_PROP && object instanceof Gtk.Editable && typeof value === "string") {
                writeEditableText(object, value);
            } else if (name === EDITING_PROP && object instanceof Gtk.EditableLabel && value === true) {
                startEditing(object);
            } else if (
                name === LAYOUT_MANAGER_PROP &&
                object instanceof Gtk.Widget &&
                (value === null || value instanceof Gtk.LayoutManager)
            ) {
                setLayoutManager(object, value);
            } else {
                keepingMenuPlace(object, name, () => {
                    writeProperty(object, name, coerceProperty(object, name, value));
                });
            }
        });
    });
};

/**
 * Whether an element routed to `name` fills it on `node`: the host no longer sees the prop, but it is still passed and
 * not to be reset.
 */
const isRoutedSlot = (node: ElementNode, name: string): boolean => (node.placements.get(name)?.length ?? 0) > 0;

/** The default the property behind `name` declares on `object` in its param spec, `undefined` without one. */
const declaredDefault = (object: GObject.Object, name: string): unknown => {
    const property = getPropertyName(object, name);

    return property === undefined ? undefined : getObjectPropertyDefault(object, property);
};

/**
 * Gives a removed prop the default its property declares, `null` included. A property that never holds null keeps its
 * last value instead of a `null` default, and one whose setter refuses its default keeps its last value.
 */
const resetPlain = (object: GObject.Object, info: TypeInfo, name: string): void => {
    if (info.unresettableProps.has(name)) {
        return;
    }

    const value = declaredDefault(object, name);

    if (value !== undefined && (value !== null || !info.neverNull.has(name))) {
        ownLayouts.get(object)?.removed.add(name);
        writeValue(object, name, value);
    }
};

/** Whether `value` removes the prop `name`, as `null` does for one that keeps its value when removed. */
const isRemoved = (info: TypeInfo, name: string, value: unknown): boolean =>
    value === undefined || (value === null && info.unresettableProps.has(name));

/** Whether `object` no longer takes `name`, which its library accepts only until it registers or realizes the object. */
const isPastSetup = (object: GObject.Object, info: TypeInfo, name: string): boolean =>
    info.setupProps.has(name) &&
    (object instanceof Gtk.Widget
        ? object.getRealized()
        : object instanceof Gio.Application && object.getIsRegistered());

/**
 * Whether `object` keeps the value it has for `name` when given `value`, because it no longer takes the prop. Warns in
 * development when `value` is another one.
 */
const keepsSetupValue = (object: GObject.Object, info: TypeInfo, name: string, value: unknown): boolean => {
    if (!isPastSetup(object, info, name)) {
        return false;
    }

    if (
        process.env.NODE_ENV !== "production" &&
        value !== undefined &&
        value !== null &&
        value !== Reflect.get(object, name)
    ) {
        log.warn(
            `The ${name} of <${info.typeName}> changed, but ` +
                (object instanceof Gtk.Widget
                    ? "a realized widget keeps the one it has. Give the element a key that changes with " +
                      `${name} and React will build a new one.`
                    : "a running application keeps the one it has until it is restarted."),
        );
    }

    return true;
};

const setOrReset = (object: GObject.Object, info: TypeInfo, name: string, value: unknown): void => {
    if (keepsSetupValue(object, info, name, value)) {
        return;
    }

    if (isRemoved(info, name, value)) {
        resetPlain(object, info, name);
    } else {
        writeValue(object, name, value);
    }
};

/**
 * Gives the `-set` property that GTK turned on for the removed prop `name`, such as `hexpandSet`, the value `next`
 * passes for it or its default, so the widget again follows what it follows without the prop.
 */
const releaseSetProp = (object: GObject.Object, info: TypeInfo, name: string, next: Props): void => {
    const setProp = info.setProps.get(name);

    if (setProp !== undefined) {
        setOrReset(object, info, setProp, next[setProp]);
    }
};

/** The props that `name` kept from showing and that return once `value` clears it, as a button's `label` does. */
const returningProps = (info: TypeInfo, name: string, value: unknown): readonly string[] =>
    (value === undefined || value === null ? info.exclusiveProps.get(name) : undefined) ?? [];

/** Whether a child of `node` takes the place of what `name` shows, as a button's child does of its `label`. */
const isReplacedByChild = (node: ElementNode, info: TypeInfo, name: string): boolean =>
    info.behaviors.some(
        (behavior) =>
            replacedPropsFor(behavior).includes(name) &&
            node.placements.get(DEFAULT_SLOT)?.some((entry) => entry.behavior === behavior) === true,
    );

const placedChildName = ({ adopted, object }: PlacedChild): unknown => Reflect.get(adopted ?? object, "name");

/**
 * Whether `value`, given to `name`, is the name of a child `node` does not hold, for a prop that takes the name of one of its children,
 * such as a preferences dialog's `visiblePageName`. The widget warns when such a value is written, so GTKX leaves it
 * unwritten and gives its own warning when the commit ends.
 */
const namesMissingChild = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean =>
    info.childNamingProps.has(name) &&
    typeof value === "string" &&
    !(node.placements.get(DEFAULT_SLOT) ?? []).some((entry) => placedChildName(entry) === value);

/**
 * Writes a rendered value, leaving `true` for an anchored prop, such as a menu button's `active`, until the widget is
 * on screen and revealed, the name of a child the element does not hold, such as a preferences dialog's
 * `visiblePageName`, until that child is placed, and a prop whose place a child takes until that child leaves.
 */
const writeRendered = (node: ElementNode, info: TypeInfo, name: string, value: unknown): void => {
    if (
        !namesMissingChild(node, info, name, value) &&
        !isDeferredOpening(node, info, name, value) &&
        !isReplacedByChild(node, info, name)
    ) {
        setOrReset(node.object, info, name, value);
    }
};

/** The list model held by `property` of `node`, whose items are the children a prop holds the position of. */
const childModel = (node: ElementNode, property: string): Gio.ListModel =>
    Reflect.get(node.object, property) as Gio.ListModel;

/**
 * Whether `value`, given to `name`, refers to a child `node` does not hold: a name no child has, or a position past
 * its last child.
 */
const refersToMissingChild = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean => {
    const property = info.childPositionProps.get(name);

    return property === undefined
        ? namesMissingChild(node, info, name, value)
        : typeof value === "number" && value >= childModel(node, property).getNItems();
};

const waitingHandlerKey = (prop: string): string => `waiting:${prop}`;

const isWaitingDefault = (node: ElementNode, name: string): boolean =>
    node.props[name] === undefined && waitingDefaults.get(node)?.has(name) === true;

/**
 * The value `node` asks `name` to hold: the rendered one, or the value of its `default*` prop while that default waits
 * for the child it refers to.
 */
const referencedValue = (node: ElementNode, name: string): unknown =>
    isWaitingDefault(node, name) ? node.props[defaultPropName(name)] : node.props[name];

const stopWaiting = (node: ElementNode, name: string): void => {
    waitingDefaults.get(node)?.delete(name);
    disconnectHandler(node, waitingHandlerKey(name));
};

/**
 * Leaves the `default*` value of `name` waiting for the child it refers to, until that child is placed or the user
 * changes the prop, which the default then no longer starts.
 */
const waitForChild = (node: ElementNode, name: string): void => {
    waitingDefaults.getOrInsertComputed(node, () => new Set()).add(name);
    connectHandler(
        node,
        waitingHandlerKey(name),
        `notify::${kebabCase(name)}`,
        () => {
            if (!isApplyingWrite()) {
                stopWaiting(node, name);
            }
        },
        false,
    );
};

/**
 * Writes the value `node` asks `name` to hold now that the child it refers to is placed, wherever the widget holds
 * another value. A default that waited for that child is written this once.
 */
const writeReferencedChild = (node: ElementNode, name: string): void => {
    const value = referencedValue(node, name);
    stopWaiting(node, name);

    if (value === undefined) {
        return;
    }

    if (Reflect.get(node.object, name) === value) {
        settleQueuedNotifies(node.object, name);
    } else {
        applyMutation(() => {
            writeValue(node.object, name, value);
        });
    }
};

/**
 * Writes the props of `node` that name the child `entry` placed, such as the page a preferences dialog shows, so a
 * child placed after the prop was rendered is still the one it names.
 */
const writeNamedChild = (node: ElementNode, entry: PlacedChild): void => {
    for (const name of typeInfoFor(node.typeName).childNamingProps) {
        const value = referencedValue(node, name);

        if (typeof value === "string" && entry.slot === DEFAULT_SLOT && placedChildName(entry) === value) {
            writeReferencedChild(node, name);
        }
    }
};

const positionHandlerKey = (prop: string): string => `position:${prop}`;

/**
 * Whether the renderer's change to `model`, which added `added` items at `position`, placed the child `name` of `node`
 * refers to: the one at its position, or for a waiting default, any child at that position.
 */
const placesReferencedChild = (
    node: ElementNode,
    name: string,
    model: Gio.ListModel,
    [position, , added]: unknown[],
): boolean => {
    const value = referencedValue(node, name);

    if (typeof value !== "number") {
        return false;
    }

    if (isWaitingDefault(node, name)) {
        return value < model.getNItems();
    }

    return typeof position === "number" && typeof added === "number" && value >= position && value < position + added;
};

/**
 * Watches the models holding the children whose position a prop of `node` holds, such as a notebook's `pages`, while
 * the element passes that prop or its `default*` prop, so the commit whose placement adds the child at that position
 * writes it. Changes the renderer does not make, such as the user reordering tabs, write nothing.
 */
const watchChildPositions = (node: ElementNode, info: TypeInfo, next: Props): void => {
    for (const [name, property] of info.childPositionProps) {
        if (next[name] === undefined && next[defaultPropName(name)] === undefined) {
            disconnectHandler(node, positionHandlerKey(name));

            continue;
        }

        const model = childModel(node, property);
        connectHandler(
            { object: model, handlers: node.handlers, typeName: node.typeName, dispatch: node.dispatch },
            positionHandlerKey(name),
            "items-changed",
            (...args: unknown[]) => {
                if (!isUncommitted(node) && isApplyingWrite() && placesReferencedChild(node, name, model, args)) {
                    placedPositions.getOrInsertComputed(node, () => new Set()).add(name);
                }
            },
            false,
        );
    }
};

/**
 * Writes the props whose child the commit placed at the position they hold, such as a notebook's `page`, wherever the
 * widget holds another value.
 */
const flushPlacedPositions = (): void => {
    for (const [node, names] of placedPositions) {
        runCommitWork(node, () => {
            for (const name of names) {
                writeReferencedChild(node, name);
            }
        });
    }

    placedPositions.clear();
};

const applyBufferText = (buffer: Gtk.TextBuffer, text: string): void => {
    if (heldText(buffer, text) === text) {
        return;
    }

    applyWrite(TEXT_PROP, () => {
        keepingBufferSelection(buffer, () => replaceBufferText(buffer, text));
    });
};

const isBufferText = (node: ElementNode, name: string): node is ElementNode & { object: Gtk.TextBuffer } =>
    name === TEXT_PROP && node.contentKind === "buffer" && node.object instanceof Gtk.TextBuffer;

/** Writes `text` to `buffer`, keeping the cursor and selection of `editable`, which shows it, within the new text. */
const applyEntryBufferText = (buffer: Gtk.EntryBuffer, editable: Gtk.Editable, text: string): void => {
    if (hasSameText(buffer, TEXT_PROP, text)) {
        return;
    }

    applyWrite(TEXT_PROP, () => {
        keepingEditableSelection(editable, () => {
            buffer.setText(text, -1);
        });
    });
};

const isEntryBufferText = (
    node: ElementNode,
    name: string,
): node is ElementNode & { object: Gtk.EntryBuffer; bufferEditable: Gtk.Editable } =>
    name === TEXT_PROP && node.object instanceof Gtk.EntryBuffer && node.bufferEditable !== null;

/**
 * Whether `value`, given to `name`, would show the window of `node` before {@link flushWindows} does, while the commit
 * that mounts it still has to give it its titlebar, which GTK gives a realized window only with a warning, or to write
 * what it shows.
 */
const showsMountingWindow = (node: ElementNode, name: string, value: unknown): boolean =>
    name === VISIBLE_PROP &&
    value === true &&
    (mountingWindows.has(node) || (isUncommitted(node) && node.object instanceof Gtk.Window));

const applyEntry = (node: ElementNode, info: TypeInfo, delta: PropDelta, consumed: Set<string>): void => {
    const { name, value, prevValue } = delta;

    if (value !== undefined && isBufferText(node, name)) {
        applyBufferText(node.object, value as string);

        return;
    }

    if (typeof value === "string" && isEntryBufferText(node, name)) {
        applyEntryBufferText(node.object, node.bufferEditable, value);

        return;
    }

    if (isContentPaintableProp(node, name)) {
        markTextDirty(node);

        return;
    }

    if (info.siblingNameProps.has(name) && !isUncommitted(node)) {
        yieldName(node, name);

        return;
    }

    if (
        !isWritableProp(node, info, delta, consumed) ||
        (value === null && prevValue === undefined) ||
        (value === undefined && isRoutedSlot(node, name))
    ) {
        return;
    }

    if (showsMountingWindow(node, name, value)) {
        return;
    }

    if (value instanceof GObject.Object || prevValue instanceof GObject.Object) {
        placeObjectProp(node, info, delta);

        return;
    }

    if (name === ACTIVE_PROP && isGroupedButton(node.object)) {
        if (!isUncommitted(node)) {
            changedActives.add(node);
        }

        return;
    }

    const returning = returningProps(info, name, value);
    const write = (): void => {
        writeRendered(node, info, name, value);
    };

    if (returning.length === 0) {
        write();
    } else {
        placeDependingProps(node, write, returning);
    }
};

const isGroupedButton = (object: GObject.Object): boolean =>
    object instanceof Gtk.CheckButton || object instanceof Gtk.ToggleButton;

const writeGroup = (node: ElementNode, group: unknown): void => {
    runCommitWork(node, () => {
        placeDependingProps(node, () => {
            applyPlacement(node, () => setOrReset(node.object, typeInfoFor(node.typeName), GROUP_PROP, group));
        });
    });
};

const joinGroup = (button: unknown): void => {
    const node = changedGroups.get(button);

    if (node === undefined) {
        return;
    }

    changedGroups.delete(button);
    joinGroup(node.props[GROUP_PROP]);
    writeGroup(node, node.props[GROUP_PROP]);
};

const writeActive = (node: ElementNode, value: unknown): void => {
    runCommitWork(node, () => {
        writeRendered(node, typeInfoFor(node.typeName), ACTIVE_PROP, value);
    });
};

/**
 * Whether the button of `node` is active and nothing else in the commit writes its `active`: the prop has not changed,
 * and {@link flushControlledProps} does not write it as a controlled one.
 */
const keepsActive = (node: ElementNode): boolean =>
    Reflect.get(node.object, ACTIVE_PROP) === true &&
    !changedActives.has(node) &&
    (node.props[ACTIVE_PROP] === undefined || !Object.hasOwn(typeInfoFor(node.typeName).controlledProps, ACTIVE_PROP));

/**
 * Regroups the check and toggle buttons whose `group` prop the commit changed, and those that name one of them. Every
 * one of them leaves its group first, and the button that another one names joins before it, so the groups depend only
 * on the props and not on the order React updates the buttons in. GTK deselects the others of a group when a button
 * becomes active, not when an active one joins, so they join inactive. Those that were active then become so again, and
 * the `active` props that the commit changed are written last.
 */
const flushGroups = (): void => {
    for (const button of changedGroups.keys()) {
        for (const node of groupedButtons) {
            if (node.props[GROUP_PROP] === button) {
                changedGroups.set(node.object, node);
            }
        }
    }

    const kept = [...changedGroups.values()].filter(keepsActive);

    for (const node of changedGroups.values()) {
        writeActive(node, false);
        writeGroup(node, null);
    }

    for (const button of changedGroups.keys()) {
        joinGroup(button);
    }

    for (const node of kept) {
        writeActive(node, true);
    }

    drain(changedActives, (node) => {
        writeActive(node, node.props[ACTIVE_PROP]);
    });
};

/** Whether `value` is a widget or a layout manager in a place of its own, of which it has one at a time. */
const isHeld = (value: unknown): value is Gtk.Widget | Gtk.LayoutManager =>
    (value instanceof Gtk.Widget && value.getParent() !== null) ||
    (value instanceof Gtk.LayoutManager && value.getWidget() !== null);

const queueHandover = (node: ElementNode, name: string, handover: Handover): void => {
    pendingHandovers.getOrInsertComputed(node, () => new Map()).set(name, handover);
};

/**
 * Takes the widgets and layout managers that the commit replaces on the elements in place out of them, once React has
 * updated and removed every element, so {@link flushObjectProps} and {@link flushHandovers} can place them elsewhere.
 * A prop that refers to a widget placed elsewhere, such as `mnemonicWidget`, leaves it there.
 */
const releaseHandovers = (): void => {
    for (const [node, handovers] of pendingHandovers) {
        for (const [name, { replaced }] of handovers) {
            if (isHeld(replaced) && heldProps.get(node)?.delete(name)) {
                runCommitWork(node, () => {
                    placeDependingProps(node, () => {
                        applyPlacement(node, () => {
                            writeValue(node.object, name, null);
                        });
                    });
                });
            }
        }
    }
};

/**
 * Gives the elements in place the widgets, layout managers and names that others had when React updated them, and
 * returns the elements among them it gave a layout manager.
 */
const flushHandovers = (): ElementNode[] => {
    const managed: ElementNode[] = [];

    for (const [node, handovers] of pendingHandovers) {
        pendingHandovers.delete(node);

        for (const { take } of handovers.values()) {
            runCommitWork(node, take);
        }

        if (handovers.has(LAYOUT_MANAGER_PROP)) {
            managed.push(node);
        }
    }

    return managed;
};

/**
 * Clears `name`, which names `node` among its siblings, and leaves the rendered name to {@link flushHandovers}: a
 * sibling that React updates or removes later in the commit may still have it.
 */
const yieldName = (node: ElementNode, name: string): void => {
    const { object } = node;

    applyPlacement(node, () => {
        writeValue(object, name, null);
    });
    queueHandover(node, name, {
        take: () => {
            const value = node.props[name];

            applyPlacement(node, () => {
                if (object instanceof Adw.NavigationPage && typeof value === "string") {
                    replaceRemovedPage(object, value);
                }

                setOrReset(object, typeInfoFor(node.typeName), name, value);
            });
        },
    });
};

/** Clears the names of `node`, which React inserts in a parent that stays, as {@link yieldName} does. */
const yieldNames = (node: ElementNode): void => {
    for (const name of typeInfoFor(node.typeName).siblingNameProps) {
        if (typeof node.props[name] === "string") {
            yieldName(node, name);
        }
    }
};

/**
 * Records the widgets and layout managers that the props of `node`, which React removes, hold. They stay there, since
 * a removed element such as a visible navigation page can remain on screen, until another element takes them.
 */
const leaveHeldValues = (node: ElementNode): void => {
    for (const name of heldProps.get(node) ?? []) {
        const value = node.props[name];

        if (isHeld(value)) {
            leftHolders.getOrInsertComputed(value, () => []).push({ holder: new WeakRef(node.object), name });
        }
    }
};

/**
 * Takes the functions that props such as `drawFunc` gave the object of `node`, which React removes, out of it: GTK
 * holds them until it finalizes the object, which never happens to one that its function refers to. It waits for the
 * end of the commit, so a model that takes another filter or sorter does not first list its items without one.
 */
const releaseFunctions = (node: ElementNode): void => {
    for (const behavior of typeInfoFor(node.typeName).behaviors) {
        const prop = valuePropFor(behavior);

        if (prop !== undefined && typeof node.props[prop] === "function") {
            queueMicrotask(() => {
                behavior.update?.(node.object, node.props, {});
            });
        }
    }
};

/**
 * Takes `value` out of the removed elements that {@link leaveHeldValues} recorded for it. A window is unrealized first
 * when `value` is its titlebar, which GTK takes off a realized window only with a warning.
 */
const takeLeftValue = (value: Gtk.Widget | Gtk.LayoutManager): void => {
    for (const { holder, name } of leftHolders.get(value) ?? []) {
        const object = holder.deref();

        if (object !== undefined) {
            applyMutation(() => {
                if (name === TITLEBAR_PROP && object instanceof Gtk.Window) {
                    object.unrealize();
                }

                writeValue(object, name, null);
            });
        }
    }

    leftHolders.delete(value);
};

/**
 * Places the native object that `node` passes as a prop. On an element React has not committed yet, the write waits
 * for the end of the commit that inserts it, so a render React abandons leaves the object free for the render React
 * tries next. So does the write of a widget or a layout manager that another element may still have, as
 * {@link releaseHandovers} says. The end of the commit also regroups a button whose `group` changed, as
 * {@link flushGroups} says.
 */
const placeObjectProp = (node: ElementNode, info: TypeInfo, { name, value, prevValue }: PropDelta): void => {
    const isGroup = name === GROUP_PROP && isGroupedButton(node.object);

    const place = (): void => {
        if (isHeld(value)) {
            takeLeftValue(value);
        }

        if ((value instanceof Gtk.Widget || value instanceof Gtk.LayoutManager) && !isHeld(value)) {
            heldProps.getOrInsertComputed(node, () => new Set()).add(name);
        }

        applyPlacement(node, () => {
            writeRendered(node, info, name, value);
        });
    };

    if (isUncommitted(node)) {
        uncommittedPlacements.getOrInsertComputed(node, () => new Map()).set(name, place);
    } else if (!isGroup && isHeld(value)) {
        queueHandover(node, name, {
            replaced: prevValue,
            take: () => {
                placeDependingProps(node, place);
            },
        });
    } else {
        placeDependingProps(node, place, returningProps(info, name, value));

        if (isGroup && value !== node.object) {
            changedGroups.set(node.object, node);
        }
    }
};

/**
 * Visits the names given a value in `prev` or `next`, those that `next` leaves out first: resetting a prop can clear
 * another one, as resetting a button's `label` clears its `iconName`, which `next` may write.
 */
const eachChangedName = (prev: Props, next: Props, visit: (name: string) => void): void => {
    for (const name in prev) {
        if (next[name] === undefined) {
            visit(name);
        }
    }

    for (const name in next) {
        if (next[name] !== undefined) {
            visit(name);
        }
    }
};

const propChangeError = (typeName: string, name: string): Error =>
    Object.assign(
        new Error(
            `Cannot change the construct-only prop '${name}' of <${typeName}> after it is created. ` +
                "It is only accepted while the element is being built, so give the element a key that " +
                `changes with '${name}' and React will build a new one.`,
        ),
        { code: CONSTRUCT_ONLY_PROP_CHANGE },
    );

const hasAppliedValue = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value !== undefined);

type EquatableValue = { equal: (other: EquatableValue) => boolean };

const isEquatableValue = (value: unknown): value is EquatableValue =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "equal") === "function";

const isSameArray = (prev: unknown[], next: unknown[]): boolean =>
    prev.length === next.length && prev.every((item, index) => isSameNativeValue(item, next[index]));

/** Whether two date-times, which `equal` compares as instants, also have the same local time. */
const isSameLocalTime = (prev: unknown, next: unknown): boolean =>
    !(prev instanceof GLib.DateTime && next instanceof GLib.DateTime) || prev.getUtcOffset() === next.getUtcOffset();

const isSameBytes = (prev: Uint8Array, next: Uint8Array): boolean =>
    prev.length === next.length && prev.every((byte, index) => byte === next[index]);

/**
 * Whether two values are the same native object, or two of one class whose `equal` method finds them equal, as for
 * `Gdk.RGBA`. Arrays and byte arrays are the same when their items are.
 */
const isSameNativeValue = (prev: unknown, next: unknown): boolean =>
    Object.is(prev, next) ||
    (Array.isArray(prev) && Array.isArray(next) && isSameArray(prev, next)) ||
    (prev instanceof Uint8Array && next instanceof Uint8Array && isSameBytes(prev, next)) ||
    (isEquatableValue(prev) &&
        isEquatableValue(next) &&
        Object.getPrototypeOf(prev) === Object.getPrototypeOf(next) &&
        prev.equal(next) &&
        isSameLocalTime(prev, next));

const isConstructOnlyChange = (info: TypeInfo, name: string, change: PropChange): boolean =>
    info.constructOnly.has(name) && !isSlotName(info, name) && !isSameNativeValue(change.prev[name], change.next[name]);

const isDeclaredConstructOnlyChange = (info: TypeInfo, name: string, change: PropChange): boolean =>
    info.declaredConstructOnly.has(name) &&
    hasAppliedValue(change.prev[name]) &&
    !isDeepEqual(change.prev[name], change.next[name]) &&
    !isSameNativeValue(change.prev[name], change.next[name]);

/** Finds a prop that differs between `prev` and `next` and that only a newly built element of the type accepts. */
const findConstructOnlyChange = (typeName: string, prev: Props, next: Props): string | undefined => {
    const info = typeInfoFor(typeName);
    const change: PropChange = { prev, next };
    let changed: string | undefined;

    eachChangedName(prev, next, (name) => {
        if (isConstructOnlyChange(info, name, change) || isDeclaredConstructOnlyChange(info, name, change)) {
            changed ??= name;
        }
    });

    return changed;
};

const assertPropsCanChange = (typeName: string, prev: Props, next: Props): void => {
    const changed = findConstructOnlyChange(typeName, prev, next);

    if (changed !== undefined) {
        throw propChangeError(typeName, changed);
    }
};

const collectConsumed = (ctx: BehaviorUpdateContext, behavior: ElementBehavior): void => {
    if (behavior.update === undefined) {
        return;
    }

    const result = behavior.update(ctx.target.object, ctx.prev, ctx.next);

    if (result === undefined) {
        return;
    }

    for (const name of result) {
        ctx.consumed.add(name);
    }
};

const runBehaviorUpdates = (target: SignalTarget, info: TypeInfo, prev: Props, next: Props): Set<string> => {
    const consumed: Set<string> = new Set();
    const ctx: BehaviorUpdateContext = { target, prev, next, consumed };

    for (const behavior of info.behaviors) {
        collectConsumed(ctx, behavior);
    }

    return consumed;
};

/**
 * Queues `node`, which the commit changed, for {@link flushCommittedHooks} when a behavior of its type has `committed`
 * or a prop of its type takes the name of a child.
 */
const queueCommittedHooks = (node: ElementNode, info: TypeInfo): void => {
    if ((info.hasCommittedHook || info.childNamingProps.size > 0) && !isUncommitted(node)) {
        changedElements.add(node);
    }
};

const warnMissingChildren = (node: ElementNode, info: TypeInfo): void => {
    for (const name of info.childNamingProps) {
        const value = referencedValue(node, name);

        if (namesMissingChild(node, info, name, value)) {
            const given = isWaitingDefault(node, name) ? defaultPropName(name) : name;
            warnMissingChild(node.object, node.props, given, value, "child");
        }
    }
};

const runCommittedHooks = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);

    for (const behavior of info.behaviors) {
        behavior.committed?.(node.object, node.props);
    }

    if (process.env.NODE_ENV !== "production") {
        warnMissingChildren(node, info);
    }
};

/**
 * Runs the `committed` hooks of the elements the commit changed, once each, after the rest of the commit's work. In
 * development, it then warns about the props of each that name a child the element does not hold.
 */
const flushCommittedHooks = (): void => {
    drain(changedElements, (node) => {
        runCommitWork(node, runCommittedHooks);
    });
};

/**
 * Writes a prop that sets others, such as a text tag's `font`, and then the ones the element also passes, such as
 * `weight`, once the first changed or one of the others was removed.
 */
const rewriteShorthands = (node: ElementNode, info: TypeInfo, { prev, next }: PropChange): void => {
    for (const [name, parts] of info.shorthandProps) {
        const isPartRemoved = parts.some((part) => prev[part] !== undefined && next[part] === undefined);

        if (isPartRemoved || !isSameNativeValue(prev[name], next[name])) {
            for (const given of [name, ...parts].filter((entry) => next[entry] !== undefined)) {
                setOrReset(node.object, info, given, next[given]);
            }
        }
    }
};

const applyValueEntries = (node: ElementNode, info: TypeInfo, change: PropChange, consumed: Set<string>): void => {
    eachChangedName(change.prev, change.next, (name) => {
        if (
            isSkippedValueName(name, info, consumed) ||
            Object.hasOwn(info.defaultProps, name) ||
            isSameNativeValue(change.prev[name], change.next[name])
        ) {
            return;
        }

        applyEntry(node, info, { name, value: change.next[name], prevValue: change.prev[name] }, consumed);

        if (isRemoved(info, name, change.next[name])) {
            releaseSetProp(node.object, info, name, change.next);
        }
    });

    rewriteShorthands(node, info, change);
};

/** Writes the props of `node` to its object, which has those in `prev`. */
const rewriteProps = (node: ElementNode, prev: Props): void => {
    applyValueEntries(node, typeInfoFor(node.typeName), { prev, next: node.props }, node.behaviorProps);
};

const restoreActionableSensitivity = (node: ElementNode, prev: Props, next: Props): void => {
    if (prev.actionName === undefined || next.actionName !== undefined) {
        return;
    }

    const desired = "sensitive" in next ? next.sensitive : declaredDefault(node.object, "sensitive");

    if (typeof desired === "boolean") {
        applyWrite("sensitive", () => {
            Reflect.set(node.object, "sensitive", desired);
        });
    }
};

const applyHandler = (target: SignalTarget, info: TypeInfo, name: string, next: Props): void => {
    const value = next[name];

    if (typeof value === "function") {
        const signal = signalForHandler(target.typeName, info, name, target.object);
        connectHandler(target, name, signal, value as SignalHandler);
    } else {
        disconnectHandler(target, name);
    }
};

const applyHandlers = (target: SignalTarget, info: TypeInfo, prev: Props, next: Props): void => {
    eachChangedName(prev, next, (name) => {
        if (isHandlerName(name) && !hasProperty(info, name)) {
            applyHandler(target, info, name, next);
        }
    });
};

/** Whether GTK may rewrite accessible attributes itself when the prop `name` of an element of the type changes. */
const mayRewriteAccessible = (info: TypeInfo, name: string): boolean =>
    !UNWRITTEN_PROPS.has(name) &&
    !isNeutralWidgetProp(info, name) &&
    !((isHandlerName(name) || isAccessibleProp(name)) && !hasProperty(info, name));

const isFragment = (value: unknown): value is ReactElement<Props> =>
    isValidElement<Props>(value) && value.type === Fragment;

const isSameChildren = (prev: unknown, next: unknown): boolean =>
    Object.is(prev, next) ||
    (isFragment(prev) && isFragment(next) && isSameChildren(prev.props.children, next.props.children)) ||
    (Array.isArray(prev) &&
        Array.isArray(next) &&
        prev.length === next.length &&
        prev.every((child: unknown, index) => isSameChildren(child, next[index])));

const isChangedProp = (name: string, prev: Props, next: Props): boolean =>
    name === CHILDREN_PROP ? !isSameChildren(prev[name], next[name]) : !Object.is(prev[name], next[name]);

const changesRewritingProp = (info: TypeInfo, prev: Props, next: Props): boolean =>
    [...Object.keys(prev), ...Object.keys(next)].some(
        (name) => isChangedProp(name, prev, next) && mayRewriteAccessible(info, name),
    );

/**
 * Writes the accessible props of `object`, all of them for a new element or when the update changes a prop through
 * which GTK may rewrite accessible attributes itself, as a label does its accessible label when its text changes. Any
 * other update writes only the accessible props that changed.
 */
const applyAccessible = (object: GObject.Object, info: TypeInfo, prev: Props | null, next: Props): void => {
    if (!info.isAccessible) {
        return;
    }

    if (prev === null || changesRewritingProp(info, prev, next)) {
        applyAccessibleProps(object as Gtk.Accessible, prev, next);
    } else {
        updateAccessibleProps(object as Gtk.Accessible, prev, next);
    }
};

const markAccessible = (node: ElementNode, prev: Props | null): void => {
    if (!isUncommitted(node) && !accessibleDirty.has(node)) {
        accessibleDirty.set(node, prev);
    }
};

const flushAccessible = (): void => {
    for (const [node, prev] of accessibleDirty) {
        runCommitWork(node, () => {
            applyAccessible(node.object, typeInfoFor(node.typeName), prev, node.props);
        });
    }

    accessibleDirty.clear();
};

const discardAccessible = (node: ElementNode): void => {
    accessibleDirty.delete(node);
    insertedElements.delete(node);
    mountingWindows.delete(node);
    placedPositions.delete(node);
    dependentPropsDirty.delete(node);
    dependentValuesBefore.delete(node);
    committedControlled.delete(node);
    changedControlled.delete(node);
    changedElements.delete(node);
    groupedButtons.delete(node);
    changedGroups.delete(node.object);
    changedActives.delete(node);
};

const controlledHandlerKey = (prop: string): string => `controlled:${prop}`;
const refusedHandlerKey = (prop: string): string => `refused:${prop}`;
const refuse = (): boolean => true;

const watchedSignals = (prop: string, { signal, range }: ControlledProp): [string, string][] => [
    [prop, signal],
    ...(range ?? []).map((bound): [string, string] => [`${prop}:${bound}`, `notify::${kebabCase(bound)}`]),
];

const queueSettle = (node: ElementNode, queue: Set<ElementNode>): void => {
    if (!isUncommitted(node)) {
        queue.add(node);
    }
};

/** The props of `node` that open a popover: `visible` on the popover itself, or anchored props such as `active`. */
const popoverProps = (node: ElementNode, info: TypeInfo): string[] =>
    node.object instanceof Gtk.Popover ? [VISIBLE_PROP] : [...info.anchoredProps];

/** Follows the popover that `name`, one of the {@link popoverProps} of `node`, just opened until GTK has placed it. */
const watchPlacement = (node: ElementNode, info: TypeInfo, name: string): void => {
    const { object } = node;
    const isOpen = (): boolean => Reflect.get(object, name) === true;

    if (!popoverProps(node, info).includes(name) || !isOpen()) {
        return;
    }

    const clock = object instanceof Gtk.Widget ? object.getFrameClock() : null;

    if (clock !== null) {
        const shown: ShownPopover = { isPlaced: false };
        shownPopovers.set(node, shown);
        onceSignal(clock, "layout", () => {
            shown.isPlaced = isOpen();
        });
    }
};

/**
 * Whether GTK closed the popover of `node` for lack of room since React last rendered the element. Opening it again
 * would only make GTK close it again.
 */
const isRefusedOpening = (node: ElementNode, value: unknown): boolean =>
    value === true && shownPopovers.get(node)?.isPlaced === false;

const watchControlledProps = (node: ElementNode, info: TypeInfo, next: Props, consumed: Set<string>): void => {
    shownPopovers.delete(node);

    for (const [prop, controlled] of Object.entries(info.controlledProps)) {
        consumed.add(prop);

        if (next[prop] === undefined) {
            disconnectHandler(node, refusedHandlerKey(prop));
        } else if (controlled.refusedSignal !== undefined) {
            connectHandler(node, refusedHandlerKey(prop), controlled.refusedSignal, refuse, false, true);
        }

        for (const [name, signal] of watchedSignals(prop, controlled)) {
            if (next[prop] === undefined) {
                disconnectHandler(node, controlledHandlerKey(name));
            } else {
                connectHandler(
                    node,
                    controlledHandlerKey(name),
                    signal,
                    () => {
                        queueSettle(node, isApplyingWrite() ? committedControlled : changedControlled);
                        watchPlacement(node, info, prop);
                    },
                    false,
                );
                queueSettle(node, committedControlled);
            }
        }
    }
};

const warnDefaultConflicts = (node: ElementNode, info: TypeInfo, props: Props): void => {
    for (const [name, prop] of Object.entries(info.defaultProps)) {
        if (props[name] !== undefined && props[prop] !== undefined) {
            warnDismissal(
                `${node.typeName}:${name}:conflict`,
                `${describeElement(node.object, props)} was given both ${prop} and ${name}, so it ignores ${name}. ` +
                    `Pass ${prop} to control the value, or ${name} to give it a starting value the user can change.`,
            );
        }
    }
};

const warnControlledSwitches = (node: ElementNode, info: TypeInfo, prev: Props, next: Props): void => {
    for (const prop of Object.keys(info.controlledProps)) {
        const isControlled = next[prop] !== undefined;

        if (isControlled !== (prev[prop] !== undefined)) {
            const [from, to] = isControlled ? ["uncontrolled", "controlled"] : ["controlled", "uncontrolled"];
            warnDismissal(
                `${node.typeName}:controlled-switch`,
                `${describeElement(node.object, next)} switched ${prop} from ${from} to ${to} while mounted. Keep ` +
                    `${prop} controlled by always passing it, or uncontrolled by leaving it out and passing a starting ` +
                    `value through ${defaultPropName(prop)}. Give the element a new key to start over.`,
            );
        }
    }
};

/**
 * Rejects a `default*` value that is a number but not a finite one, which no property takes, while React renders the
 * element, where an error boundary catches it, instead of when the commit writes it.
 */
const checkDefaultValues = (typeName: string, info: TypeInfo, props: Props): void => {
    for (const name of Object.keys(info.defaultProps)) {
        const value = props[name];

        if (typeof value === "number" && !Number.isFinite(value)) {
            throw new RangeError(`<${typeName}> cannot take ${String(value)} for ${name}. Pass a finite number.`);
        }
    }
};

/**
 * Runs the behaviors of the element and writes its `style` and `cssClasses`, and returns the names of the props that
 * this leaves nothing to write for.
 */
const applyConsumedProps = (node: ElementNode, info: TypeInfo, prev: Props, next: Props): Set<string> => {
    const consumed = runBehaviorUpdates(node, info, prev, next);

    if (node.object instanceof Gtk.Widget) {
        updateStyle(node.object, prev, next, node);
        consumed.add("style");
        consumed.add("cssClasses");
    }

    return consumed;
};

/**
 * Applies `next` to the element. On an update the render's handlers are connected before any prop is written, so they
 * hear the signals the writes emit; when the element is created, they are connected after its initial props.
 */
const applyElementProps = (node: ElementNode, prev: Props, next: Props, initialized?: Props): void => {
    const info = typeInfoFor(node.typeName);

    if (initialized === undefined) {
        applyHandlers(node, info, prev, next);
    } else {
        markUncommitted(node);
        checkDefaultValues(node.typeName, info, next);
    }

    const consumed = applyConsumedProps(node, info, prev, next);
    watchControlledProps(node, info, next, consumed);
    watchChildPositions(node, info, next);
    node.behaviorProps = new Set(consumed);
    if (initialized !== undefined) {
        const selfFilled = [...info.selfFilledProps].filter((name) => next[name] === null);

        for (const name of [
            ...Object.keys(initialized),
            ...info.childNamingProps,
            ...info.committedProps,
            ...selfFilled,
        ]) {
            consumed.add(name);
        }
    }

    if (!deferTagProps(node)) {
        applyValueEntries(node, info, { prev, next }, consumed);
    }

    restoreActionableSensitivity(node, prev, next);

    if (initialized !== undefined) {
        applyHandlers(node, info, prev, next);
    }

    markAccessible(node, prev);
    queueCommittedHooks(node, info);
    node.props = next;

    if (process.env.NODE_ENV !== "production" && initialized === undefined) {
        warnControlledSwitches(node, info, prev, next);
    }
};

/**
 * Applies `next` to the object a lazy node adopted, connecting the handlers before the writes on an update and after
 * them when `isAdopting`, as {@link applyElementProps} does for an element.
 */
const isStackPage = (object: GObject.Object): object is StackPage =>
    object instanceof Gtk.StackPage || object instanceof Adw.ViewStackPage;

/**
 * Renames the other page of the stack of `page` that has `name`, which React may rename later in the commit. The name in
 * between is unique because `GtkStack` also warns about two pages without one.
 */
const takePageName = (page: StackPage, name: unknown): void => {
    const child = page.getChild();
    const stack = child.getParent();

    if (typeof name !== "string" || !(stack instanceof Gtk.Stack || stack instanceof Adw.ViewStack)) {
        return;
    }

    const named = stack.getChildByName(name);

    if (named !== null && named !== child) {
        const interim = crypto.randomUUID();
        const other = stack.getPage(named);
        takenPageNames.set(other, { name, interim });
        writeValue(other, PAGE_NAME_PROP, interim);
    }
};

/** Gives the pages that {@link takePageName} renamed and React did not their names again. */
const restorePageNames = (): void => {
    for (const [page, { name, interim }] of takenPageNames) {
        takenPageNames.delete(page);

        if (page.name === interim) {
            applyMutation(() => {
                writeValue(page, PAGE_NAME_PROP, name);
            });
        }
    }
};

const applyAdoptedProps = (
    node: LazyNode,
    object: GObject.Object,
    prev: Props,
    next: Props,
    isAdopting = false,
): void => {
    const target = lazyTarget(node, object);
    const info = typeInfoFor(node.typeName);

    if (!isAdopting) {
        applyHandlers(target, info, prev, next);
    }

    const consumed = runBehaviorUpdates(target, info, prev, next);

    eachChangedName(prev, next, (name) => {
        if (
            isSkippedValueName(name, info, consumed) ||
            isSameNativeValue(prev[name], next[name]) ||
            !isWritableProp(target, info, { name, value: next[name] }, consumed)
        ) {
            return;
        }

        if (name === PAGE_NAME_PROP && isStackPage(object)) {
            applyPlacement(target, () => {
                takePageName(object, next[name]);
                setOrReset(object, info, name, next[name]);
            });
        } else if (next[name] !== undefined || node.propertyHost === null || !isRoutedSlot(node.propertyHost, name)) {
            setOrReset(object, info, name, next[name]);
        }

        if (isRemoved(info, name, next[name])) {
            releaseSetProp(object, info, name, next);
        }
    });

    applyAccessible(object, info, isAdopting ? null : prev, next);

    if (isAdopting) {
        applyHandlers(target, info, prev, next);
    }
};

/**
 * Whether the construct prop `name` of `node` returns to `value` when something else changes it, which `null` does not
 * do for a prop that the object fills itself, nor any value for one that the object no longer takes.
 */
const isRestorableProp = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean =>
    value !== undefined &&
    !(value === null && info.selfFilledProps.has(name)) &&
    !isPastSetup(node.object, info, name) &&
    isReadableProperty(info, name) &&
    info.construct.has(name) &&
    !info.shorthandProps.has(name) &&
    !isSkippedValueName(name, info, node.behaviorProps) &&
    !Array.isArray(value);

/** The objects of the elements passed as props of `node` that another prop or a child can keep from showing. */
const routedExclusiveProps = (node: ElementNode, info: TypeInfo): [string, unknown][] =>
    [...node.placements]
        .filter(([slot, entries]) => info.exclusiveProps.has(slot) && entries.length > 0)
        .map(([slot, entries]) => [slot, entries.at(-1)?.object]);

const restorableProps = (node: ElementNode): [string, unknown][] => {
    const info = typeInfoFor(node.typeName);

    return [...routedExclusiveProps(node, info), ...Object.entries(node.props)].filter(([name, value]) =>
        isRestorableProp(node, info, name, value),
    );
};

/**
 * Runs a write that places a native object on `node`, or takes one off it, then restores the construct props that the
 * write changed, and those named in `returning`, which another prop or a child kept from showing until this write.
 * Props that kept their value through the placement are left alone, so a value the user changed survives, while
 * controlled props return to their rendered value either way. An element React has not committed yet has all its
 * construct props restored once React commits it.
 */
const placeDependingProps = (node: ElementNode, write: () => void, returning: readonly string[] = []): void => {
    if (isUncommitted(node)) {
        write();

        return;
    }

    const before = dependentValuesBefore.getOrInsertComputed(node, () =>
        Object.fromEntries(restorableProps(node).map(([name]) => [name, Reflect.get(node.object, name)])),
    );

    for (const name of returning) {
        delete before[name];
    }

    write();
    dependentPropsDirty.add(node);
    committedControlled.add(node);
};

/**
 * Gives `widget` the layout manager of its `layoutManager` element, or its own one again without an element. The props
 * that the widget keeps in its layout manager, such as `spacing`, keep their rendered values, and those that React
 * removed while another layout manager was in use get their defaults.
 */
const placeLayoutManager = (widget: Gtk.Widget, placed: Gtk.LayoutManager | undefined): void => {
    const node = elementNodes.get(widget);
    const own = ownLayouts.get(widget);

    if (node === undefined) {
        setLayoutManager(widget, placed ?? own?.manager ?? null);

        return;
    }

    placeDependingProps(node, () => {
        const removed = [...(own?.removed ?? [])].filter((name) => node.props[name] === undefined);
        const before = Object.fromEntries(removed.map((name) => [name, Reflect.get(widget, name)]));
        setLayoutManager(widget, placed ?? own?.manager ?? null);

        for (const name of removed) {
            if (isChangedByPlacement(before, name, Reflect.get(widget, name))) {
                resetPlain(widget, typeInfoFor(node.typeName), name);
            }
        }
    });
};

const isChangedByPlacement = (before: Props, name: string, current: unknown): boolean =>
    !Object.hasOwn(before, name) || !isSameNativeValue(before[name], current);

const restoreDependentProps = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);
    const before = dependentValuesBefore.get(node) ?? {};
    dependentValuesBefore.delete(node);

    applyMutation(() => {
        for (const [name, value] of restorableProps(node)) {
            const current: unknown = Reflect.get(node.object, name);

            if (isSameNativeValue(current, value)) {
                settleQueuedNotifies(node.object, name);
            } else if (isChangedByPlacement(before, name, current) && !showsMountingWindow(node, name, value)) {
                writeRendered(node, info, name, value);
            }
        }
    });
};

/**
 * Queues for the end of the commit the work for `node`, which React commits for the first time by inserting it or an
 * element above it: placing the native objects its props pass, restoring every construct prop that construction or
 * its children left at another value, writing its `default*` props, checking its controlled props, applying its
 * accessibility props, loading the rule of its `style`, setting the text its text children give and running the
 * `committed` hooks of its behaviors. The property notifications held for it until then are delivered after the commit.
 */
const commitElement = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);
    markCommitted(node);
    releaseNotifies(node);
    insertedElements.add(node);
    markAccessible(node, null);
    queueCommittedHooks(node, info);

    if (isGroupedButton(node.object)) {
        groupedButtons.add(node);
    }

    if (node.object instanceof Gtk.Widget) {
        commitStyle(node.object);
    }

    if (node.object instanceof Gtk.Window && (node.props[VISIBLE_PROP] ?? node.props.defaultVisible) === true) {
        mountingWindows.add(node);
    }

    watchHistory(node);

    if (node.content.length > 0) {
        markTextDirty(node);
    }

    if (hasGivenProp(info.controlledProps, node.props)) {
        committedControlled.add(node);
    }
};

/**
 * Places the native objects that the props of the elements the commit inserted pass, and returns the elements among
 * them it gave a layout manager.
 */
const flushObjectProps = (): ElementNode[] => {
    const managed: ElementNode[] = [];

    for (const node of insertedElements) {
        const placements = uncommittedPlacements.get(node) ?? new Map<string, () => void>();
        uncommittedPlacements.delete(node);

        for (const place of placements.values()) {
            runCommitWork(node, place);
        }

        if (placements.has(LAYOUT_MANAGER_PROP)) {
            managed.push(node);
        }
    }

    return managed;
};

/**
 * Restores the construct props of the elements the commit inserted, then those that placing native objects changed on
 * the elements already in place.
 */
const flushDependentProps = (): void => {
    for (const node of insertedElements) {
        runCommitWork(node, restoreDependentProps);
    }

    drain(dependentPropsDirty, (node) => {
        runCommitWork(node, restoreDependentProps);
    });
};

/**
 * Writes the `default*` props of the elements the commit inserted, children first, once their props, text, styles and
 * accessibility are in place.
 */
const flushDefaultProps = (): void => {
    drain(insertedElements, (node) => {
        runCommitWork(node, writeDefaultProps);
    });
};

const reachableValue = (object: GObject.Object, value: unknown, { range }: ControlledProp): unknown => {
    if (range === undefined) {
        return value;
    }

    const [min, max] = range;

    return Math.min(Math.max(Number(value), Number(Reflect.get(object, min))), Number(Reflect.get(object, max)));
};

const controlledValues = (node: ElementNode, info: TypeInfo): [string, unknown][] =>
    Object.entries(info.controlledProps)
        .filter(([name]) => node.props[name] !== undefined)
        .map(([name, controlled]): [string, unknown] => [
            name,
            reachableValue(node.object, node.props[name], controlled),
        ]);

/**
 * Whether writing `true` to `name`, a prop that shows something anchored to the widget, is left for later: until the
 * reveal while an `Activity` boundary hides the widget, and otherwise until the commit is over and the widget is on
 * screen, when it is written as rendered. Writing `false` is never left for later, so what a commit closes is closed
 * before what it opens is shown.
 */
const isDeferredOpening = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean => {
    const widget = node.object;

    if (value !== true || !info.anchoredProps.has(name) || !(widget instanceof Gtk.Widget)) {
        return false;
    }

    if (!recordWhileHidden(widget, name, true)) {
        writeOnScreen(node, widget, name, { isQuiet: false, isUncontrolled: false });
    }

    return true;
};

const isAppliedByBehavior = (node: ElementNode, info: TypeInfo, { name, value, prevValue }: PropDelta): boolean =>
    runPropWrite(node.object, name, value, () =>
        runBehaviorUpdates(node, info, { ...node.props, [name]: prevValue }, { ...node.props, [name]: value }),
    ).has(name);

/**
 * Writes `value` to the controlled prop `name` of `node`. The text a buffer mounts with leaves the cursor after it, as
 * its `defaultText` does: moving the cursor makes GTK lay out its paragraph, which takes seconds for a long one in a
 * view that has no size yet.
 */
const writeControlledValue = (node: ElementNode, name: string, value: unknown): void => {
    if (!isBufferText(node, name)) {
        writeValue(node.object, name, value);
    } else if (insertedElements.has(node)) {
        applyMutation(() => {
            writeValue(node.object, name, value);
        });
    } else {
        applyBufferText(node.object, value as string);
    }
};

const recordShown = (node: ElementNode, names: string[]): ActivityRecord => {
    const opening = pendingOpenings.get(node);
    pendingOpenings.delete(node);

    return new Map(
        names.map((name) => [
            name,
            Reflect.get(node.object, name) === true ||
                (name !== VISIBLE_PROP && opening !== undefined && isOpeningWanted(node, name, opening)),
        ]),
    );
};

const hideForActivity = (node: ElementNode, names: string[]): void => {
    const { object } = node;
    const record: ActivityRecord = new Map([...recordShown(node, names), ...(takeActivityHidden(object) ?? [])]);
    applyMutation(() => {
        for (const name of record.keys()) {
            writeValue(object, name, false);
        }
    });
    setActivityHidden(object, record);
};

const revealForActivity = (node: ElementNode): void => {
    const { object } = node;
    const record = takeActivityHidden(object);

    if (record === undefined) {
        return;
    }

    const info = typeInfoFor(node.typeName);

    if (record.has(VISIBLE_PROP)) {
        const isVisible = record.get(VISIBLE_PROP) === true;
        applyMutation(() => {
            const { visible } = node.props;
            const isApplied = whileRevealing(object, isVisible, () =>
                isAppliedByBehavior(node, info, { name: VISIBLE_PROP, value: visible, prevValue: visible }),
            );

            if (!isApplied) {
                writeValue(object, VISIBLE_PROP, isVisible);
            }
        });
    }

    for (const name of info.anchoredProps) {
        if (object instanceof Gtk.Widget && record.get(name) === true) {
            writeOnScreen(node, object, name, { isQuiet: true, isUncontrolled: true });
        }
    }
};

/**
 * The elements below `node`, parents first, without those that another boundary hides and what is below them, which the
 * reveal of that boundary takes care of.
 */
const elementsBelow = (node: AnyNode): ElementNode[] =>
    childNodes(node).flatMap((child) => {
        if (isBoundaryHidden(child)) {
            return [];
        }

        return child.kind === ELEMENT_KIND ? [child, ...elementsBelow(child)] : elementsBelow(child);
    });

/** Whether the object of `node` has a `visible` of its own, as a widget, a column or a sidebar item does. */
const hidesThroughVisible = (node: ElementNode): boolean => hasProperty(typeInfoFor(node.typeName), VISIBLE_PROP);

/** The widget of `node` when a page shows it, which hides without its page going away; `null` otherwise. */
const getPageContent = ({ object, parent }: ElementNode): Gtk.Widget | null =>
    object instanceof Gtk.Widget && parent !== null && isPageNode(parent) && !parent.isParentOwned ? object : null;

/**
 * Hides `node` while an `Activity` boundary hides it, closing what its anchored props show and the popovers of the
 * elements below it, which GTK would otherwise close after the commit as if the user had. Until the boundary reveals
 * it, the renderer's writes of those props and of `visible` update what the renderer shows for it instead of the
 * widget, and the reveal applies that, so the element shows what it would show had it never been hidden. An element
 * the boundary never hid, such as one inserted in the revealing commit, is left as it is. A `visible` an element
 * behavior consumes, such as a popover's, is applied by that behavior, and an anchored prop opens once the widget is on
 * screen. What a page shows is hidden as {@link hidePageContent} says instead of through `visible`. These are renderer
 * writes, so the handlers of the user's changes don't run.
 */
const applyActivityVisibility = (node: ElementNode, isHidden: boolean): void => {
    const content = getPageContent(node);

    if (isHidden) {
        const { anchoredProps } = typeInfoFor(node.typeName);
        hideForActivity(node, content === null ? [VISIBLE_PROP, ...anchoredProps] : [...anchoredProps]);

        if (content !== null) {
            applyMutation(() => {
                hidePageContent(content);
            });
        }

        for (const element of elementsBelow(node)) {
            const names = popoverProps(element, typeInfoFor(element.typeName));

            if (names.length > 0) {
                hideForActivity(element, names);
            }
        }

        return;
    }

    if (content !== null) {
        applyMutation(() => {
            showPageContent(content);
        });
    }

    for (const element of [node, ...elementsBelow(node)]) {
        revealForActivity(element);
    }
};

/**
 * Writes the controlled props of `node` that the widget holds at another value. A prop an element behavior consumes is
 * applied by that behavior, as when the prop changes from the widget's value to the rendered one, a prop that shows
 * something anchored to the widget waits until the widget is on screen, a prop set to the name of a child the element does not
 * hold waits until that child is placed, and a popover GTK has no room for stays closed until React renders it again.
 */
const settleControlledProps = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);

    if (isActivityHidden(node.object)) {
        hideForActivity(node, []);
    }

    for (const [name, value] of controlledValues(node, info)) {
        const prevValue = isBufferText(node, name) ? heldText(node.object, value) : shownValue(node.object, name);

        if (isSameNativeValue(prevValue, value)) {
            settleQueuedNotifies(node.object, name);
        } else if (
            !isRefusedOpening(node, value) &&
            !showsMountingWindow(node, name, value) &&
            !namesMissingChild(node, info, name, value) &&
            !isDeferredOpening(node, info, name, value) &&
            !isAppliedByBehavior(node, info, { name, value, prevValue })
        ) {
            writeControlledValue(node, name, value);
        }
    }
};

/**
 * Writes the controlled props of `nodes` that the widget holds at another value, nearest type first, such as a spin
 * button's `value` before its `text`. The elements those writes changed are checked once more, so props that depend
 * on each other settle, and a value the widget keeps refusing ends the check instead of repeating it.
 */
const settleControlledNodes = (nodes: Set<ElementNode>): void => {
    const pending = [...nodes];
    nodes.clear();

    for (const node of pending) {
        runCommitWork(node, settleControlledProps);
    }

    drain(committedControlled, (node) => {
        runCommitWork(node, settleControlledProps);
    });
};

/**
 * Writes the controlled props of the elements the commit rendered wherever the widget holds another value, after
 * the commit's children and object props are in place.
 */
const flushControlledProps = (): void => {
    settleControlledNodes(committedControlled);
};

const handlerNameFor = (signal: string): string =>
    signal.startsWith(NOTIFY_SIGNAL_PREFIX)
        ? `${NOTIFY_PREFIX}${upperFirst(toCamelIdentifier(signal.slice(NOTIFY_SIGNAL_PREFIX.length)))}`
        : `on${upperFirst(toCamelIdentifier(signal))}`;

const changeHandlerNames = (
    node: ElementNode,
    prop: string,
    { signal, reportedBy = [], refusedSignal, refusedUnless }: ControlledProp,
): string[] => {
    if (
        refusedSignal !== undefined &&
        (refusedUnless === undefined || Reflect.get(node.object, refusedUnless) !== true)
    ) {
        return [handlerNameFor(refusedSignal)];
    }

    return [
        ...new Set([
            `${NOTIFY_PREFIX}${upperFirst(prop)}`,
            ...[signal, ...reportedBy, ...(refusedSignal === undefined ? [] : [refusedSignal])].map(handlerNameFor),
            NOTIFY_PREFIX,
        ]),
    ];
};

const editingWidget = (node: ElementNode): Gtk.Widget | null =>
    node.object instanceof Gtk.Widget ? node.object : node.bufferView;

const canUserChange = (node: ElementNode, { enabledBy }: ControlledProp): boolean => {
    const widget = editingWidget(node);

    return (
        widget !== null && widget.isSensitive() && (enabledBy === undefined || Reflect.get(widget, enabledBy) !== false)
    );
};

const warnUnreportedProps = (node: ElementNode, info: TypeInfo): void => {
    for (const [prop, controlled] of Object.entries(info.controlledProps)) {
        const handlers = changeHandlerNames(node, prop, controlled);
        const isUnreported = handlers.every((name) => typeof node.props[name] !== "function");

        if (node.props[prop] !== undefined && isUnreported && canUserChange(node, controlled)) {
            warnDismissal(
                `${node.typeName}:${prop}:handler`,
                `${describeElement(node.object, node.props)} is given ${prop} without ${handlers.join(" or ")}, so ` +
                    `the user cannot change it: GTKX restores the rendered ${prop} after every change. Update ${prop} ` +
                    `from one of those handlers, or pass a starting value through ${defaultPropName(prop)} instead.`,
            );
        }
    }
};

const hasGivenProp = (names: Record<string, unknown>, props: Props): boolean =>
    Object.keys(names).some((name) => props[name] !== undefined);

const isOpeningWanted = (node: ElementNode, name: string, { isUncontrolled }: Opening): boolean =>
    node.props[name] === true || (node.props[name] === undefined && isUncontrolled);

/**
 * Writes `true` to `name`, a prop that shows something anchored to `widget`, once the widget is on screen, then checks
 * the element's controlled props again, so those the write changed elsewhere, such as the `visible` of the popover a
 * menu button opens, return to their rendered value. An element has one waiting write, which takes in the later
 * requests: it is made while the element renders `true`, or leaves the prop out after a default or a reveal asked for
 * it, and an `Activity` boundary that hides the element takes it over.
 */
const writeOnScreen = (node: ElementNode, widget: Gtk.Widget, name: string, request: Opening): void => {
    const pending = pendingOpenings.get(node);

    if (pending !== undefined) {
        pending.isQuiet ||= request.isQuiet;
        pending.isUncontrolled ||= request.isUncontrolled;

        return;
    }

    const opening = { ...request };
    pendingOpenings.set(node, opening);
    queueMicrotask(() => {
        showOnScreen(widget, () => {
            if (pendingOpenings.get(node) !== opening) {
                return;
            }

            pendingOpenings.delete(node);

            if (isOpeningWanted(node, name, opening)) {
                if (opening.isQuiet) {
                    applyMutation(() => {
                        writeValue(widget, name, true);
                    });
                } else {
                    writeValue(widget, name, true);
                }
            }

            committedControlled.add(node);
            flushControlledProps();
        });
    });
};

/**
 * Writes the values of the `default*` props of `node` once React commits it, with its children and object props in
 * place, so a render React abandons leaves its widget alone; the controlled props those writes change elsewhere, such
 * as the value of a spin button whose adjustment takes a default, are checked afterwards. Each value is written even
 * when the widget already reports it, which pins values the widget otherwise picks itself, such as an unset paned
 * position. A default an element behavior consumes, such as a popover's `defaultVisible`, is applied by that
 * behavior, and a default of `true` for a prop that shows something anchored to the widget, such as a menu button's
 * `defaultActive`, is written once the widget is on screen, or recorded for the reveal while an `Activity` boundary
 * hides the widget. In development, it also warns about a prop given with its default, and about controlled props
 * passed without a handler that reports the user's change, unless the user cannot change them where they are. Objects
 * that no known widget edits, such as an adjustment, are left out of that check: the widget that uses one reports its
 * changes.
 */
const writeDefaultProps = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);
    const { object } = node;

    if (hasGivenProp(info.defaultProps, node.props)) {
        applyMutation(() => {
            for (const [name, prop] of Object.entries(info.defaultProps)) {
                if (
                    node.props[name] === undefined ||
                    node.props[prop] !== undefined ||
                    node.behaviorProps.has(name) ||
                    showsMountingWindow(node, prop, node.props[name])
                ) {
                    continue;
                }

                if (info.anchoredProps.has(prop) && node.props[name] === true && object instanceof Gtk.Widget) {
                    if (!recordWhileHidden(object, prop, true)) {
                        writeOnScreen(node, object, prop, { isQuiet: true, isUncontrolled: true });
                    }
                } else if (refersToMissingChild(node, info, prop, node.props[name])) {
                    waitForChild(node, prop);
                } else {
                    writeValue(object, prop, node.props[name]);
                    settleQueuedNotifies(object, prop);
                }
            }
        });
    }

    if (process.env.NODE_ENV !== "production") {
        warnDefaultConflicts(node, info, node.props);

        if (hasGivenProp(info.controlledProps, node.props)) {
            warnUnreportedProps(node, info);
        }
    }
};

/** Shows the window of `node`, holding the signals of its widgets as {@link whileInserting} says. */
const showMountedWindow = (node: ElementNode): void => {
    const widgets = [node, ...elementsBelow(node)].filter(({ object }) => object instanceof Gtk.Widget);

    whileInserting(widgets, () => {
        applyMutation(() => {
            writeValue(node.object, VISIBLE_PROP, true);
        });
    });
};

/**
 * Shows the windows that the commit mounts with `visible` or `defaultVisible`, once everything else that the commit
 * writes is in place.
 */
const flushWindows = (): void => {
    drain(mountingWindows, (node) => {
        runCommitWork(node, showMountedWindow);
    });
};

/**
 * Writes `values`, which an animation gives props of `node` between two renders, as an update that changes only them
 * does, and keeps them as the props of `node`. {@link flushAnimatedProps} finishes the writes.
 */
const applyAnimatedProps = (node: ElementNode, values: Props): void => {
    const info = typeInfoFor(node.typeName);
    const prev = node.props;
    const next = { ...prev, ...values };
    const consumed = applyConsumedProps(node, info, prev, next).union(node.behaviorProps);

    if (hasGivenProp(info.controlledProps, values)) {
        committedControlled.add(node);
    }

    if (!deferTagProps(node)) {
        applyValueEntries(node, info, { prev, next }, consumed);
    }

    markAccessible(node, prev);
    queueCommittedHooks(node, info);
    node.props = next;
};

/**
 * The props an update of React from `prev` to `next` gives an element or page whose props are `current`: a value that
 * an animation wrote stays unless the update changes the prop.
 */
const keepAnimatedProps = (current: Props, prev: Props, next: Props): Props => {
    if (current === prev) {
        return next;
    }

    const kept = Object.entries(current).filter(([name]) => Object.is(prev[name], next[name]));

    return { ...next, ...Object.fromEntries(kept) };
};

/** Does for the writes of {@link applyAnimatedProps}, once for all of them, what the end of a commit does for its own. */
const flushAnimatedProps = (): void => {
    flushGroups();
    releaseHandovers();
    flushHandovers();
    flushDependentProps();
    flushControlledProps();
    flushTextHosts(rewriteProps);
    flushAccessible();
    flushCommittedHooks();
    scheduleQueuedNotifies();
};

/** Whether the user changed a controlled prop that has not been restored yet. */
const hasControlledChanges = (): boolean => changedControlled.size > 0;

/**
 * Restores the controlled props the user changed to their last rendered value. Call it once React has committed the
 * updates the change caused, so a handler that renders the new value keeps it.
 */
const restoreControlledProps = (): void => {
    drain(changedControlled, settleControlledProps);
    drain(committedControlled, settleControlledProps);
};

export {
    applyActivityVisibility,
    applyAnimatedProps,
    flushAnimatedProps,
    keepAnimatedProps,
    commitElement,
    discardAccessible,
    flushAccessible,
    flushPlacedPositions,
    flushControlledProps,
    flushDefaultProps,
    flushDependentProps,
    flushGroups,
    flushHandovers,
    flushObjectProps,
    flushCommittedHooks,
    flushWindows,
    queueCommittedHooks,
    hasControlledChanges,
    hidesThroughVisible,
    restoreControlledProps,
    placeDependingProps,
    placeLayoutManager,
    releaseHandovers,
    restorePageNames,
    returningProps,
    leaveHeldValues,
    releaseFunctions,
    writeNamedChild,
    writeProperty,
    yieldNames,
    applyElementProps,
    rewriteProps,
    applyAdoptedProps,
    assertPropsCanChange,
    isReplacedByChild,
    isSameNativeValue,
    keepsSetupValue,
    findConstructOnlyChange,
    propChangeError,
    canPlaceElement,
    isEmptyNode,
    refuseUnknownLazyProps,
    refuseUnsupportedProp,
};
