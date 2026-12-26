import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, getInstanceType, typeFromName, typeIsA, typeName } from "@gtkx/runtime";
import { getObjectProperty, peekTypeClass, propertyValueType, refusesNullWrite } from "@gtkx/runtime/internal";
import { createLogger, drain, type Logger } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type { DetachInfo, ElementBehavior, Props } from "./registry.js";
import { getTypeName } from "../utils/dismissal.js";
import { recordSvgWidget } from "../utils/svg-playback.js";
import {
    applyAdoptedProps,
    discardAccessible,
    hidesThroughVisible,
    isReplacedByChild,
    keepsSetupValue,
    placeDependingProps,
    propChangeError,
    queueCommittedHooks,
    refuseUnsupportedProp,
    returningProps,
    writeNamedChild,
    writeProperty,
    yieldNames,
} from "./apply-props.js";
import {
    appendsChildren,
    attachesOnCommit,
    claimingSlot,
    holdsOneChild,
    keepsChildren,
    replacedPropsFor,
    type SlotMoveInfo,
    slotAccepting,
    slotAcceptsType,
    slotChildTypeNames,
    valuePropFor,
} from "./behaviors.js";
import { getFiber, keepPlacementError, runCommitWork, runPropWrite, setFiber } from "./commit-errors.js";
import { keepingFocus } from "./focus.js";
import { keepingMenuPlace } from "./menu-places.js";
import { getPropertyName, isKnownProp, propertyNameFor, typeInfoFor } from "./metadata.js";
import {
    DEFAULT_SLOT,
    createElementNode,
    ELEMENT_KIND,
    type ElementNode,
    hidesThroughChildren,
    isBoundaryHidden,
    isLayoutChildNode,
    isPageNode,
    isUncommitted,
    LAZY_KIND,
    type LazyNode,
    lazyTarget,
    leafElement,
    markCommitted,
    type PlaceableNode,
    type PlacedChild,
} from "./node.js";
import { isActivityHidden } from "./on-screen.js";
import { applyPlacement, applyWrite, disconnectAllHandlers } from "./signals.js";
import { markTextDirty } from "./text.js";

type AttachContext = { parent: ElementNode; entry: PlacedChild; index: number };

const pendingAdoptions: Set<LazyNode> = new Set();
const pendingLayoutChildren: Map<PlacedChild, ElementNode> = new Map();
const pendingAncestorChecks: Map<PlacedChild, ElementNode> = new Map();
const mountedParentOwned: WeakSet<LazyNode> = new WeakSet();
const committedParentOwned: Set<LazyNode> = new Set();
const constructedSlots: WeakMap<ElementNode, Props> = new WeakMap();
const uncommittedLazyProps: WeakMap<LazyNode, PlacedChild> = new WeakMap();
const uncommittedAttaches: WeakMap<ElementNode, Map<PlacedChild, ElementBehavior>> = new WeakMap();
const pendingSlotChecks: Set<ElementNode | LazyNode> = new Set();
const droppingNodes: WeakMap<GObject.Object, WeakRef<ElementNode | LazyNode>> = new WeakMap();
const pendingReattaches: Map<ElementNode, Map<string, PlaceableNode>> = new Map();
const pendingSlotClears: Map<ElementNode, Set<string>> = new Map();
const placedEntries: WeakMap<PlaceableNode, PlacedChild> = new WeakMap();
const adoptingNodes: WeakMap<GObject.Object, LazyNode> = new WeakMap();
const log: Logger = createLogger("react");
let attachCount = 0;

const createEntry = (slot: string, node: PlaceableNode): PlacedChild | null => {
    const leaf = leafElement(node);

    if (leaf === null) {
        return null;
    }

    return {
        node,
        object: leaf.object,
        typeName: leaf.typeName,
        adopted: null,
        slot,
        behavior: null,
        attachOrder: 0,
    };
};

const isHeldBy =
    (behavior: ElementBehavior | null) =>
    (entry: PlacedChild): boolean =>
        entry.behavior === behavior;

/** How many of the entries before position `index` `behavior` holds. */
const countHeldBefore = (entries: readonly PlacedChild[], index: number, behavior: ElementBehavior | null): number => {
    let count = 0;

    for (let position = 0; position < index; position += 1) {
        if (entries[position]?.behavior === behavior) {
            count += 1;
        }
    }

    return count;
};

/** The object of the nearest entry before position `index` that `behavior` holds. */
const findPrecedingHeld = (
    entries: readonly PlacedChild[],
    index: number,
    behavior: ElementBehavior,
): GObject.Object | null => {
    for (let position = index - 1; position >= 0; position -= 1) {
        const entry = entries[position];

        if (entry?.behavior === behavior) {
            return entry.object;
        }
    }

    return null;
};

/**
 * What `behavior` sees placing `entry`, at position `index` of its slot: the positions, sibling and children count only
 * the children it holds there, because a slot such as a box's `children` also holds children another behavior places,
 * such as popovers.
 */
const placeInfo = (
    parent: ElementNode,
    entry: PlacedChild,
    index: number,
    behavior: ElementBehavior,
    previous: number = index,
): SlotMoveInfo => {
    const entries = parent.placements.get(entry.slot) ?? [];

    return {
        slot: entry.slot,
        get index() {
            return countHeldBefore(entries, index, behavior);
        },
        get previousIndex() {
            return countHeldBefore(entries.toSpliced(index, 1), previous, behavior);
        },
        sibling: findPrecedingHeld(entries, index, behavior),
        adopted: entry.adopted,
        props: entry.node.props,
        typeName: entry.node.typeName,
        get children() {
            return entries
                .filter((child) => child === entry || child.behavior === behavior)
                .map((child) => child.object);
        },
    };
};

const getLayoutChildType = (manager: Gtk.LayoutManager): bigint =>
    (peekTypeClass(getInstanceType(manager), Gtk.LayoutManager) as Gtk.LayoutManagerClass).layoutChildType;

