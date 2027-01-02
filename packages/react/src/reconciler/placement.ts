import { FLAGGED_PROVIDED_OBJECTS } from "@gtkx/config/elements";
import * as Adw from "@gtkx/gi/adw";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, getInstanceType, typeFromName, typeIsA, typeName } from "@gtkx/runtime";
import { getObjectProperty, peekTypeClass, propertyValueType, refusesNullWrite } from "@gtkx/runtime/internal";
import { createLogger, drain, type Logger, upperFirst } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type { DetachInfo, ElementBehavior, Props } from "./registry.js";
import { getTypeName } from "../utils/dismissal.js";
import { recordSvgWidget } from "../utils/svg-playback.js";
import {
    adoptProps,
    discardAccessible,
    forgetTakenName,
    hidesThroughVisible,
    isReplacedByChild,
    keepsSetupValue,
    placeDependingProps,
    queueCommittedHooks,
    refusePropChange,
    refuseUnsupportedProp,
    returningProps,
    writeNamedChild,
    writeProperty,
    yieldNames,
} from "./apply-props.js";
import {
    appendsChildren,
    arrangementFor,
    attachesOnCommit,
    claimingSlot,
    holdsOneChild,
    keepsChildren,
    refusesChildren,
    replacedPropsFor,
    type SlotMoveInfo,
    slotAccepting,
    slotAcceptsType,
    slotChildTypeNames,
    valuePropFor,
} from "./behaviors.js";
import { getFiber, keepPlacementError, placeMounting, runCommitWork, runPropWrite, setFiber } from "./commit-errors.js";
import { keepingFocus } from "./focus.js";
import { keepingMenuPlace } from "./menu-places.js";
import { getPropertyName, isKnownProp, propertyNameFor, typeInfoFor } from "./metadata.js";
import {
    adoptingNodes,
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
    leafElement,
    markCommitted,
    type PlaceableNode,
    type PlacedChild,
} from "./node.js";
import { isActivityHidden } from "./on-screen.js";
import { applyPlacement, applyWrite, deferSignals, disconnectAllHandlers, pendingEndSignals } from "./signals.js";
import { markTextDirty } from "./text.js";

type AttachContext = { parent: ElementNode; entry: PlacedChild; index: number };
type HeldChild = [index: number, entry: PlacedChild];

const pendingAdoptions: Set<LazyNode> = new Set();
const pendingLayoutChildren: Map<PlacedChild, ElementNode> = new Map();
const pendingAncestorChecks: Map<PlacedChild, ElementNode> = new Map();
const mountedParentOwned: WeakSet<LazyNode> = new WeakSet();
const committedParentOwned: Set<LazyNode> = new Set();
const constructedSlots: WeakMap<ElementNode, Props> = new WeakMap();
const uncommittedLazyProps: WeakMap<LazyNode, PlacedChild> = new WeakMap();
const uncommittedAttaches: WeakMap<ElementNode, Map<PlacedChild, () => void>> = new WeakMap();
const pendingSlotChecks: Set<ElementNode | LazyNode> = new Set();
const droppingNodes: WeakMap<GObject.Object, WeakRef<ElementNode | LazyNode>> = new WeakMap();
const pendingReattaches: Map<ElementNode, Map<string, PlaceableNode>> = new Map();
const pendingSlotClears: Map<ElementNode, Set<string>> = new Map();
const pendingArrangements: Map<ElementNode, Map<ElementBehavior, PlacedChild>> = new Map();
const placedEntries: WeakMap<PlaceableNode, PlacedChild> = new WeakMap();
const log: Logger = createLogger("react");
let attachCount = 0;
const WRAP_ADVICE = "Wrap them in a container such as <GtkBox>";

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
        isAttached: false,
        attachOrder: 0,
    };
};

const isHeldBy =
    (behavior: ElementBehavior | null) =>
    (entry: PlacedChild): boolean =>
        entry.behavior === behavior;

const countHeldBefore = (entries: readonly PlacedChild[], index: number, behavior: ElementBehavior | null): number => {
    let count = 0;

    for (let position = 0; position < index; position += 1) {
        if (entries[position]?.behavior === behavior) {
            count += 1;
        }
    }

    return count;
};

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

