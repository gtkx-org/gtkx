import type { SignalHandler } from "@gtkx/runtime";
import { type ControlledProp, defaultPropName } from "@gtkx/config/elements";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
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
import {
    getExactWrapperClass,
    getObjectPropertyDefault,
    isDerivedType,
    keepWrapper,
    signalNamesFor,
} from "@gtkx/runtime/internal";
import {
    camelCase,
    CONSTRUCT_ONLY_PROP_CHANGE,
    createLogger,
    drain,
    isDeepEqual,
    kebabCase,
    type Logger,
    lowerFirst,
    pickBy,
    refuseChange,
    toCamelIdentifier,
    unsanitizeIdentifier,
    upperFirst,
} from "@gtkx/utils";
import { closestMatch } from "leven";
import { Fragment, isValidElement, type ReactElement } from "react";
import type { ElementBehavior, Props } from "./registry.js";
import {
    holdAccessibleProps,
    isAccessibleProp,
    isNeutralWidgetProp,
    releaseAccessibleProps,
} from "../utils/accessible-props.js";
import { describeElement, warnDismissal, warnUnappliedName } from "../utils/dismissal.js";
import { replacedPropsFor, slotNameFor, valuePropFor } from "./behaviors.js";
import { runCommitWork, runPropWrite } from "./commit-errors.js";
import { startEditing, watchHiddenFocus } from "./focus.js";
import { watchRowModel } from "./list-changes.js";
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
import { isCallback, isSameNativeValue } from "./native-values.js";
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
    lazyNodeFor,
    markCommitted,
    markUncommitted,
    type PlacedChild,
    PROP_KIND,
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
    commitSignals,
    connectHandler,
    connectInternalHandler,
    connectInternalHandlerAfter,
    disconnectHandler,
    isApplyingWrite,
    scheduleQueuedNotifies,
    settleQueuedNotifies,
} from "./signals.js";
import { commitStyle, updateStyle } from "./style.js";
import { hasSameText, heldText, replaceBufferText, TEXT_PROP, watchHistory } from "./text-buffer.js";
import { writeEditableText, writeEntryBufferText } from "./text-cursor.js";
import { deferTagProps } from "./text-tags.js";
import { isContentPaintableProp, flushTextHosts, markTextDirty } from "./text.js";

type PropDelta = { name: string; value: unknown; prevValue: unknown };
type Handover = { replaced?: unknown; take: () => void };
type LeftHolder = { holder: WeakRef<GObject.Object>; name: string };
type NamedPage = Gtk.StackPage | Adw.ViewStackPage | Adw.Layout;
type Choice = Gtk.DropDown | Adw.ComboRow;
type BehaviorUpdateContext = { target: SignalTarget; prev: Props; next: Props; consumed: Set<string> };
type PropChange = { prev: Props; next: Props };
type Opening = { isQuiet: boolean; isUncontrolled: boolean };
type OwnLayout = { manager: Gtk.LayoutManager | null; removed: Set<string> };
type ShownPopover = { isPlaced: boolean };

const CHILDREN_PROP = "children";
const RESERVED_PROPS = new Set([CHILDREN_PROP, "ref", "key", "runOnMount"]);
const UNWRITTEN_PROPS = new Set(["ref", "key", "style", "runOnMount"]);
const NOTIFY_PREFIX = "onNotify";
const NOTIFY_SIGNAL_PREFIX = "notify::";
const HANDLER_NAME = /^on[A-Z]/;
const VISIBLE_PROP = "visible";
const EDITING_PROP = "editing";
const GROUP_PROP = "group";
const ACTIVE_PROP = "active";
const TITLEBAR_PROP = "titlebar";
const LAYOUT_MANAGER_PROP = "layoutManager";
const MODEL_PROP = "model";
const SELECTED_PROP = "selected";
const PAGE_NAME_PROP = "name";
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
const initializedObjects: WeakSet<GObject.Object> = new WeakSet();
const groupedButtons: Set<ElementNode> = new Set();
const changedGroups: Map<unknown, ElementNode> = new Map();
const changedActives: Set<ElementNode> = new Set();
const heldProps: WeakMap<ElementNode, Set<string>> = new WeakMap();
const leftHolders: WeakMap<Gtk.Widget | Gtk.LayoutManager, LeftHolder[]> = new WeakMap();
const pendingHandovers: Map<ElementNode, Map<string, Handover>> = new Map();
const ownLayouts: WeakMap<GObject.Object, OwnLayout> = new WeakMap();
const waitingModels: Map<GObject.Object, unknown> = new Map();
const takenPageNames: Map<NamedPage, { name: unknown; interim: string }> = new Map();
const waitingNames: Map<ElementNode, string> = new Map();
const log: Logger = createLogger("react");

const FOREIGN_PROPS: Map<string, string> = new Map([
    ["child", "children"],
    ["childWidget", "children"],
    ["class", "cssClasses"],
    ["className", "cssClasses"],
    ["content", "children"],
    ["disabled", "sensitive"],
    ["hidden", "visible"],
]);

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

const nearestProp = (name: string, candidates: string[]): string | undefined => {
    const spelled = FOREIGN_PROPS.get(name) ?? camelCase(name);

    if (spelled !== name && candidates.includes(spelled)) {
        return spelled;
    }

    return closestMatch(name, candidates, { maxDistance: Math.max(2, Math.floor(name.length / 3)) });
};