/**
 * Whether `manager` makes layout children, through the layout child type of its class, as the GTK inspector checks, or
 * through its own `vfuncCreateLayoutChild`.
 */
const makesLayoutChildren = (manager: Gtk.LayoutManager): boolean =>
    typeName(getLayoutChildType(manager)) !== null ||
    Reflect.get(manager, "vfuncCreateLayoutChild") !==
        Reflect.get(Gtk.LayoutManager.prototype, "vfuncCreateLayoutChild");

const layoutChildError = (parent: ElementNode, node: LazyNode, reason: string): Error =>
    new Error(
        `<${node.typeName}> cannot be a child of <${parent.typeName}>: ${reason}; it needs a parent whose layout ` +
            `manager makes ${node.typeName} layout children.`,
    );

/**
 * Throws `error`, which describes an element its library does not support where it is placed, under
 * `future.v3ChildPlacementErrors`, and logs it as a warning in development otherwise.
 */
const reportUnsupportedPlacement = (error: Error): void => {
    if (future.v3ChildPlacementErrors) {
        throw error;
    }

    if (process.env.NODE_ENV !== "production") {
        log.warn(`${error.message} GTKX 3 will throw here; set future.v3ChildPlacementErrors to throw now.`);
    }
};

/**
 * The layout child that the layout manager of the widget's parent keeps for it, whichever container placed it, as
 * GtkBuilder's `<layout>` element finds it, or the error for `node`, the layout child element of `child` among the
 * children of `parent`, when that layout manager makes no layout child of its type.
 */
const findLayoutChild = (parent: ElementNode, node: LazyNode, child: GObject.Object): Gtk.LayoutChild | Error => {
    const widget = child instanceof Gtk.Widget ? child : null;
    const manager = widget?.getParent()?.getLayoutManager() ?? null;

    if (widget === null || manager === null) {
        return layoutChildError(parent, node, `<${parent.typeName}> has no layout manager`);
    }

    const managerName = getTypeName(manager);

    if (!makesLayoutChildren(manager)) {
        return layoutChildError(parent, node, `its layout manager, ${managerName}, makes no layout children`);
    }

    const layoutChild = manager.getLayoutChild(widget);

    if (!typeIsA(getInstanceType(layoutChild), typeFromName(node.typeName))) {
        const made = getTypeName(layoutChild);

        return layoutChildError(parent, node, `its layout manager, ${managerName}, makes ${made} layout children`);
    }

    return layoutChild;
};

/**
 * The layout child that the layout manager of the widget's parent keeps for it, whichever container placed it, as
 * GtkBuilder's `<layout>` element finds it, or `null` when that layout manager makes no layout children.
 */
const getLayoutChild = (child: GObject.Object): Gtk.LayoutChild | null => {
    if (!(child instanceof Gtk.Widget)) {
        return null;
    }

    const manager = child.getParent()?.getLayoutManager() ?? null;

    return manager !== null && makesLayoutChildren(manager) ? manager.getLayoutChild(child) : null;
};

/**
 * Sets the layout child of `entry` that the layout manager of its widget's parent keeps. When that manager makes no
 * layout child of the element's type, {@link flushLayoutChildren} looks again at the end of the commit, which may give
 * the parent a new layout manager, and `entry` keeps no layout child under `future.v3ChildPlacementErrors`.
 */
const adoptLayoutChild = (parent: ElementNode, entry: PlacedChild, node: LazyNode): void => {
    const found = findLayoutChild(parent, node, entry.object);

    if (!(found instanceof Error)) {
        entry.adopted = found;

        return;
    }

    pendingLayoutChildren.set(entry, parent);
    entry.adopted = future.v3ChildPlacementErrors ? null : getLayoutChild(entry.object);
};

const adoptedFrom = (parent: ElementNode, entry: PlacedChild, behavior: ElementBehavior, claim: unknown): void => {
    if (isLayoutChildNode(entry.node)) {
        adoptLayoutChild(parent, entry, entry.node);

        return;
    }

    if (behavior.resolve !== undefined) {
        entry.adopted = behavior.resolve(parent.object, entry.object);

        return;
    }

    entry.adopted = claim instanceof GObject.Object ? claim : null;
};

const applyLazyProps = (entry: PlacedChild): void => {
    if (entry.node.kind !== LAZY_KIND || entry.adopted === null) {
        return;
    }

    if (isUncommitted(entry.node)) {
        uncommittedLazyProps.set(entry.node, entry);

        return;
    }

    replaceAdopted(entry.node, entry.adopted);
    applyAdoptedProps(entry.node, entry.adopted, {}, entry.node.props, true);
    notifyAdoption(entry.node);
};

const replaceAdopted = (node: LazyNode, object: GObject.Object | null): void => {
    if (node.adopted === object) {
        return;
    }

    if (node.adopted !== null) {
        disconnectAllHandlers(lazyTarget(node, node.adopted));
    }

    if (node.propertyHost !== null) {
        teardownPlacements(node.propertyHost, false);
        discardAccessible(node.propertyHost);
    }

    node.adopted = object;

    if (object !== null) {
        adoptingNodes.set(object, node);
    }

    node.propertyHost = object === null ? null : createElementNode(node.typeName, object, node.dispatch, null);

    if (node.propertyHost === null) {
        return;
    }

    setFiber(node.propertyHost, getFiber(node));

    for (const prop of node.propChildren) {
        for (const child of prop.children) {
            placeChild(node.propertyHost, prop.slot, child, null);
        }
    }

    if (!node.isParentOwned) {
        return;
    }

    for (const child of node.children) {
        placeChild(node.propertyHost, DEFAULT_SLOT, child, null);
    }
};

/** The lazy node that adopted `object`, such as a page a container created, if one did. */
const lazyNodeFor = (object: GObject.Object): LazyNode | undefined => adoptingNodes.get(object);