const placeInfo = (
    { parent, entry, index }: AttachContext,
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

const makesLayoutChildren = (manager: Gtk.LayoutManager): boolean =>
    typeName(getLayoutChildType(manager)) !== null ||
    Reflect.get(manager, "vfuncCreateLayoutChild") !==
        Reflect.get(Gtk.LayoutManager.prototype, "vfuncCreateLayoutChild");

const layoutChildError = (parent: ElementNode, node: LazyNode, reason: string): Error =>
    new Error(
        `<${node.typeName}> cannot be a child of <${parent.typeName}>: ${reason}; it needs a parent whose layout ` +
            `manager makes ${node.typeName} layout children.`,
    );

const reportUnsupportedPlacement = (error: Error): void => {
    if (future.v3ChildPlacementErrors) {
        throw error;
    }

    if (process.env.NODE_ENV !== "production") {
        log.warn(`${error.message} GTKX 3 will throw here; set future.v3ChildPlacementErrors to throw now.`);
    }
};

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

const getLayoutChild = (child: GObject.Object): Gtk.LayoutChild | null => {
    if (!(child instanceof Gtk.Widget)) {
        return null;
    }

    const manager = child.getParent()?.getLayoutManager() ?? null;

    return manager !== null && makesLayoutChildren(manager) ? manager.getLayoutChild(child) : null;
};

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
    adoptProps(entry.node);
    notifyAdoption(entry.node);
};

const fillPropertyHost = (host: ElementNode, node: LazyNode): void => {
    for (const prop of node.propChildren) {
        for (const child of prop.children) {
            placeChild(host, prop.slot, child, null);
        }
    }

    if (!node.isParentOwned) {
        return;
    }

    for (const child of node.children) {
        placeChild(host, DEFAULT_SLOT, child, null);
    }
};

const replaceAdopted = (node: LazyNode, object: GObject.Object | null): void => {
    if (node.adopted === object) {
        return;
    }

    if (node.propertyHost !== null) {
        disconnectAllHandlers(node.propertyHost);
        forgetTakenName(node.propertyHost.object);
        teardownPlacements(node.propertyHost, false);
        discardAccessible(node.propertyHost);
    }

    node.adopted = object;

    if (object !== null) {
        adoptingNodes.set(object, node);
    }

    node.propertyHost = object === null ? null : createElementNode(node.typeName, object, node.dispatch, null);

    if (node.propertyHost !== null) {
        setFiber(node.propertyHost, getFiber(node));
        fillPropertyHost(node.propertyHost, node);
    }
};

const notifyAdoption = (node: LazyNode): void => {
    if (node.adoptionListeners.size > 0) {
        pendingAdoptions.add(node);
    }
};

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
        if (entry.isAttached && (entry.behavior === null || holdsOneChild(entry.behavior))) {
            groups.getOrInsertComputed(entry.behavior, () => []).push(entry);
        }
    }

    return [...groups.values()];
};

const droppedChildAdvice = (
    parent: ElementNode,
    slot: string,
    dropped: readonly PlacedChild[],
    shown: PlacedChild,
): string => {
    const canWrap = shown.behavior === null || slotAcceptsType(shown.behavior, getClassType(Gtk.Box));

    const props = [
        ...new Set(
            dropped.flatMap((entry) =>
                slotsAccepting(parent, entry)
                    .filter(
                        (name) =>
                            name !== slot && name !== DEFAULT_SLOT && Reflect.get(parent.object, name) !== shown.object,
                    )
                    .map((name) => `${name}={<${entry.typeName} />}`),
            ),
        ),
    ];

    if (props.length === 0) {
        return canWrap ? `${WRAP_ADVICE}.` : "Remove the others.";
    }

    const passAdvice = `pass the others through the props that show them: ${props.join(" or ")}.`;

    return canWrap ? `${WRAP_ADVICE}, or ${passAdvice}` : upperFirst(passAdvice);
};

const describePlace = ({ typeName: name, parent }: ElementNode | LazyNode): string =>
    parent !== null && isPageNode(parent) ? `The <${name}> in <${parent.typeName}>` : `<${name}>`;