const isSlotName = (info: TypeInfo, name: string): boolean =>
    info.behaviors.some((behavior) => slotNameFor(behavior) === name);

const isEmptyNode = (value: unknown): boolean =>
    value === undefined ||
    value === null ||
    value === "" ||
    typeof value === "boolean" ||
    (Array.isArray(value) && value.every(isEmptyNode));

const wrapperPrototype = (typeName: string): object => getExactWrapperClass(typeFromName(typeName), typeName).prototype;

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

const refuseUnknownLazyProps = (typeName: string, names: Iterable<string>): void => {
    const info = typeInfoFor(typeName);
    const consumed = new Set(info.behaviors.map(valuePropFor).filter((name) => name !== undefined));

    const canTakeUnnamedProps = info.behaviors.some(
        (behavior) => behavior.update !== undefined && valuePropFor(behavior) === undefined,
    );

    for (const name of names) {
        if (isHandlerName(name) && !hasProperty(info, name)) {
            signalForHandler(typeName, info, name, null);
            continue;
        }

        const isTaken =
            !info.omittedProps.has(name) &&
            (canTakeUnnamedProps ||
                isReservedName(name, info) ||
                consumed.has(name) ||
                Object.hasOwn(info.defaultProps, name) ||
                isKnownProp(info, wrapperPrototype(typeName), name));

        if (!isTaken && !isSlotName(info, name)) {
            throw unknownPropError(typeName, info, name, consumed);
        }
    }
};

const unsupportedPropError = (typeName: string, name: string): Error =>
    new Error(
        `<${typeName}> does not support ${name}: its library crashes the process or logs criticals when the property ` +
            "is set.",
    );

const refuseUnsupportedProp = (typeName: string, info: TypeInfo, name: string): void => {
    if (info.unsupportedProps.has(name)) {
        throw unsupportedPropError(typeName, name);
    }

    if (process.env.NODE_ENV !== "production" && info.flaggedUnsupportedProps.has(name)) {
        const { message } = unsupportedPropError(typeName, name);
        log.warn(`${message} GTKX 3 will throw here; set future.v3ExactPropTypes to throw now.`);
    }
};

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

const getSignalOwner = (typeName: string, object: GObject.Object | null): bigint =>
    object === null ? typeFromName(typeName) : getInstanceType(object);

const notifySignalFor = (typeName: string, info: TypeInfo, name: string, object: GObject.Object | null): string => {
    const type = getSignalOwner(typeName, object);
    const accessor = notifiedAccessor(name);

    const property =
        (object === null ? undefined : getPropertyName(object, accessor)) ??
        propertyNameFor(info, accessor) ??
        unsanitizeIdentifier(kebabCase(accessor));

    if (!hasProperty(info, accessor) && (type === TYPE_INVALID || !isReadableObjectProperty(type, property))) {
        throw unknownNotifyError(typeName, info, name);
    }

    return `notify::${property}`;
};

const signalForHandler = (typeName: string, info: TypeInfo, name: string, object: GObject.Object | null): string => {
    if (name === NOTIFY_PREFIX) {
        return "notify";
    }

    if (name.startsWith(NOTIFY_PREFIX)) {
        return notifySignalFor(typeName, info, name, object);
    }

    const type = getSignalOwner(typeName, object);
    const signal = info.signals[name] ?? (type === TYPE_INVALID ? undefined : signalForHandlerName(type, name));

    if (signal === undefined) {
        throw unknownSignalError(typeName, type, name);
    }

    return signal;
};

const isReservedName = (name: string, info: TypeInfo): boolean =>
    RESERVED_PROPS.has(name) ||
    (isHandlerName(name) && !hasProperty(info, name)) ||
    (isAccessibleProp(name) && !hasProperty(info, name)) ||
    info.createProps.has(name) ||
    info.constructOnly.has(name);

const isSkippedValueName = (name: string, info: TypeInfo, consumed: Set<string>): boolean =>
    isReservedName(name, info) || consumed.has(name);

const isChoice = (object: GObject.Object): object is Choice =>
    object instanceof Gtk.DropDown || object instanceof Adw.ComboRow;

const placeWaitingModel = (choice: Choice): void => {
    const model = waitingModels.get(choice);
    const node = elementNodes.get(choice);
    waitingModels.delete(choice);

    const write = (): void => {
        applyWrite(MODEL_PROP, () => {
            Reflect.set(choice, MODEL_PROP, model);
        });
    };

    if (node === undefined || model === null) {
        write();

        return;
    }

    placeDependingProps(node, () => {
        applyPlacement(node, write);
    }, [SELECTED_PROP]);

    markAccessible(node, null);
    flushDependentProps();
    flushControlledProps();
    flushAccessible();
    scheduleQueuedNotifies();
};

/**
 * TODO: GTK 4.22 and libadwaita 1.9 expect a drop-down or a combo row to keep its model while they run the handlers of
 * its selection. One that is removed, or that gets another model in one of its handlers, therefore changes its model
 * after the running handlers have returned. Write the model at once when every release that GTKX supports allows it, or
 * GTKX requires Glitter.
 * https://github.com/gtkx-org/gtkx/issues/4041
 */
const writeModelAfterHandlers = (choice: Choice, model: unknown): void => {
    if (!waitingModels.has(choice)) {
        queueMicrotask(() => {
            placeWaitingModel(choice);
        });
    }

    waitingModels.set(choice, model);
};