const notifyAdoption = (node: LazyNode): void => {
    if (node.adoptionListeners.size > 0) {
        pendingAdoptions.add(node);
    }
};

/**
 * Moves the layout child elements among the children of `parent` to the layout children that its layout manager keeps
 * now, after its layout manager changed.
 */
const readoptLayoutChildren = (parent: ElementNode): void => {
    for (const entries of parent.placements.values()) {
        for (const entry of entries) {
            if (!isLayoutChildNode(entry.node)) {
                continue;
            }

            adoptLayoutChild(parent, entry, entry.node);

            if (entry.adopted === null) {
                replaceAdopted(entry.node, null);
                notifyAdoption(entry.node);
            } else {
                applyLazyProps(entry);
            }
        }
    }
};

/**
 * Reports, at the end of the commit, each layout child element whose parent's layout manager still makes no layout
 * child of its type, as when the element was placed.
 */
const flushLayoutChildren = (): void => {
    for (const [entry, parent] of pendingLayoutChildren) {
        pendingLayoutChildren.delete(entry);
        const { node } = entry;

        if (placedEntries.get(node) === entry && isLayoutChildNode(node) && !isUncommitted(node)) {
            runCommitWork(node, () => {
                const found = findLayoutChild(parent, node, entry.object);

                if (found instanceof Error) {
                    reportUnsupportedPlacement(found);
                }
            });
        }
    }
};

const flushAdoptions = (): void => {
    drain(pendingAdoptions, (node) => {
        runCommitWork(node, () => {
            for (const notify of node.adoptionListeners) {
                notify();
            }
        });
    });
};

const isShownWidget = ({ object }: Pick<PlacedChild, "object">): boolean =>
    object instanceof Gtk.Widget && object.getVisible() && !isActivityHidden(object);

const singleChildGroups = (entries: readonly PlacedChild[]): PlacedChild[][] => {
    const groups: Map<ElementBehavior | null, PlacedChild[]> = new Map();

    for (const entry of entries) {
        if (entry.behavior === null || holdsOneChild(entry.behavior)) {
            groups.getOrInsertComputed(entry.behavior, () => []).push(entry);
        }
    }

    return [...groups.values()];
};

const WRAP_ADVICE = "Wrap them in a container such as <GtkBox>";

const droppedChildAdvice = (parent: ElementNode, slot: string, dropped: readonly PlacedChild[]): string => {
    const behavior = dropped[0]?.behavior ?? null;
    const wraps = behavior === null || slotAcceptsType(behavior, getClassType(Gtk.Box));
    const props = [
        ...new Set(
            dropped.flatMap((entry) =>
                slotsAccepting(parent, entry.object)
                    .filter((name) => name !== slot && name !== DEFAULT_SLOT)
                    .map((name) => `${name}={<${entry.typeName} />}`),
            ),
        ),
    ];
    const passAdvice =
        props.length === 0 ? "the props that show them." : `the props that show them: ${props.join(" or ")}.`;

    return wraps ? `${WRAP_ADVICE}, or pass the others through ${passAdvice}` : `Pass the others through ${passAdvice}`;
};

/** Warns when `node`, which holds only the last of `children` in `slot`, was given a visible one before it. */
const warnDroppedChildren = <T extends Pick<PlacedChild, "object" | "typeName">>(
    node: ElementNode | LazyNode,
    slot: string,
    children: readonly T[],
    advise: (dropped: readonly T[]) => string,
): void => {
    const last = children.at(-1);
    const earlier = children.slice(0, -1);
    const dropped = earlier.filter(isShownWidget);

    for (const { object } of earlier) {
        droppingNodes.set(object, new WeakRef(node));
    }

    if (last !== undefined && dropped.length > 0) {
        const place = slot === DEFAULT_SLOT ? "as its child" : `in ${slot}`;
        const outcome = isShownWidget(last) ? "is shown" : "is placed, and it is hidden";
        log.warn(
            `<${node.typeName}> shows one widget ${place} but was given ${String(children.length)}; ` +
                `only the last, <${last.typeName}>, ${outcome}. ${advise(dropped)}`,
        );
    }
};

const checkSlots = (parent: ElementNode): void => {
    for (const [slot, entries] of parent.placements) {
        for (const group of singleChildGroups(entries)) {
            warnDroppedChildren(parent, slot, group, (dropped) => droppedChildAdvice(parent, slot, dropped));
        }
    }
};

const checkLazyChildren = (node: LazyNode): void => {
    const leaves = node.children.map(leafElement).filter((leaf) => leaf !== null);

    warnDroppedChildren(node, DEFAULT_SLOT, leaves, () => `${WRAP_ADVICE}, or give each its own <${node.typeName}>.`);
};

/**
 * Checks in development, at the end of the commit, whether `node` drops a visible child, unless React has yet to commit
 * `node`.
 */
const queueSlotCheck = (node: ElementNode | LazyNode): void => {
    if (process.env.NODE_ENV !== "production" && !isUncommitted(node)) {
        pendingSlotChecks.add(node);
    }
};

/** Checks again, once an update shows `object`, the node that the last check found to drop it. */
const queueDroppedCheck = (object: GObject.Object): void => {
    const node = droppingNodes.get(object)?.deref();

    if (node !== undefined) {
        queueSlotCheck(node);
    }
};

const flushSlotChecks = (): void => {
    drain(pendingSlotChecks, (node) => {
        if (node.kind === LAZY_KIND) {
            checkLazyChildren(node);
        } else {
            checkSlots(node);
        }
    });
};

/**
 * Applies the props and handlers of `node`, a lazy node React commits for the first time, to the object its parent
 * created for it, and places the children of its routed props on that object, so a render React abandons leaves the
 * object alone.
 */
const commitLazy = (node: LazyNode): void => {
    markCommitted(node);
    queueSlotCheck(node);
    const entry = uncommittedLazyProps.get(node);

    if (entry !== undefined) {
        uncommittedLazyProps.delete(node);
        applyLazyProps(entry);
    }
};