const warnDroppedChildren = <T extends Pick<PlacedChild, "object" | "typeName">>(
    node: ElementNode | LazyNode,
    slot: string,
    children: readonly T[],
    advise: (dropped: readonly T[], shown: T) => string,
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
            `${describePlace(node)} shows one widget ${place} but was given ${String(children.length)}; ` +
                `only the last, <${last.typeName}>, ${outcome}. ${advise(dropped, last)}`,
        );
    }
};

const checkSlots = (parent: ElementNode): void => {
    for (const [slot, entries] of parent.placements) {
        for (const group of singleChildGroups(entries)) {
            warnDroppedChildren(parent, slot, group, (dropped, shown) =>
                droppedChildAdvice(parent, slot, dropped, shown),
            );
        }
    }
};

const checkLazyChildren = (node: LazyNode): void => {
    const leaves = node.children.map(leafElement).filter((leaf) => leaf !== null);
    warnDroppedChildren(node, DEFAULT_SLOT, leaves, () => `${WRAP_ADVICE}, or give each its own <${node.typeName}>.`);
};

const queueSlotCheck = (node: ElementNode | LazyNode): void => {
    if (process.env.NODE_ENV !== "production" && !isUncommitted(node)) {
        pendingSlotChecks.add(node);
    }
};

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
        refusePropChange(parent.typeName, entry.slot);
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

const isOfType = (object: GObject.Object | null, names: Set<string>): boolean =>
    object !== null && names.values().some((name) => typeIsA(getInstanceType(object), typeFromName(name)));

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

    return new Error(`<${element}> ${placement}: ${reason}`);
};

const parentTypesError = (parent: ElementNode, entry: PlacedChild, types: Set<string>): Error => {
    const provided = [...types].flatMap((type) => FLAGGED_PROVIDED_OBJECTS[type] ?? []);
    const place = provided.length === 0 ? "or of a widget that places it in one." : `and ${provided.join(" ")}`;

    return placementError(
        parent,
        entry,
        entry.typeName,
        `its library supports it only as the child of a ${[...types].join(" or ")}, ${place}`,
    );
};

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

const refusePresentedChild = (parent: ElementNode, entry: Pick<PlacedChild, "slot" | "object" | "typeName">): void => {
    if (typeInfoFor(entry.typeName).isPresented && takesAnyWidget(parent, entry)) {
        const reason =
            "its library shows it only when it presents it, never inside another widget. Render its component from " +
            "@gtkx/jsx, or the one createElementComponent creates for a registered class, which presents it.";

        throw placementError(parent, entry, entry.typeName, reason);
    }
};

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

const refuseMissingPage = (parent: ElementNode, entry: PlacedChild): void => {
    const { node, adopted } = entry;

    if (isPageNode(node) && (adopted === null || !typeIsA(getInstanceType(adopted), typeFromName(node.typeName)))) {
        const reason =
            `it configures the ${node.typeName} that its container creates for its child, and ` +
            `<${parent.typeName}> creates no ${node.typeName}.`;

        reportUnsupportedPlacement(placementError(parent, entry, node.typeName, reason));
    }
};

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
                const reason = `its library supports it only inside a ${[...expectedAncestors].join(" or ")}.`;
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

    const claim = attach(ctx.parent.object, ctx.entry.object, placeInfo(ctx, behavior));

    if (claim === undefined) {
        return false;
    }

    ctx.entry.behavior = behavior;
    adoptedFrom(ctx.parent, ctx.entry, behavior, claim);
    refuseUnsupportedParent(ctx.parent, ctx.entry);

    return true;
};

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

const missingParentTypes = (parent: ElementNode, entry: PlacedChild): Set<string> => {
    const { requiredParents, expectedParents } = typeInfoFor(entry.typeName);
    const types = requiredParents.union(expectedParents);

    return isOfType(parent.object, types) ? new Set() : types;
};