const isWaitingSelection = (object: GObject.Object, name: string): boolean =>
    name === SELECTED_PROP && waitingModels.has(object);

const keepsModel = (object: GObject.Object): object is Choice =>
    isChoice(object) && (waitingModels.has(object) || GObject.signalGetInvocationHint(object) !== null);

const writeWidgetModel = (widget: Gtk.Widget, model: unknown): void => {
    watchRowModel(model);

    if (keepsModel(widget)) {
        writeModelAfterHandlers(widget, model);
    } else {
        Reflect.set(widget, MODEL_PROP, model);
    }
};

/**
 * TODO: GTK 4.22 logs criticals when one of these props is set to `null`, so clear it another way. Set the `null` once a
 * GTK release takes it and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/1893
 * https://github.com/gtkx-org/gtkx/issues/1931
 * https://github.com/gtkx-org/gtkx/issues/1971
 */
const writeProperty = (object: GObject.Object, name: string, value: unknown): void => {
    if (value === null && name === "extraMenu" && object instanceof Gtk.Entry) {
        object.setExtraMenu(new Gio.Menu());
    } else if (value === null && name === "tabs" && object instanceof Gtk.Label) {
        object.setTabs(Pango.TabArray.new(0, false));
    } else if (value === null && name === "widget" && object instanceof Gtk.TreeViewColumn) {
        object.setWidget(new Gtk.Label());
        object.setWidget(null);
    } else if (name === MODEL_PROP && object instanceof Gtk.Widget) {
        writeWidgetModel(object, value);
    } else {
        Reflect.set(object, name, value);
    }
};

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
    if (
        hasSameText(object, name, value) ||
        recordWhileHidden(object, name, value) ||
        isWaitingSelection(object, name)
    ) {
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

const isRoutedSlot = (node: ElementNode, name: string): boolean => (node.placements.get(name)?.length ?? 0) > 0;

const declaredDefault = (object: GObject.Object, name: string): unknown => {
    const property = getPropertyName(object, name);

    return property === undefined ? undefined : getObjectPropertyDefault(object, property);
};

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

const isRemoved = (info: TypeInfo, name: string, value: unknown): boolean =>
    value === undefined || (value === null && info.unresettableProps.has(name));

const isPastSetup = (object: GObject.Object, info: TypeInfo, name: string): boolean =>
    info.setupProps.has(name) &&
    (object instanceof Gtk.Widget
        ? object.getRealized()
        : object instanceof Gio.Application && object.getIsRegistered());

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

const releaseSetProp = (object: GObject.Object, info: TypeInfo, name: string, next: Props): void => {
    const setProp = info.setProps.get(name);

    if (setProp !== undefined) {
        setOrReset(object, info, setProp, next[setProp]);
    }
};

const returningProps = (info: TypeInfo, name: string, value: unknown): readonly string[] =>
    (value === undefined || value === null ? info.exclusiveProps.get(name) : undefined) ?? [];

const isReplacedByChild = (node: ElementNode, info: TypeInfo, name: string): boolean =>
    info.behaviors.some(
        (behavior) =>
            replacedPropsFor(behavior).includes(name) &&
            node.placements.get(slotNameFor(behavior) ?? DEFAULT_SLOT)?.some((entry) => entry.behavior === behavior) ===
                true,
    );

const placedChildName = ({ adopted, object }: PlacedChild): unknown => Reflect.get(adopted ?? object, "name");

const namesMissingChild = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean =>
    info.childNamingProps.has(name) &&
    typeof value === "string" &&
    !(node.placements.get(DEFAULT_SLOT) ?? []).some((entry) => placedChildName(entry) === value);

const writeRendered = (node: ElementNode, info: TypeInfo, name: string, value: unknown): void => {
    if (
        !namesMissingChild(node, info, name, value) &&
        !isDeferredOpening(node, info, name, value) &&
        !isReplacedByChild(node, info, name)
    ) {
        setOrReset(node.object, info, name, value);
    }
};

const childModel = (node: ElementNode, property: string): Gio.ListModel =>
    Reflect.get(node.object, property) as Gio.ListModel;

const refersToMissingChild = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean => {
    const property = info.childPositionProps.get(name);

    return property === undefined
        ? namesMissingChild(node, info, name, value)
        : typeof value === "number" && value >= childModel(node, property).getNItems();
};

const rangePropsFor = (info: TypeInfo, prop: string): string[] => info.rangeProps.get(prop) ?? [];
const waitingHandlerKey = (prop: string): string => `waiting:${prop}`;

const isWaitingDefault = (node: ElementNode, name: string): boolean =>
    node.props[name] === undefined && waitingDefaults.get(node)?.has(name) === true;

const referencedValue = (node: ElementNode, name: string): unknown =>
    isWaitingDefault(node, name) ? node.props[defaultPropName(name)] : node.props[name];

const stopWaiting = (node: ElementNode, name: string): void => {
    waitingDefaults.get(node)?.delete(name);
    disconnectHandler(node, waitingHandlerKey(name));

    for (const bound of rangePropsFor(typeInfoFor(node.typeName), name)) {
        disconnectHandler(node, waitingHandlerKey(`${name}:${bound}`));
    }
};

const keepWaiting = (node: ElementNode, name: string): void => {
    waitingDefaults.getOrInsertComputed(node, () => new Set()).add(name);

    connectInternalHandler(node, waitingHandlerKey(name), `notify::${kebabCase(name)}`, () => {
        if (!isApplyingWrite()) {
            stopWaiting(node, name);
        }
    });
};

const writeInitialValue = (node: ElementNode, name: string, value: unknown): void => {
    const range = rangePropsFor(typeInfoFor(node.typeName), name);
    writeValue(node.object, name, value);
    settleQueuedNotifies(node.object, name);

    if (range.length === 0 || isSameNativeValue(Reflect.get(node.object, name), value)) {
        stopWaiting(node, name);

        return;
    }

    keepWaiting(node, name);

    for (const bound of range) {
        connectInternalHandler(node, waitingHandlerKey(`${name}:${bound}`), `notify::${kebabCase(bound)}`, () => {
            queueMicrotask(() => {
                if (isWaitingDefault(node, name)) {
                    applyMutation(() => {
                        writeInitialValue(node, name, value);
                    });
                }
            });
        });
    }
};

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

const writeNamedChild = (node: ElementNode, entry: PlacedChild): void => {
    for (const name of typeInfoFor(node.typeName).childNamingProps) {
        const value = referencedValue(node, name);

        if (typeof value === "string" && entry.slot === DEFAULT_SLOT && placedChildName(entry) === value) {
            writeReferencedChild(node, name);
        }
    }
};

const positionHandlerKey = (prop: string): string => `position:${prop}`;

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

const watchChildPositions = (node: ElementNode, info: TypeInfo, next: Props): void => {
    for (const [name, property] of info.childPositionProps) {
        if (next[name] === undefined && next[defaultPropName(name)] === undefined) {
            disconnectHandler(node, positionHandlerKey(name));
            continue;
        }

        const model = childModel(node, property);

        connectInternalHandler(
            { object: model, handlers: node.handlers, typeName: node.typeName, dispatch: node.dispatch },
            positionHandlerKey(name),
            "items-changed",
            (...args: unknown[]) => {
                if (!isUncommitted(node) && isApplyingWrite() && placesReferencedChild(node, name, model, args)) {
                    placedPositions.getOrInsertComputed(node, () => new Set()).add(name);
                }
            },
        );
    }
};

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
        replaceBufferText(buffer, text);
    });
};