const wireBufferView = (node: PlaceableNode, parent: ElementNode): void => {
    if (!(node.kind === ELEMENT_KIND && node.contentKind === "buffer" && parent.object instanceof Gtk.TextView)) {
        return;
    }

    node.bufferView = parent.object;

    if (node.content.length > 0) {
        markTextDirty(node);
    }
};

const wireBufferEditable = (node: PlaceableNode, parent: ElementNode): void => {
    if (node.kind === ELEMENT_KIND && node.object instanceof Gtk.EntryBuffer && parent.object instanceof Gtk.Editable) {
        node.bufferEditable = parent.object;
    }
};

const writeSlot = (parent: ElementNode, slot: string, value: GObject.Object | null): void => {
    const info = typeInfoFor(parent.typeName);

    if (isReplacedByChild(parent, info, slot) || keepsSetupValue(parent.object, info, slot, value)) {
        return;
    }

    const write = (): void => {
        applyWrite(slot, () => {
            runPropWrite(parent.object, slot, value, () => {
                keepingMenuPlace(parent.object, slot, () => {
                    writeProperty(parent.object, slot, value);
                });
            });
        });
    };

    placeDependingProps(parent, write, returningProps(info, slot, value));
};

/**
 * Sets each object prop that the commit removed an element from, and placed no element in since, to the object of the
 * last element it still holds, or null. A prop whose element React replaces is thereby written once, with the new
 * object. A prop whose write refuses null, or that keeps its value when removed, keeps its object when no element is
 * left.
 */
const flushSlotClears = (): void => {
    for (const [parent, slots] of pendingSlotClears) {
        pendingSlotClears.delete(parent);
        const { unresettableProps } = typeInfoFor(parent.typeName);

        for (const slot of slots) {
            const object = parent.placements.get(slot)?.at(-1)?.object ?? null;

            if (object !== null || !(unresettableProps.has(slot) || refusesNullWrite(parent.object, slot))) {
                runCommitWork(parent, () => {
                    applyPlacement(parent, () => {
                        writeSlot(parent, slot, object);
                    });
                });
            }
        }
    }
};

/**
 * Records the objects of routed prop children that `parent` received at construction, keyed by
 * prop, so placing those children into their construct-only slots afterwards writes nothing.
 */
const recordConstructedSlots = (parent: ElementNode, objects: Props): void => {
    if (Object.keys(objects).length > 0) {
        constructedSlots.set(parent, objects);
    }
};

const isConstructOnlySlot = (parent: ElementNode, slot: string): boolean => {
    const { constructOnly, createProps } = typeInfoFor(parent.typeName);

    return constructOnly.has(slot) || createProps.has(slot);
};

const assertConstructedWith = (parent: ElementNode, entry: PlacedChild): void => {
    if (constructedSlots.get(parent)?.[entry.slot] !== entry.object) {
        throw propChangeError(parent.typeName, entry.slot);
    }
};

const setObjectSlot = (parent: ElementNode, entry: PlacedChild): void => {
    if (isConstructOnlySlot(parent, entry.slot)) {
        assertConstructedWith(parent, entry);
    } else {
        pendingSlotClears.get(parent)?.delete(entry.slot);
        writeSlot(parent, entry.slot, entry.object);
    }

    entry.behavior = null;
};

const isOfType = (widget: Gtk.Widget | null, names: Set<string>): boolean =>
    widget !== null && names.values().some((name) => typeIsA(getInstanceType(widget), typeFromName(name)));

const hasAncestorOfType = (object: GObject.Object, names: Set<string>): boolean =>
    object instanceof Gtk.Widget && names.values().some((name) => object.getAncestor(typeFromName(name)) !== null);

const placementError = (
    parent: ElementNode,
    entry: Pick<PlacedChild, "slot">,
    element: string,
    reason: string,
): Error => {
    const placement =
        entry.slot === DEFAULT_SLOT
            ? `cannot be a child of <${parent.typeName}>`
            : `cannot be passed as ${entry.slot} of <${parent.typeName}>`;

    return new Error(`<${element}> ${placement}: ${reason}.`);
};

const parentTypesError = (parent: ElementNode, entry: PlacedChild, types: Set<string>): Error =>
    placementError(
        parent,
        entry,
        entry.typeName,
        `its library supports it only as the child of a ${[...types].join(" or ")}, or of a widget that places it in one`,
    );

/**
 * Whether the slot `entry` fills in `parent` takes any widget: a slot whose child type a widget satisfies, children that
 * no slot claims, or a prop whose property holds a `GtkWidget`. A slot of a narrower type, such as an application's
 * windows, a prop of a narrower or wider type, such as `transientFor` or `GObject.Object`, and a setter with no property
 * only refer to what they take.
 */
const takesAnyWidget = (parent: ElementNode, entry: Pick<PlacedChild, "slot" | "object">): boolean => {
    const widgetType = getClassType(Gtk.Widget);
    const claiming = claimingSlot(typeInfoFor(parent.typeName).behaviors, entry.slot, parent.object, entry.object);

    if (claiming !== undefined) {
        return slotAcceptsType(claiming, widgetType);
    }

    const property = getPropertyName(parent.object, entry.slot);

    return (
        entry.slot === DEFAULT_SLOT ||
        (property !== undefined && propertyValueType(getInstanceType(parent.object), property) === widgetType)
    );
};

/**
 * Throws when `entry` holds a widget that its library shows only when it presents it, such as a window or a dialog,
 * and `parent` would place it in a slot that takes any widget: the library crashes the process or logs criticals when
 * the widget has a parent.
 */
const refusePresentedChild = (parent: ElementNode, entry: Pick<PlacedChild, "slot" | "object" | "typeName">): void => {
    if (typeInfoFor(entry.typeName).isPresented && takesAnyWidget(parent, entry)) {
        const reason =
            "its library shows it only when it presents it, never inside another widget. Render its component from " +
            "@gtkx/jsx, or the one createElementComponent creates for a registered class, which presents it";

        throw placementError(parent, entry, entry.typeName, reason);
    }
};