const slotsAccepting = (parent: ElementNode, entry: PlacedChild): string[] => {
    const { object } = entry;
    const { behaviors, unsupportedProps } = typeInfoFor(parent.typeName);
    const isMissingParent = missingParentTypes(parent, entry).size > 0;

    const slots = behaviors.flatMap((behavior) =>
        refusesChildren(behavior) ? [] : (slotAccepting(behavior, parent.object, object) ?? []),
    );

    return [...new Set([...slots, ...showingPropsAccepting(parent, object)])].filter(
        (slot) =>
            !unsupportedProps.has(slot) &&
            (slot === DEFAULT_SLOT || !isMissingParent || !takesAnyWidget(parent, { slot, object })),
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
    const slots = slotsAccepting(parent, entry).filter((name) => name !== entry.slot);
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

    const parentTypes = missingParentTypes(parent, entry);

    if (parentTypes.size > 0) {
        return parentTypesError(parent, entry, parentTypes);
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

const attachOnCommit = (parent: ElementNode, entry: PlacedChild, attach: () => void): void => {
    uncommittedAttaches.getOrInsertComputed(parent, () => new Map()).set(entry, attach);
};

const didAttachOrDefer = (ctx: AttachContext, behavior: ElementBehavior, behaviors: ElementBehavior[]): boolean => {
    const { parent, entry } = ctx;

    const claiming =
        slotAccepting(behavior, parent.object, entry.object) === entry.slot
            ? claimingSlot(behaviors, entry.slot, parent.object, entry.object)
            : undefined;

    if (claiming !== undefined && attachesOnCommit(claiming) && isUncommitted(parent)) {
        entry.behavior = claiming;

        attachOnCommit(parent, entry, () => {
            const index = (parent.placements.get(entry.slot) ?? []).indexOf(entry);
            didAttach({ parent, entry, index }, claiming);
        });

        return true;
    }

    return didAttach(ctx, claiming ?? behavior);
};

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
        if (didAttachOrDefer(ctx, behavior, behaviors)) {
            return;
        }
    }

    if (entry.slot === DEFAULT_SLOT || !isKnownProp(info, Reflect.getPrototypeOf(parent.object), entry.slot)) {
        throw unclaimedChildError(parent, entry);
    }

    if (entry.object instanceof Gtk.ListItemFactory && isUncommitted(parent)) {
        attachOnCommit(parent, entry, () => {
            setObjectSlot(parent, entry);
        });
    } else {
        setObjectSlot(parent, entry);
    }

    refuseUnsupportedParent(parent, entry);
};

const queueArrangement = (parent: ElementNode, entry: PlacedChild): void => {
    if (entry.behavior !== null && arrangementFor(entry.behavior) !== undefined && !isUncommitted(parent)) {
        pendingArrangements.getOrInsertComputed(parent, () => new Map()).set(entry.behavior, entry);
    }
};

const arrangeChildren = (parent: ElementNode): void => {
    const pending = pendingArrangements.get(parent) ?? [];
    pendingArrangements.delete(parent);

    for (const [behavior, { slot, node }] of pending) {
        const children = (parent.placements.get(slot) ?? []).filter(isHeldBy(behavior)).map((entry) => entry.object);

        runCommitWork(node, () => {
            applyPlacement(parent, () => arrangementFor(behavior)?.(parent.object, children));
        });
    }
};

const flushArrangements = (): void => {
    for (const parent of pendingArrangements.keys()) {
        arrangeChildren(parent);
    }
};

const attachEntry = (parent: ElementNode, entry: PlacedChild, index: number): boolean => {
    attachCount += 1;
    entry.attachOrder = attachCount;
    entry.isAttached = false;

    applyPlacement(parent, () => {
        const didAttachElement = keepPlacementError(leafElement(entry.node) ?? entry.node, () => {
            runAttach(parent, entry, index);
        });

        if (didAttachElement) {
            refuseMissingPage(parent, entry);
            applyLazyProps(entry);
        }

        entry.isAttached = didAttachElement;
    });

    if (!entry.isAttached) {
        return false;
    }

    if (entry.object instanceof Gtk.LayoutManager) {
        readoptLayoutChildren(parent);
    }

    writeNamedChild(parent, entry);
    wireBufferView(entry.node, parent);
    wireBufferEditable(entry.node, parent);
    recordSvgWidget(parent.object, entry.object);
    queueArrangement(parent, entry);

    return true;
};

const commitAttaches = (parent: ElementNode): void => {
    const pending = uncommittedAttaches.get(parent);
    uncommittedAttaches.delete(parent);

    for (const [entry, attach] of pending ?? []) {
        applyPlacement(parent, () => {
            entry.isAttached = placeMounting(leafElement(entry.node) ?? entry.node, attach);

            if (entry.isAttached) {
                placeMounting(entry.node, () => {
                    applyLazyProps(entry);
                });
            }
        });

        queueArrangement(parent, entry);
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

const queueSlotClear = (parent: ElementNode, slot: string): void => {
    if (isConstructOnlySlot(parent, slot)) {
        refusePropChange(parent.typeName, slot);

        return;
    }

    pendingSlotClears.getOrInsertComputed(parent, () => new Set()).add(slot);
};

const runDetach = (parent: ElementNode, entry: PlacedChild, info: DetachInfo): void => {
    const behavior = entry.behavior;

    if ((entry.node.kind === LAZY_KIND && entry.node.isParentOwned) || uncommittedAttaches.get(parent)?.delete(entry)) {
        return;
    }

    if (behavior === null) {
        if (!info.isParentRemoved) {
            queueSlotClear(parent, entry.slot);
        }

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

const detachEntry = (parent: ElementNode, entry: PlacedChild, info: DetachInfo): void => {
    if (entry.node.kind === ELEMENT_KIND && entry.object instanceof Adw.Breakpoint) {
        deferSignals(entry.node);
    }

    applyPlacement(parent, () => {
        runDetach(parent, entry, info);
    });

    if (entry.object instanceof Gtk.LayoutManager && !info.isParentRemoved) {
        readoptLayoutChildren(parent);
    }

    if (entry.node.kind === LAZY_KIND) {
        replaceAdopted(entry.node, null);
        notifyAdoption(entry.node);
    } else {
        entry.node.bufferView = null;
        entry.node.bufferEditable = null;

        if (entry.object instanceof Gtk.EventController && info.isParentRemoved) {
            disconnectAllHandlers(entry.node, pendingEndSignals(entry.object));
        }
    }

    queueArrangement(parent, entry);
};

const placedWidgets = (entry: PlacedChild): Gtk.Widget[] =>
    [entry.adopted, entry.object].filter((object) => object instanceof Gtk.Widget);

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
            detachEntry(parent, entry, detachInfo(entry, start, remaining, false));
        });
    }

    for (const [index, entry] of range) {
        runCommitWork(cause, () => {
            entry.behavior = null;
            attachEntry(parent, entry, index);
        });
    }
};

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

const moveEntry = (parent: ElementNode, entry: PlacedChild, index: number, previous: number): void => {
    const behavior = entry.behavior;
    const reorder = behavior?.reorder;

    if (behavior === null) {
        rebuildFrom(parent, parent.placements.get(entry.slot) ?? [], entry, entry.node);

        return;
    }

    if (reorder === undefined) {
        queueReattach(parent, entry);

        return;
    }

    const claim = applyPlacement(parent, () =>
        reorder(parent.object, entry.object, placeInfo({ parent, entry, index }, behavior, previous)),
    );

    adoptedFrom(parent, entry, behavior, claim);
    applyLazyProps(entry);
    queueArrangement(parent, entry);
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
        isAttached: true,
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

const commitParentOwned = (node: LazyNode): void => {
    committedParentOwned.add(node);
};

const flushParentOwned = (): void => {
    drain(committedParentOwned, (node) => {
        runCommitWork(node, mountParentOwned);
    });
};

const isPlaced = (node: PlaceableNode): boolean => placedEntries.has(node);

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
        moveEntry(parent, entry, index, existing);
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
        const info = detachInfo(entry, index, () => entries, false);
        detachEntry(parent, entry, info);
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
                const remaining = (): PlacedChild[] => [...retained, ...entries.slice(index + 1)];
                detachEntry(parent, entry, detachInfo(entry, 0, remaining, isParentRemoved));
                placedEntries.delete(entry.node);
            }
        }

        if (retained.length === 0) {
            parent.placements.delete(slot);
        } else {
            parent.placements.set(slot, retained);
        }
    }

    arrangeChildren(parent);
};

export {
    flushAdoptions,
    flushArrangements,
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