const isBufferText = (node: ElementNode, name: string): node is ElementNode & { object: Gtk.TextBuffer } =>
    name === TEXT_PROP && node.contentKind === "buffer" && node.object instanceof Gtk.TextBuffer;

const applyEntryBufferText = (buffer: Gtk.EntryBuffer, editable: Gtk.Editable, text: string): void => {
    if (hasSameText(buffer, TEXT_PROP, text)) {
        return;
    }

    applyWrite(TEXT_PROP, () => {
        writeEntryBufferText(buffer, editable, text);
    });
};

const isEntryBufferText = (
    node: ElementNode,
    name: string,
): node is ElementNode & { object: Gtk.EntryBuffer; bufferEditable: Gtk.Editable } =>
    name === TEXT_PROP && node.object instanceof Gtk.EntryBuffer && node.bufferEditable !== null;

const showsMountingWindow = (node: ElementNode, name: string, value: unknown): boolean =>
    name === VISIBLE_PROP &&
    value === true &&
    (mountingWindows.has(node) || (isUncommitted(node) && node.object instanceof Gtk.Window));

const didApplyContent = (node: ElementNode, name: string, value: unknown): boolean => {
    if (value !== undefined && isBufferText(node, name)) {
        applyBufferText(node.object, value as string);

        return true;
    }

    if (typeof value === "string" && isEntryBufferText(node, name)) {
        applyEntryBufferText(node.object, node.bufferEditable, value);

        return true;
    }

    if (isContentPaintableProp(node, name)) {
        markTextDirty(node);

        return true;
    }

    return false;
};

const isWithoutValue = (node: ElementNode, { name, value, prevValue }: PropDelta): boolean =>
    (value === null && prevValue === undefined) || (value === undefined && isRoutedSlot(node, name));