/**
 * Throws when the widget of `entry`, which `parent` has placed, has a parent its library does not support it in.
 * Reports it when its library expects a parent of another type, and queues it for {@link flushAncestorChecks} when its
 * library expects an ancestor of a type: the widgets above it may not be placed yet.
 */
const refuseUnsupportedParent = (parent: ElementNode, entry: PlacedChild): void => {
    const { requiredParents, expectedParents, expectedAncestors } = typeInfoFor(entry.typeName);
    const getWidgetParent = () => (entry.object instanceof Gtk.Widget ? entry.object.getParent() : null);

    if (requiredParents.size > 0 && !isOfType(getWidgetParent(), requiredParents)) {
        throw parentTypesError(parent, entry, requiredParents);
    }

    if (expectedParents.size > 0 && !isOfType(getWidgetParent(), expectedParents)) {
        reportUnsupportedPlacement(parentTypesError(parent, entry, expectedParents));
    }

    if (expectedAncestors.size > 0) {
        pendingAncestorChecks.set(entry, parent);
    }
};

/** Reports `entry` when it is a page element and `parent`, which has placed it, created no page of its type for it. */
const refuseMissingPage = (parent: ElementNode, entry: PlacedChild): void => {
    const { node, adopted } = entry;

    if (isPageNode(node) && (adopted === null || !typeIsA(getInstanceType(adopted), typeFromName(node.typeName)))) {
        const reason =
            `it configures the ${node.typeName} that its container creates for its child, and ` +
            `<${parent.typeName}> creates no ${node.typeName}`;

        reportUnsupportedPlacement(placementError(parent, entry, node.typeName, reason));
    }
};

/**
 * Reports, at the end of the commit, once the widgets above each placed widget exist, each one with no ancestor of a
 * type its library expects.
 */
const flushAncestorChecks = (): void => {
    for (const [entry, parent] of pendingAncestorChecks) {
        pendingAncestorChecks.delete(entry);
        const { node } = entry;
        const { expectedAncestors } = typeInfoFor(entry.typeName);

        if (
            placedEntries.get(node) === entry &&
            !isUncommitted(node) &&
            !hasAncestorOfType(entry.object, expectedAncestors)
        ) {
            runCommitWork(node, () => {
                const reason = `its library supports it only inside a ${[...expectedAncestors].join(" or ")}`;

                reportUnsupportedPlacement(placementError(parent, entry, entry.typeName, reason));
            });
        }
    }
};

const didAttach = (ctx: AttachContext, behavior: ElementBehavior): boolean => {
    const attach = behavior.attach;

    if (attach === undefined) {
        return false;
    }

    const claim = attach(ctx.parent.object, ctx.entry.object, placeInfo(ctx.parent, ctx.entry, ctx.index, behavior));

    if (claim === undefined) {
        return false;
    }

    ctx.entry.behavior = behavior;
    adoptedFrom(ctx.parent, ctx.entry, behavior, claim);
    refuseUnsupportedParent(ctx.parent, ctx.entry);

    return true;
};

/**
 * The props of `parent` that show a widget and take `child`, leaving out those it omits, such as the one its
 * `children` fill.
 */
const showingPropsAccepting = (parent: ElementNode, child: GObject.Object): string[] => {
    const info = typeInfoFor(parent.typeName);
    const parentType = getInstanceType(parent.object);
    const childType = getInstanceType(child);

    return [...info.showingProps].filter((name) => {
        const property = propertyNameFor(info, name);

        return (
            property !== undefined &&
            !info.omittedProps.has(name) &&
            typeIsA(childType, propertyValueType(parentType, property))
        );
    });
};

const slotsAccepting = (parent: ElementNode, child: GObject.Object): string[] => {
    const { behaviors, unsupportedProps } = typeInfoFor(parent.typeName);
    const slots = behaviors.flatMap((behavior) => slotAccepting(behavior, parent.object, child) ?? []);

    return [...new Set([...slots, ...showingPropsAccepting(parent, child)])].filter(
        (name) => !unsupportedProps.has(name),
    );
};

const refusedSlotReason = (parent: ElementNode, slot: string): string => {
    const { behaviors } = typeInfoFor(parent.typeName);
    const accepted = slotChildTypeNames(behaviors, slot);

    if (accepted.length > 0) {
        return `<${parent.typeName}> takes only ${accepted.join(" or ")} elements as ${slot}.`;
    }

    if (behaviors.some((behavior) => valuePropFor(behavior) === slot)) {
        return `<${parent.typeName}> takes a value as ${slot}, such as the object in an element's ref, not an element.`;
    }

    return typeof Reflect.get(parent.object, slot) === "function"
        ? `it is a method of <${parent.typeName}>, not a prop.`
        : `<${parent.typeName}> has no property ${slot}, and no attach hook of its element behaviors claims it.`;
};

const unclaimedChildError = (parent: ElementNode, entry: PlacedChild): Error => {
    const parentTag = `<${parent.typeName}>`;
    const childTag = `<${entry.typeName}>`;
    const slots = slotsAccepting(parent, entry.object).filter((name) => name !== entry.slot);
    const props = slots.filter((name) => name !== DEFAULT_SLOT).map((name) => `${name}={<${entry.typeName} />}`);
    const asChild = slots.includes(DEFAULT_SLOT) ? `as a child of ${parentTag}` : null;
    const placement =
        entry.slot === DEFAULT_SLOT
            ? `${childTag} cannot be a child of ${parentTag}.`
            : `${childTag} cannot be passed as ${entry.slot}: ${refusedSlotReason(parent, entry.slot)}`;

    if (props.length > 0) {
        const target = asChild === null ? "as a prop" : `${asChild} or as a prop`;

        return new Error(`${placement} Pass it ${target} instead: ${props.join(" or ")}.`);
    }

    if (asChild !== null) {
        return new Error(`${placement} Pass it ${asChild} instead.`);
    }

    const use = entry.object instanceof Gtk.Widget ? "shows" : "takes";
    const custom =
        entry.slot === DEFAULT_SLOT
            ? "if it belongs among its children"
            : `that places it when info.slot is "${entry.slot}", if that is a custom prop`;

    return new Error(
        `${placement} Pass it to the ` +
            `${parentTag} prop that ${use} it, if there is one, portal it to rootElement with createPortal ` +
            `if it does not belong inside ${parentTag}, or register an attach behavior for ` +
            `${parentTag} with defineElements from "@gtkx/react/config" ${custom}.`,
    );
};

const unsupportedChildError = (parent: ElementNode, entry: PlacedChild): Error =>
    new Error(
        `<${entry.typeName}> cannot be a child of <${parent.typeName}>: <${parent.typeName}> builds its own content, ` +
            "and its library crashes the process or logs criticals when it is given a child.",
    );

const runAttach = (parent: ElementNode, entry: PlacedChild, index: number): void => {
    const ctx: AttachContext = { parent, entry, index };
    const info = typeInfoFor(parent.typeName);
    const { behaviors } = info;

    if (entry.slot === DEFAULT_SLOT && info.unsupportedProps.has(entry.slot)) {
        throw unsupportedChildError(parent, entry);
    }

    refuseUnsupportedProp(parent.typeName, info, entry.slot);

    refusePresentedChild(parent, entry);

    for (const behavior of behaviors) {
        const claiming =
            slotAccepting(behavior, parent.object, entry.object) === entry.slot
                ? claimingSlot(behaviors, entry.slot, parent.object, entry.object)
                : undefined;

        if (claiming !== undefined && attachesOnCommit(claiming) && isUncommitted(parent)) {
            entry.behavior = claiming;
            uncommittedAttaches.getOrInsertComputed(parent, () => new Map()).set(entry, claiming);

            return;
        }

        if (didAttach(ctx, claiming ?? behavior)) {
            return;
        }
    }

    if (entry.slot === DEFAULT_SLOT || !isKnownProp(info, Reflect.getPrototypeOf(parent.object), entry.slot)) {
        throw unclaimedChildError(parent, entry);
    }

    setObjectSlot(parent, entry);
    refuseUnsupportedParent(parent, entry);
};

/**
 * Attaches `entry`, and returns whether it did. An error attaching the element it holds is kept for that element as
 * {@link keepPlacementError} says, and one about a page element around that element propagates.
 */
const attachEntry = (parent: ElementNode, entry: PlacedChild, index: number): boolean => {
    attachCount += 1;
    entry.attachOrder = attachCount;

    const isAttached = applyPlacement(parent, () => {
        const didAttachElement = keepPlacementError(leafElement(entry.node) ?? entry.node, () => {
            runAttach(parent, entry, index);
        });

        if (didAttachElement) {
            refuseMissingPage(parent, entry);
            applyLazyProps(entry);
        }

        return didAttachElement;
    });

    if (!isAttached) {
        return false;
    }

    if (entry.object instanceof Gtk.LayoutManager) {
        readoptLayoutChildren(parent);
    }

    writeNamedChild(parent, entry);
    wireBufferView(entry.node, parent);
    wireBufferEditable(entry.node, parent);
    recordSvgWidget(parent.object, entry.object);

    return true;
};

/**
 * Attaches the children placed in `parent` while React rendered it whose behavior attaches on commit, now that React
 * commits `parent` for the first time.
 */
const commitAttaches = (parent: ElementNode): void => {
    const pending = uncommittedAttaches.get(parent);
    uncommittedAttaches.delete(parent);

    for (const [entry, behavior] of pending ?? []) {
        const index = (parent.placements.get(entry.slot) ?? []).indexOf(entry);

        applyPlacement(parent, () => didAttach({ parent, entry, index }, behavior));
    }
};

const detachInfo = (
    entry: PlacedChild,
    index: number,
    remaining: () => readonly PlacedChild[],
    isParentRemoved: boolean,
): DetachInfo => ({
    get index() {
        return countHeldBefore(remaining(), index, entry.behavior);
    },
    slot: entry.slot,
    adopted: entry.adopted,
    props: entry.node.props,
    get remaining() {
        return remaining()
            .filter(isHeldBy(entry.behavior))
            .map((other) => other.object);
    },
    isParentRemoved,
});

const runDetach = (parent: ElementNode, entry: PlacedChild, info: DetachInfo): void => {
    const behavior = entry.behavior;

    if ((entry.node.kind === LAZY_KIND && entry.node.isParentOwned) || uncommittedAttaches.get(parent)?.delete(entry)) {
        return;
    }

    if (behavior === null) {
        if (info.isParentRemoved) {
            return;
        }

        if (isConstructOnlySlot(parent, entry.slot)) {
            throw propChangeError(parent.typeName, entry.slot);
        }

        pendingSlotClears.getOrInsertComputed(parent, () => new Set()).add(entry.slot);

        return;
    }

    const detach = (): void => behavior.detach?.(parent.object, entry.object, info);
    const replaced = replacedPropsFor(behavior);

    if (replaced.length === 0 || info.isParentRemoved) {
        detach();
    } else {
        placeDependingProps(parent, detach, replaced);
    }
};

const detachEntry = (
    parent: ElementNode,
    entry: PlacedChild,
    index: number,
    remaining: () => readonly PlacedChild[],
    isParentRemoved: boolean,
): void => {
    const info = detachInfo(entry, index, remaining, isParentRemoved);

    applyPlacement(parent, () => {
        runDetach(parent, entry, info);
    });

    if (entry.object instanceof Gtk.LayoutManager && !isParentRemoved) {
        readoptLayoutChildren(parent);
    }

    if (entry.node.kind === LAZY_KIND) {
        replaceAdopted(entry.node, null);
        notifyAdoption(entry.node);
    }
};