const writeEntry = (node: ElementNode, info: TypeInfo, name: string, value: unknown): void => {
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

const applyEntry = (node: ElementNode, info: TypeInfo, delta: PropDelta, consumed: Set<string>): void => {
    const { name, value, prevValue } = delta;

    if (didApplyContent(node, name, value)) {
        return;
    }

    if (info.siblingNameProps.has(name) && !isUncommitted(node)) {
        yieldName(node, name);

        return;
    }

    if (
        !isWritableProp(node, info, delta, consumed) ||
        isWithoutValue(node, delta) ||
        showsMountingWindow(node, name, value)
    ) {
        return;
    }

    if (value instanceof GObject.Object || prevValue instanceof GObject.Object) {
        placeObjectProp(node, info, delta);

        return;
    }

    if (name === ACTIVE_PROP && isGroupedButton(node.object)) {
        queueSettle(node, changedActives);

        return;
    }

    writeEntry(node, info, name, value);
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

const keepsActive = (node: ElementNode): boolean =>
    Reflect.get(node.object, ACTIVE_PROP) === true &&
    !changedActives.has(node) &&
    (node.props[ACTIVE_PROP] === undefined || !Object.hasOwn(typeInfoFor(node.typeName).controlledProps, ACTIVE_PROP));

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

const isHeld = (value: unknown): value is Gtk.Widget | Gtk.LayoutManager =>
    (value instanceof Gtk.Widget && value.getParent() !== null) ||
    (value instanceof Gtk.LayoutManager && value.getWidget() !== null);

const queueHandover = (node: ElementNode, name: string, handover: Handover): void => {
    pendingHandovers.getOrInsertComputed(node, () => new Map()).set(name, handover);
};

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

const clearName = (node: ElementNode, name: string): void => {
    applyPlacement(node, () => {
        writeValue(node.object, name, null);
    });
};

const placedChildren = (parent: ElementNode["parent"]): PlacedChild[] =>
    parent?.kind === ELEMENT_KIND ? (parent.placements.get(DEFAULT_SLOT) ?? []) : [];

const findSiblingNamed = (node: ElementNode, name: string): ElementNode | undefined =>
    placedChildren(node.parent)
        .map((entry) => entry.node)
        .filter((sibling) => sibling.kind === ELEMENT_KIND)
        .find((sibling) => sibling !== node && Reflect.get(sibling.object, name) === node.props[name]);

const takeName = (node: ElementNode, name: string): void => {
    const { object } = node;
    const value = node.props[name];
    const holder = typeof value === "string" ? findSiblingNamed(node, name) : undefined;

    if (holder !== undefined && isBoundaryHidden(node)) {
        waitingNames.set(node, name);

        return;
    }

    if (holder !== undefined && isBoundaryHidden(holder)) {
        clearName(holder, name);
        waitingNames.set(holder, name);
    }

    applyPlacement(node, () => {
        if (object instanceof Adw.NavigationPage && typeof value === "string") {
            replaceRemovedPage(object, value);
        }

        setOrReset(object, typeInfoFor(node.typeName), name, value);
    });

    const entry = placedChildren(node.parent).find((placed) => placed.node === node);

    if (entry !== undefined && node.parent?.kind === ELEMENT_KIND) {
        writeNamedChild(node.parent, entry);
    }
};

const flushWaitingNames = (): void => {
    for (const [node, name] of [...waitingNames]) {
        waitingNames.delete(node);

        if (node.parent !== null) {
            runCommitWork(node, () => {
                takeName(node, name);
            });
        }
    }
};

const yieldName = (node: ElementNode, name: string): void => {
    clearName(node, name);

    queueHandover(node, name, {
        take: () => {
            takeName(node, name);
        },
    });
};

const yieldNames = (node: ElementNode): void => {
    for (const name of typeInfoFor(node.typeName).siblingNameProps) {
        if (typeof node.props[name] === "string") {
            yieldName(node, name);
        }
    }
};

const leaveHeldValues = (node: ElementNode): void => {
    for (const name of heldProps.get(node) ?? []) {
        const value = node.props[name];

        if (isHeld(value)) {
            leftHolders.getOrInsertComputed(value, () => []).push({ holder: new WeakRef(node.object), name });
        }
    }
};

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

const refusePropChange = (typeName: string, name: string): void => {
    refuseChange(
        CONSTRUCT_ONLY_PROP_CHANGE,
        `Cannot change the construct-only prop '${name}' of <${typeName}> after it is created. ` +
            "It is only accepted while the element is being built, so give the element a key that " +
            `changes with '${name}' and React will build a new one.`,
    );
};

const hasAppliedValue = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value !== undefined);

const isConstructOnlyChange = (info: TypeInfo, name: string, change: PropChange): boolean =>
    info.constructOnly.has(name) && !isSlotName(info, name) && !isSameNativeValue(change.prev[name], change.next[name]);

const isDeclaredConstructOnlyChange = (info: TypeInfo, name: string, change: PropChange): boolean =>
    info.declaredConstructOnly.has(name) &&
    hasAppliedValue(change.prev[name]) &&
    !isDeepEqual(change.prev[name], change.next[name]) &&
    !isSameNativeValue(change.prev[name], change.next[name]);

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

const didRefusePropChange = (typeName: string, prev: Props, next: Props): boolean => {
    const changed = findConstructOnlyChange(typeName, prev, next);

    if (changed === undefined) {
        return false;
    }

    refusePropChange(typeName, changed);

    return true;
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

const runInitHooks = (object: GObject.Object, info: TypeInfo): void => {
    if (!info.hasInitHook || initializedObjects.has(object)) {
        return;
    }

    initializedObjects.add(object);
    keepWrapper(object);

    for (const behavior of info.behaviors) {
        behavior.init?.(object);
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
            warnUnappliedName(node, given, value, { child: "child" });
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

const flushCommittedHooks = (): void => {
    drain(changedElements, (node) => {
        runCommitWork(node, runCommittedHooks);
    });
};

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

const isReplacedByLater = (info: TypeInfo, name: string, props: [string, unknown][]): boolean => {
    const group = info.exclusiveProps.get(name);
    const later = props.slice(props.findIndex(([other]) => other === name) + 1);

    return group !== undefined && later.some(([other, value]) => value != null && group.includes(other));
};

const isPlainValue = (value: unknown): boolean => typeof value !== "object" && value !== undefined;

const applyValueEntries = (node: ElementNode, info: TypeInfo, change: PropChange, consumed: Set<string>): void => {
    eachChangedName(change.prev, change.next, (name) => {
        if (
            isSkippedValueName(name, info, consumed) ||
            Object.hasOwn(info.defaultProps, name) ||
            isSameNativeValue(change.prev[name], change.next[name]) ||
            (info.exclusiveProps.has(name) &&
                isPlainValue(change.next[name]) &&
                isReplacedByLater(info, name, Object.entries(change.next)))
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

const applyAccessible = (object: GObject.Object, info: TypeInfo, prev: Props | null, next: Props): void => {
    if (!info.isAccessible) {
        return;
    }

    if (prev === null || changesRewritingProp(info, prev, next)) {
        holdAccessibleProps(object as Gtk.Accessible, next);
    } else {
        holdAccessibleProps(object as Gtk.Accessible, next, (name) => isChangedProp(name, prev, next));
    }
};

const releaseAccessible = (object: GObject.Object, info: TypeInfo, next: Props): void => {
    if (info.isAccessible) {
        releaseAccessibleProps(object as Gtk.Accessible, next);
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

const watchedSignals = (info: TypeInfo, prop: string, { signal }: ControlledProp): [string, string][] => [
    [prop, signal],
    ...rangePropsFor(info, prop).map((bound): [string, string] => [`${prop}:${bound}`, `notify::${kebabCase(bound)}`]),
];

const queueSettle = (node: ElementNode, queue: Set<ElementNode>): void => {
    if (!isUncommitted(node)) {
        queue.add(node);
    }
};

const popoverProps = (node: ElementNode, info: TypeInfo): string[] =>
    node.object instanceof Gtk.Popover ? [VISIBLE_PROP] : [...info.anchoredProps];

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

const isRefusedOpening = (node: ElementNode, value: unknown): boolean =>
    value === true && shownPopovers.get(node)?.isPlaced === false;

const settleAfterCommit = (node: ElementNode, name: string, value: unknown): void => {
    const isSettledAfterEvent = changedControlled.has(node) && isSameNativeValue(node.props[name], value);

    if (!isSettledAfterEvent) {
        queueSettle(node, committedControlled);
    }
};

const watchControlledProps = (node: ElementNode, info: TypeInfo, next: Props, consumed: Set<string>): void => {
    shownPopovers.delete(node);

    for (const [prop, controlled] of Object.entries(info.controlledProps)) {
        consumed.add(prop);

        if (next[prop] === undefined) {
            disconnectHandler(node, refusedHandlerKey(prop));
        } else if (controlled.refusedSignal !== undefined) {
            connectInternalHandlerAfter(node, refusedHandlerKey(prop), controlled.refusedSignal, refuse);
        }

        for (const [name, signal] of watchedSignals(info, prop, controlled)) {
            if (next[prop] === undefined) {
                disconnectHandler(node, controlledHandlerKey(name));
            } else {
                connectInternalHandler(node, controlledHandlerKey(name), signal, () => {
                    queueSettle(node, isApplyingWrite() ? committedControlled : changedControlled);
                    watchPlacement(node, info, prop);
                });

                settleAfterCommit(node, prop, next[prop]);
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

const checkDefaultValues = (typeName: string, info: TypeInfo, props: Props): void => {
    for (const name of Object.keys(info.defaultProps)) {
        const value = props[name];

        if (typeof value === "number" && !Number.isFinite(value)) {
            throw new RangeError(`<${typeName}> cannot take ${String(value)} for ${name}. Pass a finite number.`);
        }
    }
};

const applyConsumedProps = (node: ElementNode, info: TypeInfo, prev: Props, next: Props): Set<string> => {
    const consumed = runBehaviorUpdates(node, info, prev, next);

    if (node.object instanceof Gtk.Widget) {
        updateStyle(node.object, prev, next, node);
        consumed.add("style");
        consumed.add("cssClasses");
    }

    return consumed;
};

const applyElementProps = (node: ElementNode, prev: Props, next: Props, initialized?: Props): void => {
    const info = typeInfoFor(node.typeName);

    if (initialized === undefined) {
        applyHandlers(node, info, prev, next);
        releaseAccessible(node.object, info, next);
    } else {
        markUncommitted(node);
        checkDefaultValues(node.typeName, info, next);
        runInitHooks(node.object, info);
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

const isNamedPage = (object: GObject.Object): object is NamedPage =>
    object instanceof Gtk.StackPage || object instanceof Adw.ViewStackPage || object instanceof Adw.Layout;

const findLayoutNamed = (layout: Adw.Layout, name: string): Adw.Layout | null => {
    const parent = lazyNodeFor(layout)?.parent;
    const view = parent?.kind === PROP_KIND ? parent.parent : parent;

    return view?.kind === ELEMENT_KIND && view.object instanceof Adw.MultiLayoutView
        ? view.object.getLayoutByName(name)
        : null;
};

const findNameHolder = (page: NamedPage, name: unknown): NamedPage | null => {
    if (page instanceof Adw.Layout) {
        const named = typeof name === "string" ? findLayoutNamed(page, name) : null;

        return named === page ? null : named;
    }

    const child = page.getChild();
    const stack = child.getParent();

    if (typeof name !== "string" || !(stack instanceof Gtk.Stack || stack instanceof Adw.ViewStack)) {
        return null;
    }

    const named = stack.getChildByName(name);

    return named === null || named === child ? null : stack.getPage(named);
};

const takePageName = (page: NamedPage, name: unknown): void => {
    const holder = findNameHolder(page, name);

    if (holder !== null) {
        const interim = crypto.randomUUID();
        takenPageNames.set(holder, { name, interim });
        writeValue(holder, PAGE_NAME_PROP, interim);
    }
};

const isHiddenPage = (page: NamedPage): boolean => {
    const node = lazyNodeFor(page);

    return node !== undefined && isBoundaryHidden(node);
};

const restorePageName = (page: NamedPage, name: unknown): void => {
    const holder = findNameHolder(page, name);

    if (holder !== null && isHiddenPage(page)) {
        return;
    }

    takenPageNames.delete(page);

    applyMutation(() => {
        if (holder !== null && isHiddenPage(holder)) {
            takePageName(page, name);
        }

        writeValue(page, PAGE_NAME_PROP, name);
    });
};

const restorePageNames = (): void => {
    for (const [page, { name, interim }] of takenPageNames) {
        if (page.name === interim) {
            restorePageName(page, name);
        } else {
            takenPageNames.delete(page);
        }
    }
};

const forgetTakenName = (object: GObject.Object): void => {
    if (isNamedPage(object)) {
        takenPageNames.delete(object);
    }
};

const applyAdoptedValues = (host: ElementNode, prev: Props, next: Props): Set<string> => {
    const { object } = host;
    const info = typeInfoFor(host.typeName);
    const consumed = runBehaviorUpdates(host, info, prev, next);
    watchControlledProps(host, info, next, consumed);
    host.behaviorProps = consumed;
    host.props = next;

    eachChangedName(prev, next, (name) => {
        if (
            isSkippedValueName(name, info, consumed) ||
            Object.hasOwn(info.defaultProps, name) ||
            isSameNativeValue(prev[name], next[name]) ||
            !isWritableProp(host, info, { name, value: next[name] }, consumed)
        ) {
            return;
        }

        if (name === PAGE_NAME_PROP && isNamedPage(object)) {
            applyPlacement(host, () => {
                takePageName(object, next[name]);
                setOrReset(object, info, name, next[name]);
            });
        } else if (next[name] !== undefined || !isRoutedSlot(host, name)) {
            setOrReset(object, info, name, next[name]);
        }

        if (isRemoved(info, name, next[name])) {
            releaseSetProp(object, info, name, next);
        }
    });

    return consumed;
};

const releaseProps = (node: ElementNode | LazyNode, object: GObject.Object | null): void => {
    const { props, behaviorProps } = node;
    node.props = {};

    if (object === null || !behaviorProps.values().some((name) => isCallback(props[name]))) {
        return;
    }

    const next: Props = pickBy(props, (value) => !isCallback(value));

    applyMutation(() => {
        for (const behavior of typeInfoFor(node.typeName).behaviors) {
            behavior.update?.(object, props, next);
        }
    });
};

const isRestorableProp = (node: ElementNode, info: TypeInfo, name: string, value: unknown): boolean =>
    value !== undefined &&
    !(value === null && info.selfFilledProps.has(name)) &&
    waitingNames.get(node) !== name &&
    !isPastSetup(node.object, info, name) &&
    isReadableProperty(info, name) &&
    info.construct.has(name) &&
    !info.shorthandProps.has(name) &&
    !isSkippedValueName(name, info, node.behaviorProps) &&
    !Array.isArray(value);

const routedExclusiveProps = (node: ElementNode, info: TypeInfo): [string, unknown][] =>
    [...node.placements]
        .filter(([slot, entries]) => info.exclusiveProps.has(slot) && entries.length > 0)
        .map(([slot, entries]) => [slot, entries.at(-1)?.object]);

const restorableProps = (node: ElementNode): [string, unknown][] => {
    const info = typeInfoFor(node.typeName);

    return [...routedExclusiveProps(node, info), ...Object.entries(node.props)]
        .filter(([name, value]) => isRestorableProp(node, info, name, value))
        .filter(([name], _index, entries) => !isReplacedByLater(info, name, entries));
};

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

const commitElement = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);
    markCommitted(node);
    commitSignals(node);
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

const flushDependentProps = (): void => {
    for (const node of insertedElements) {
        runCommitWork(node, restoreDependentProps);
    }

    drain(dependentPropsDirty, (node) => {
        runCommitWork(node, restoreDependentProps);
    });
};

const flushDefaultProps = (): void => {
    drain(insertedElements, (node) => {
        runCommitWork(node, writeDefaultProps);
    });
};

const reachableValue = (object: GObject.Object, value: unknown, { range }: ControlledProp): unknown => {
    if (range === undefined) {
        return value;
    }

    const [min, max, length] = range;
    const lowest = Number(Reflect.get(object, min));
    const highest = Number(Reflect.get(object, max)) - (length === undefined ? 0 : Number(Reflect.get(object, length)));

    return Math.max(Math.min(Number(value), highest), lowest);
};

const controlledValues = (node: ElementNode, info: TypeInfo): [string, unknown][] =>
    Object.entries(info.controlledProps)
        .filter(([name]) => node.props[name] !== undefined)
        .map(([name, controlled]): [string, unknown] => [
            name,
            reachableValue(node.object, node.props[name], controlled),
        ]);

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

    applyWrite(VISIBLE_PROP, () => {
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

        applyWrite(VISIBLE_PROP, () => {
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

const elementsBelow = (node: AnyNode): ElementNode[] =>
    childNodes(node).flatMap((child) => {
        if (isBoundaryHidden(child)) {
            return [];
        }

        return child.kind === ELEMENT_KIND ? [child, ...elementsBelow(child)] : elementsBelow(child);
    });

const hidesThroughVisible = (node: ElementNode): boolean => hasProperty(typeInfoFor(node.typeName), VISIBLE_PROP);

const getPageContent = ({ object, parent }: ElementNode): Gtk.Widget | null =>
    object instanceof Gtk.Widget && parent !== null && isPageNode(parent) && !parent.isParentOwned ? object : null;

const hideSubtreeForActivity = (node: ElementNode): void => {
    const content = getPageContent(node);
    const { anchoredProps } = typeInfoFor(node.typeName);
    hideForActivity(node, content === null ? [VISIBLE_PROP, ...anchoredProps] : [...anchoredProps]);

    if (content !== null) {
        applyWrite(VISIBLE_PROP, () => {
            hidePageContent(content);
        });
    }

    for (const element of elementsBelow(node)) {
        const names = popoverProps(element, typeInfoFor(element.typeName));

        if (names.length > 0) {
            hideForActivity(element, names);
        }
    }
};

const revealSubtreeForActivity = (node: ElementNode): void => {
    const content = getPageContent(node);

    if (content !== null) {
        applyWrite(VISIBLE_PROP, () => {
            showPageContent(content);
        });
    }

    for (const element of [node, ...elementsBelow(node)]) {
        revealForActivity(element);
    }
};

const applyActivityVisibility = (node: ElementNode, isHidden: boolean): void => {
    if (isHidden) {
        hideSubtreeForActivity(node);
    } else {
        revealSubtreeForActivity(node);
    }
};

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

const canUserChange = (node: ElementNode, { enabledBy = [] }: ControlledProp): boolean => {
    const widget = editingWidget(node);
    const names = [enabledBy].flat();

    return (
        widget !== null &&
        widget.isSensitive() &&
        (names.length === 0 || names.some((name) => Reflect.get(widget, name) !== false))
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

const finishOpening = (node: ElementNode, widget: Gtk.Widget, name: string, opening: Opening): void => {
    if (pendingOpenings.get(node) !== opening) {
        return;
    }

    pendingOpenings.delete(node);

    if (isOpeningWanted(node, name, opening)) {
        if (opening.isQuiet) {
            applyWrite(VISIBLE_PROP, () => {
                writeValue(widget, name, true);
            });
        } else {
            writeValue(widget, name, true);
        }
    }

    committedControlled.add(node);
    flushControlledProps();
};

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
            finishOpening(node, widget, name, opening);
        });
    });
};

const writeDefaultProp = (node: ElementNode, info: TypeInfo, name: string, prop: string): void => {
    const { object, props } = node;
    const value = props[name];

    if (
        value === undefined ||
        props[prop] !== undefined ||
        node.behaviorProps.has(name) ||
        showsMountingWindow(node, prop, value)
    ) {
        return;
    }

    if (info.anchoredProps.has(prop) && value === true && object instanceof Gtk.Widget) {
        if (!recordWhileHidden(object, prop, true)) {
            writeOnScreen(node, object, prop, { isQuiet: true, isUncontrolled: true });
        }
    } else if (refersToMissingChild(node, info, prop, value)) {
        keepWaiting(node, prop);
    } else {
        writeInitialValue(node, prop, value);
    }
};

const writeDefaultProps = (node: ElementNode): void => {
    const info = typeInfoFor(node.typeName);

    if (hasGivenProp(info.defaultProps, node.props)) {
        applyMutation(() => {
            for (const [name, prop] of Object.entries(info.defaultProps)) {
                writeDefaultProp(node, info, name, prop);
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

const applyAdoptedProps = (node: LazyNode, prev: Props, next: Props): void => {
    const host = node.propertyHost;

    if (host === null) {
        return;
    }

    const info = typeInfoFor(node.typeName);
    applyHandlers(host, info, prev, next);
    releaseAccessible(host.object, info, next);
    node.behaviorProps = applyAdoptedValues(host, prev, next);
    applyAccessible(host.object, info, prev, next);
};

const adoptProps = (node: LazyNode): void => {
    const host = node.propertyHost;

    if (host === null) {
        return;
    }

    const info = typeInfoFor(node.typeName);
    checkDefaultValues(node.typeName, info, node.props);
    runInitHooks(host.object, info);
    node.behaviorProps = applyAdoptedValues(host, {}, node.props);
    writeDefaultProps(host);
    applyAccessible(host.object, info, null, node.props);
    applyHandlers(host, info, {}, node.props);
};

const showMountedWindow = (node: ElementNode): void => {
    writeValue(node.object, VISIBLE_PROP, true);
};

const flushWindows = (): void => {
    drain(mountingWindows, (node) => {
        runCommitWork(node, showMountedWindow);
    });
};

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

const keepAnimatedProps = (current: Props, prev: Props, next: Props): Props => {
    if (current === prev) {
        return next;
    }

    const kept = Object.entries(current).filter(([name]) => Object.is(prev[name], next[name]));

    return { ...next, ...Object.fromEntries(kept) };
};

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

const hasControlledChanges = (): boolean => changedControlled.size > 0;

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
    isChoice,
    restoreControlledProps,
    placeDependingProps,
    placeLayoutManager,
    releaseHandovers,
    forgetTakenName,
    flushWaitingNames,
    restorePageNames,
    returningProps,
    leaveHeldValues,
    releaseProps,
    writeNamedChild,
    writeProperty,
    yieldNames,
    applyElementProps,
    rewriteProps,
    applyAdoptedProps,
    adoptProps,
    isReplacedByChild,
    keepsSetupValue,
    didRefusePropChange,
    findConstructOnlyChange,
    refusePropChange,
    canPlaceElement,
    isEmptyNode,
    refuseUnknownLazyProps,
    refuseUnsupportedProp,
};