const placedWidgets = (entry: PlacedChild): Gtk.Widget[] =>
    [entry.adopted, entry.object].filter((object) => object instanceof Gtk.Widget);

type HeldChild = [index: number, entry: PlacedChild];

/**
 * Detaches the children of `held` from position `start` up to `end`, then attaches them again in order, while the
 * others stay attached. An error detaching or attaching one of them is an error placing `cause`.
 */
const reattach = (
    parent: ElementNode,
    held: readonly HeldChild[],
    [start, end]: [start: number, end: number],
    cause: PlaceableNode,
): void => {
    const range = held.slice(start, end);

    for (const [offset, [, entry]] of range.entries()) {
        const remaining = (): PlacedChild[] =>
            [...held.slice(0, start), ...held.slice(start + offset + 1)].map(([, other]) => other);

        runCommitWork(cause, () => {
            detachEntry(parent, entry, start, remaining, false);
        });
    }

    for (const [index, entry] of range) {
        runCommitWork(cause, () => {
            entry.behavior = null;
            attachEntry(parent, entry, index);
        });
    }
};

/**
 * Detaches and re-attaches in order the children of `entries` that `first`'s behavior holds, from `first` on: one at a
 * time when the behavior appends its children, so the parent is never without the others, and otherwise all at once.
 * The children other behaviors hold in the slot stay where they are. `cause` is the child whose placement needs the
 * re-attach.
 */
const rebuildFrom = (parent: ElementNode, entries: PlacedChild[], first: PlacedChild, cause: PlaceableNode): void => {
    const held = [...entries.entries()].filter(([, entry]) => entry.behavior === first.behavior);
    const start = held.findIndex(([, entry]) => entry === first);
    const rebuilt = held.slice(start);
    const count = first.behavior !== null && appendsChildren(first.behavior) ? 1 : rebuilt.length;

    keepingFocus(
        rebuilt.flatMap(([, entry]) => placedWidgets(entry)),
        () => {
            for (let position = start; position < held.length; position += count) {
                reattach(parent, held, [position, position + count], cause);
            }
        },
    );
};

const isAttachedBeforePrevious = (entry: PlacedChild, index: number, entries: readonly PlacedChild[]): boolean =>
    entry.attachOrder < (entries[index - 1]?.attachOrder ?? 0);

const behaviorsWithoutReorder = (entries: readonly PlacedChild[]): Set<ElementBehavior> =>
    new Set(entries.flatMap(({ behavior }) => (behavior !== null && behavior.reorder === undefined ? [behavior] : [])));

/**
 * Re-attaches, once per commit, the children of each slot that their behavior cannot reorder in place, from the first
 * one the commit left out of order among those that behavior holds, so the container holds them in React's order.
 */
const flushReattaches = (): void => {
    for (const [parent, slots] of pendingReattaches) {
        pendingReattaches.delete(parent);

        for (const [slot, cause] of slots) {
            const entries = parent.placements.get(slot) ?? [];

            for (const behavior of behaviorsWithoutReorder(entries)) {
                const first = entries.filter(isHeldBy(behavior)).find(isAttachedBeforePrevious);

                if (first !== undefined) {
                    rebuildFrom(parent, entries, first, cause);
                }
            }
        }
    }
};

/** Queues the slot of `entry` for {@link flushReattaches}, which then places `entry` among its siblings. */
const queueReattach = (parent: ElementNode, entry: PlacedChild): void => {
    pendingReattaches.getOrInsertComputed(parent, () => new Map()).getOrInsert(entry.slot, entry.node);
};

const indexOfNode = (entries: readonly PlacedChild[], node: PlaceableNode): number => {
    const entry = placedEntries.get(node);

    return entry === undefined ? -1 : entries.indexOf(entry);
};

const getPosition = (entries: PlacedChild[], before: PlaceableNode | null): number => {
    const index = before === null ? -1 : indexOfNode(entries, before);

    return index === -1 ? entries.length : index;
};

const placeNew = (parent: ElementNode, entry: PlacedChild, entries: PlacedChild[], index: number): void => {
    if (entry.node.kind === ELEMENT_KIND && !isUncommitted(parent)) {
        yieldNames(entry.node);
    }

    const isAttached = attachEntry(parent, entry, index);
    const isInsertedBeforeEnd = index < entries.length - 1;
    const isCannotReorderInPlace = entry.behavior !== null && entry.behavior.reorder === undefined;

    if (isAttached && isInsertedBeforeEnd && isCannotReorderInPlace) {
        queueReattach(parent, entry);
    }
};

const moveEntry = (
    parent: ElementNode,
    entry: PlacedChild,
    entries: PlacedChild[],
    index: number,
    previous: number,
): void => {
    const behavior = entry.behavior;
    const reorder = behavior?.reorder;

    if (behavior === null) {
        rebuildFrom(parent, entries, entry, entry.node);

        return;
    }

    if (reorder === undefined) {
        queueReattach(parent, entry);

        return;
    }

    const claim = applyPlacement(parent, () =>
        reorder(parent.object, entry.object, placeInfo(parent, entry, index, behavior, previous)),
    );
    adoptedFrom(parent, entry, behavior, claim);
    applyLazyProps(entry);
};

const resolveEntry = (
    entries: PlacedChild[],
    existing: number,
    slot: string,
    node: PlaceableNode,
): PlacedChild | null => {
    if (existing >= 0) {
        return entries[existing] ?? null;
    }

    return createEntry(slot, node);
};

const parentOwnedClassError = (parent: ElementNode, slot: string, node: LazyNode): Error =>
    new Error(
        `<${node.typeName}> cannot be passed as ${slot}: <${parent.typeName}> creates the object ${slot} ` +
            `configures, and it is not a ${node.typeName}. Pass an element of that object's class.`,
    );

const parentOwnedConstructOnlyError = (parent: ElementNode, slot: string, node: LazyNode, name: string): Error =>
    new Error(
        `Cannot set the construct-only prop '${name}' of <${node.typeName}> passed as ${slot}: ` +
            `<${parent.typeName}> has already created that object.`,
    );

const adoptParentOwned = (parent: ElementNode, entries: PlacedChild[], slot: string, node: LazyNode): void => {
    const object = getObjectProperty(parent.object, slot);

    if (!(object instanceof GObject.Object) || !typeIsA(getInstanceType(object), typeFromName(node.typeName))) {
        throw parentOwnedClassError(parent, slot, node);
    }

    const { constructOnly, declaredConstructOnly } = typeInfoFor(node.typeName);
    const constructOnlyProp = Object.keys(node.props).find(
        (name) => (constructOnly.has(name) || declaredConstructOnly.has(name)) && node.props[name] !== undefined,
    );

    if (constructOnlyProp !== undefined) {
        throw parentOwnedConstructOnlyError(parent, slot, node, constructOnlyProp);
    }

    const entry: PlacedChild = {
        node,
        object,
        typeName: node.typeName,
        adopted: object,
        slot,
        behavior: null,
        attachOrder: 0,
    };
    entries.push(entry);
    placedEntries.set(node, entry);

    if (mountedParentOwned.has(node)) {
        applyLazyProps(entry);
    }
};

const mountParentOwned = (node: LazyNode): void => {
    mountedParentOwned.add(node);
    const entry = placedEntries.get(node);

    if (entry !== undefined) {
        applyLazyProps(entry);
    }
};

/** Queues `node`, a parent-owned node React commits, for {@link flushParentOwned}. */
const commitParentOwned = (node: LazyNode): void => {
    committedParentOwned.add(node);
};

/**
 * Applies the props and handlers of the parent-owned nodes the commit inserted to the objects they adopted, and places
 * their children in those objects, after the commit's updates, so a render React abandons leaves the parent's object
 * untouched.
 */
const flushParentOwned = (): void => {
    drain(committedParentOwned, (node) => {
        runCommitWork(node, mountParentOwned);
    });
};

/** Whether an element holds `node` in one of its slots. */
const isPlaced = (node: PlaceableNode): boolean => placedEntries.has(node);

/**
 * Whether a boundary that hides `node` keeps it out of `slot` of `parent`. An object that hides through its `visible` or
 * its children stays there, and one that `parent` only takes when it is created, or never gives back, stays as it is.
 */
const isKeptOut = (parent: ElementNode, slot: string, node: PlaceableNode): boolean => {
    if (!isBoundaryHidden(node)) {
        return false;
    }

    if (node.kind === LAZY_KIND) {
        return node.isParentOwned;
    }

    const claiming = claimingSlot(typeInfoFor(parent.typeName).behaviors, slot, parent.object, node.object);
    const isKept = claiming === undefined ? isConstructOnlySlot(parent, slot) : keepsChildren(claiming);

    return !hidesThroughVisible(node) && !hidesThroughChildren(node) && !isKept;
};

const placeChild = (parent: ElementNode, slot: string, node: PlaceableNode, before: PlaceableNode | null): void => {
    if (isKeptOut(parent, slot, node)) {
        return;
    }

    const entries = parent.placements.getOrInsertComputed(slot, () => []);
    const existing = indexOfNode(entries, node);

    if (node.kind === LAZY_KIND && node.isParentOwned) {
        if (existing === -1) {
            adoptParentOwned(parent, entries, slot, node);
        }

        return;
    }

    const entry = resolveEntry(entries, existing, slot, node);

    if (entry === null) {
        return;
    }

    const isMove = existing !== -1;

    if (isMove) {
        entries.splice(existing, 1);
    }

    const index = getPosition(entries, before);
    entries.splice(index, 0, entry);
    placedEntries.set(node, entry);

    if (isMove) {
        moveEntry(parent, entry, entries, index, existing);
    } else {
        placeNew(parent, entry, entries, index);
    }

    queueCommittedHooks(parent, typeInfoFor(parent.typeName));
    queueSlotCheck(parent);
};

const unplaceChild = (parent: ElementNode, slot: string, node: PlaceableNode): void => {
    const entries = parent.placements.get(slot);

    if (entries === undefined) {
        return;
    }

    const index = indexOfNode(entries, node);

    if (index === -1) {
        return;
    }

    const [entry] = entries.splice(index, 1);
    placedEntries.delete(node);

    if (entry !== undefined) {
        detachEntry(parent, entry, index, () => entries, false);
        queueCommittedHooks(parent, typeInfoFor(parent.typeName));
    }
};

const teardownPlacements = (parent: ElementNode, isParentRemoved: boolean): void => {
    for (const [slot, entries] of parent.placements) {
        const retained: PlacedChild[] = [];
        for (const [index, entry] of entries.entries()) {
            if (parent.externalChildren.has(entry.node)) {
                retained.push(entry);
            } else {
                detachEntry(parent, entry, 0, () => [...retained, ...entries.slice(index + 1)], isParentRemoved);
                placedEntries.delete(entry.node);
            }
        }
        if (retained.length === 0) {
            parent.placements.delete(slot);
        } else {
            parent.placements.set(slot, retained);
        }
    }
};

export {
    flushAdoptions,
    flushAncestorChecks,
    flushLayoutChildren,
    commitAttaches,
    commitLazy,
    flushSlotChecks,
    commitParentOwned,
    flushParentOwned,
    flushReattaches,
    flushSlotClears,
    isKeptOut,
    isPlaced,
    lazyNodeFor,
    queueDroppedCheck,
    queueSlotCheck,
    placeChild,
    readoptLayoutChildren,
    recordConstructedSlots,
    refusePresentedChild,
    reportUnsupportedPlacement,
    teardownPlacements,
    unplaceChild,
};
