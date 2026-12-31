import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { type AnyClass, getClassType, typeName } from "@gtkx/runtime";
import { createContext } from "react";
import ReactReconciler from "react-reconciler";
import { DefaultEventPriority, DiscreteEventPriority, NoEventPriority } from "react-reconciler/constants.js";
import type { Props } from "./registry.js";
import packageManifest from "../../package.json" with { type: "json" };
import { ParentOwnedProp, Prop, routedPropElements } from "../components/element.js";
import {
    applyAdoptedProps,
    applyElementProps,
    commitElement,
    didRefusePropChange,
    discardAccessible,
    flushAccessible,
    flushCommittedHooks,
    flushControlledProps,
    flushDefaultProps,
    flushDependentProps,
    flushGroups,
    flushHandovers,
    flushObjectProps,
    flushPlacedPositions,
    flushWindows,
    hasControlledChanges,
    canPlaceElement,
    isChoice,
    isEmptyNode,
    keepAnimatedProps,
    refuseUnknownLazyProps,
    leaveHeldValues,
    releaseProps,
    releaseHandovers,
    restorePageNames,
    restoreControlledProps,
    rewriteProps,
    writeProperty,
} from "./apply-props.js";
import { attachChild, detachChild, hideNode, revealNode, syncVisibility } from "./child-routing.js";
import { findOwnWindow, removeOnceClosed, settleClosingWidgets } from "./closing-dialogs.js";
import {
    keepPlacementError,
    placeMounting,
    runCommitWork,
    setFiber,
    settleCommit,
    throwKeptError,
    throwPlacementError,
} from "./commit-errors.js";
import { flushEditing, flushEmptiedLists, focusEditing, recoverFocus, releaseFocus } from "./focus.js";
import { resolveElementNode } from "./instance.js";
import { flushMenus, forgetPlaces, getMenus, releaseMenus } from "./menu-places.js";
import { typeInfoFor } from "./metadata.js";
import {
    type AnyNode,
    childNodes,
    createElementNode,
    createLazyNode,
    createPropNode,
    createTextNode,
    countCommit,
    type Dispatch,
    ELEMENT_KIND,
    type ElementNode,
    elementNodes,
    type Instance,
    isBoundaryHidden,
    isMounting,
    isUncommitted,
    LAZY_KIND,
    type LazyNode,
    lazyTarget,
    markUncommitted,
    nodeObject,
    PROP_KIND,
    type PropNode,
    type SignalTarget,
    subtree,
    TEXT_KIND,
    type TextNode,
} from "./node.js";
import {
    flushAdoptions,
    flushArrangements,
    flushAncestorChecks,
    flushLayoutChildren,
    flushSlotChecks,
    commitAttaches,
    commitLazy,
    commitParentOwned,
    flushParentOwned,
    flushReattaches,
    flushSlotClears,
    queueDroppedCheck,
    queueSlotCheck,
    readoptLayoutChildren,
    recordConstructedSlots,
    teardownPlacements,
} from "./placement.js";
import { flushRemovedPages, isDismissedPage } from "./removed-pages.js";
import {
    type Container,
    destroyDiscardedWindows,
    destroyWindow,
    RenderRoot,
    startRender,
    trackWindow,
} from "./render-root.js";
import { isRootElement } from "./root-element.js";
import {
    deferSignals,
    disconnectAllHandlers,
    disconnectHandlersExcept,
    flushHeldChanges,
    pendingEndSignals,
    scheduleQueuedNotifies,
    whileRendering,
    whileSilenced,
} from "./signals.js";
import { flushStyles, releaseCssClasses, releaseStyle } from "./style.js";
import { hasUnsettledHistory, settleHistory } from "./text-buffer.js";
import {
    canAcceptText,
    enclosingHost,
    flushTextHosts,
    markTextDirty,
    releaseTextResource,
    textRestrictionError,
    validateAnchorMoves,
    validateContentMix,
} from "./text.js";

type HostContainer = Container | RenderRoot;
type HostContext = { isParentOwned: boolean; refusesText: boolean };

type InspectionConfig = {
    getWidgetsForInstance: (instance: AnyNode) => Gtk.Widget[];
    getInstanceForObject: (object: GObject.Object) => AnyNode | null;
};

type Removal = {
    child: AnyNode;
    nodes: readonly AnyNode[];
    adopted: ReadonlyMap<LazyNode, GObject.Object>;
    container: HostContainer | null;
    isTakenOut: boolean;
    isCleanedUp: boolean;
};

type PriorityTracker = {
    get: () => number;
    set: (priority: number) => void;
    withDiscrete: <T>(fn: () => T) => T;
};

const RENDERER_VERSION = packageManifest.version;
const HOST_CONTEXT: HostContext = { isParentOwned: false, refusesText: true };
const TEXT_CONTEXT: HostContext = { isParentOwned: false, refusesText: false };
const PARENT_OWNED_CONTEXT: HostContext = { isParentOwned: true, refusesText: true };
const propNodes: WeakMap<Props, PropNode> = new WeakMap();
const priority = createPriorityTracker();
const controlledRestore = { isScheduled: false };
const treeMutation: { container: HostContainer | null } = { container: null };
const removals: WeakMap<AnyNode, Removal> = new WeakMap();

const inspectionConfig: InspectionConfig = {
    getWidgetsForInstance: (instance) => {
        if (instance.kind === TEXT_KIND) {
            return [];
        }

        if (instance.kind === ELEMENT_KIND && instance.object instanceof Gtk.Widget) {
            return [instance.object];
        }

        return childNodes(instance).flatMap(inspectionConfig.getWidgetsForInstance);
    },
    getInstanceForObject: (object) => elementNodes.get(object) ?? null,
};

const hostConfig = {
    rendererPackageName: "@gtkx/react",
    rendererVersion: RENDERER_VERSION,
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    supportsMicrotasks: true,
    scheduleMicrotask: (fn: () => void): void => {
        queueMicrotask(fn);
    },
    isPrimaryRenderer: true,
    noTimeout: -1,
    scheduleTimeout: (fn: (...args: unknown[]) => unknown, delay?: number): ReturnType<typeof setTimeout> =>
        setTimeout(fn, delay),
    cancelTimeout: (id: ReturnType<typeof setTimeout>): void => {
        clearTimeout(id);
    },
    createInstance: (
        type: string,
        props: Props,
        _container: HostContainer,
        context: HostContext,
        fiber: ReactReconciler.Fiber,
    ): Instance => {
        const instance = whileRendering(() => createNode(type, props, context.isParentOwned));
        setFiber(instance, fiber);

        return instance;
    },
    createTextInstance: (text: string, _container: HostContainer, context: HostContext): TextNode => {
        if (context.refusesText) {
            throw textRestrictionError(text);
        }

        return createTextNode(text);
    },
    appendInitialChild: (parent: Instance, child: AnyNode): void => {
        whileRendering(() => {
            keepPlacementError(child, () => {
                attachChild(parent, child, null);
            });
        });
    },
    finalizeInitialChildren: (instance: Instance, _type: string, props: Props): boolean => {
        if (instance.kind === ELEMENT_KIND) {
            validateContentMix(instance, props);
        }

        return true;
    },
    commitMount: (instance: Instance): void => {
        throwPlacementError(instance);
        throwKeptError(instance);

        if (instance.kind === ELEMENT_KIND && instance.object instanceof Gtk.EditableLabel) {
            focusEditing(instance.object);
        }
    },
    shouldSetTextContent: (): boolean => false,
    getRootHostContext: (container: HostContainer): HostContext => {
        if (container instanceof RenderRoot) {
            startRender(container);
        }

        const object = getContainerObject(container);

        return object === null || canAcceptText(elementNodes.get(object)?.contentKind ?? null)
            ? TEXT_CONTEXT
            : HOST_CONTEXT;
    },
    getChildHostContext: (parent: HostContext, type: string): HostContext => {
        if (type === ParentOwnedProp) {
            return PARENT_OWNED_CONTEXT;
        }

        return takesText(parent, type) ? TEXT_CONTEXT : HOST_CONTEXT;
    },
    getPublicInstance,
    prepareForCommit: (containerInfo: HostContainer): null => {
        treeMutation.container = containerInfo;

        return null;
    },
    resetAfterCommit: (containerInfo: HostContainer): void => {
        treeMutation.container = null;
        settleClosingWidgets();

        settleCommit(containerInfo, () => {
            flushGroups();
            releaseHandovers();

            for (const node of flushObjectProps()) {
                runCommitWork(node, readoptLayoutChildren);
            }

            flushReattaches();
            flushArrangements();
            flushSlotClears();

            for (const node of flushHandovers()) {
                runCommitWork(node, readoptLayoutChildren);
            }

            restorePageNames();
            flushRemovedPages();
            flushMenus();
            forgetPlaces();
            flushLayoutChildren();
            flushAncestorChecks();
            countCommit();
            flushDependentProps();
            flushParentOwned();
            flushPlacedPositions();
            flushControlledProps();
            flushTextHosts(rewriteProps);
            flushAccessible();
            flushStyles();
            flushAdoptions();

            if (process.env.NODE_ENV !== "production") {
                flushSlotChecks();
            }

            flushDefaultProps();
            flushControlledProps();
            flushWindows();
            flushEmptiedLists();
            flushEditing();
            flushCommittedHooks();
            flushHeldChanges();
            scheduleQueuedNotifies();
        });

        if (containerInfo instanceof RenderRoot) {
            destroyDiscardedWindows(containerInfo);
        }
    },
    preparePortalMount: (): void => undefined,
    clearContainer: (): void => undefined,
    appendChild: (parent: Instance, child: AnyNode): void => {
        insertSubtree(child, () => {
            attachChild(parent, child, null);
        });
    },
    appendChildToContainer: (container: HostContainer, child: AnyNode): void => {
        attachToContainer(container, child, null);
    },
    insertBefore: (parent: Instance, child: AnyNode, before: AnyNode): void => {
        insertSubtree(child, () => {
            attachChild(parent, child, before);
        });
    },
    insertInContainerBefore: (container: HostContainer, child: AnyNode, before: AnyNode): void => {
        attachToContainer(container, child, before);
    },
    removeChild: (parent: Instance, child: AnyNode): void => {
        removeSubtree(child, () => {
            detachChild(parent, child);
        });
    },
    removeChildFromContainer: (container: HostContainer, child: AnyNode): void => {
        detachFromContainer(container, child);
    },
    commitTextUpdate: (textInstance: TextNode, _oldText: string, newText: string): void => {
        textInstance.text = newText;
        const host = enclosingHost(textInstance);

        if (host !== null) {
            markTextDirty(host);
        }
    },
    commitUpdate: (instance: Instance, _type: string, prevProps: Props, nextProps: Props): void => {
        validateAnchorMoves(instance);

        if (prevProps !== nextProps && instance.kind !== PROP_KIND) {
            const { props } = instance;
            updateInstance(instance, props, keepAnimatedProps(props, prevProps, nextProps));
        }
    },
    hideInstance: (instance: Instance): void => {
        hideNode(instance);
    },
    unhideInstance: (instance: Instance): void => {
        for (const node of subtree(instance).filter(isElement)) {
            deferSignals(node);
        }

        revealNode(instance);

        for (const revealed of subtree(instance)) {
            throwPlacementError(revealed);
        }
    },
    hideTextInstance: (textInstance: TextNode): void => {
        hideNode(textInstance);
    },
    unhideTextInstance: (textInstance: TextNode): void => {
        revealNode(textInstance);
    },
    detachDeletedInstance: (instance: Instance): void => {
        const removal = removals.get(instance);

        if (removal !== undefined) {
            removal.isCleanedUp = true;
            settleRemoval(removal);
        }
    },
    getInstanceFromNode: (): null => null,
    beforeActiveInstanceBlur: (): void => undefined,
    afterActiveInstanceBlur: (): void => undefined,
    prepareScopeUpdate: (): void => undefined,
    getInstanceFromScope: (): null => null,
    setCurrentUpdatePriority: (next: number): void => {
        priority.set(next);
    },
    getCurrentUpdatePriority: (): number => priority.get(),
    resolveUpdatePriority: (): number => (priority.get() === NoEventPriority ? DefaultEventPriority : priority.get()),
    resetFormInstance: (): void => undefined,
    requestPostPaintCallback: (): void => undefined,
    shouldAttemptEagerTransition: (): boolean => false,
    trackSchedulerEvent: (): void => undefined,
    resolveEventType: (): null => null,
    resolveEventTimeStamp: (): number => -1,
    maySuspendCommit: (): boolean => false,
    maySuspendCommitOnUpdate: (): boolean => false,
    maySuspendCommitInSyncRender: (): boolean => false,
    preloadInstance: (): boolean => true,
    startSuspendingCommit: (): void => undefined,
    suspendInstance: (): void => undefined,
    suspendOnActiveViewTransition: (): void => undefined,
    measureInstance: (): null => null,
    wasInstanceInViewport: (): boolean => false,
    applyViewTransitionName: (): void => undefined,
    restoreViewTransitionName: (): void => undefined,
    startViewTransition: commitWithoutAnimating,
    createViewTransitionInstance: (name: string): { name: string } => ({ name }),
    createFragmentInstance: (): never => {
        throw new Error(
            "GTKX does not support a ref on a <Fragment>. Put the ref on an element inside the Fragment, or on one around it.",
        );
    },
    waitForCommitToBeReady: (): null => null,
    getSuspendedCommitReason: (): null => null,
    NotPendingTransition: null,
    extraDevToolsConfig: process.env.NODE_ENV === "production" ? null : inspectionConfig,
    bindToConsole: (): (() => void) => () => undefined,
    HostTransitionContext: createContext(null),
};

const reconciler: ReactReconciler.Reconciler<HostContainer, Instance, TextNode, unknown, unknown, object | null> =
    ReactReconciler(hostConfig);

const REMOVAL_SIGNALS: ReadonlySet<string> = new Set([
    "drag-cancel",
    "drag-end",
    "teardown",
    "unbind",
    "unmap",
    "unrealize",
]);

function createPriorityTracker(): PriorityTracker {
    let current: number = NoEventPriority;

    return {
        get: () => current,
        set: (next) => {
            current = next;
        },
        withDiscrete: (fn) => {
            const previous = current;
            current = DiscreteEventPriority;

            try {
                return fn();
            } finally {
                current = previous;
            }
        },
    };
}

function commitWithoutAnimating(
    _suspendedState: unknown,
    _container: HostContainer,
    _transitionTypes: string[] | null,
    commitMutations: () => void,
    commitLayoutEffects: () => void,
    _measureMutations: () => void,
    commitSpawnedWork: () => void,
    _flushPassiveEffects: () => unknown,
    _reportError: (error: unknown) => void,
    _reportBlocked: ((reason: string) => void) | null,
    finishAnimation: (() => void) | null,
): null {
    commitMutations();
    commitLayoutEffects();
    finishAnimation?.();
    commitSpawnedWork();

    return null;
}

const restoreAfterEvent = (): void => {
    controlledRestore.isScheduled = false;
    reconciler.flushSyncWork();
    restoreControlledProps();
    settleHistory();
};

const isMutatingTree = (): boolean => treeMutation.container !== null;

const dispatchEvent: Dispatch = (fn) => {
    const result = priority.withDiscrete(fn);

    if ((hasControlledChanges() || hasUnsettledHistory()) && !controlledRestore.isScheduled) {
        controlledRestore.isScheduled = true;
        queueMicrotask(restoreAfterEvent);
    }

    return result;
};

const removedChildren = (instance: ElementNode): AnyNode[] =>
    childNodes(instance).filter((child) => !instance.externalChildren.has(child));

const detachElement = (instance: ElementNode): void => {
    releaseTextResource(instance);

    for (const child of removedChildren(instance)) {
        detachSubtree(child);
    }

    teardownPlacements(instance, true);
    instance.children = instance.children.filter((child) => instance.externalChildren.has(child));
    instance.content = instance.content.filter((child) => instance.externalChildren.has(child));
    instance.propChildren.clear();

    if (instance.object instanceof Gtk.Widget) {
        releaseCssClasses(instance.object, instance);
        releaseStyle(instance.object);
    }
};

const detachSubtree = (instance: AnyNode): void => {
    if (instance.kind === ELEMENT_KIND) {
        detachElement(instance);

        return;
    }

    for (const child of childNodes(instance)) {
        detachSubtree(child);
    }
};

const removedNodes = (node: AnyNode): AnyNode[] => [
    node,
    ...(node.kind === ELEMENT_KIND ? removedChildren(node) : childNodes(node)).flatMap(removedNodes),
];

const isElement = (node: AnyNode): node is ElementNode => node.kind === ELEMENT_KIND;

const signalTargets = (node: AnyNode): SignalTarget[] => {
    if (node.kind === ELEMENT_KIND) {
        return [node];
    }

    return node.kind === LAZY_KIND && node.adopted !== null ? [lazyTarget(node, node.adopted)] : [];
};

const releaseListModel = (object: GObject.Object): void => {
    if (
        isChoice(object) ||
        object instanceof Gtk.ListView ||
        object instanceof Gtk.GridView ||
        object instanceof Gtk.ColumnView
    ) {
        writeProperty(object, "model", null);
    }
};

const releaseColumn = (object: GObject.Object): void => {
    if (object instanceof Gtk.ColumnViewColumn) {
        object.setFactory(null);
    }
};

const releaseTabs = (object: GObject.Object): void => {
    if (object instanceof Adw.InlineViewSwitcher) {
        object.setStack(null);
    }
};

const discardedNodes = (node: AnyNode): AnyNode[] =>
    node.kind === ELEMENT_KIND ? removedNodes(node) : childNodes(node).flatMap(discardedNodes);

const isListItemFactory = ({ object }: SignalTarget): boolean => object instanceof Gtk.ListItemFactory;

const releaseTextResources = (node: AnyNode): void => {
    if (node.kind !== ELEMENT_KIND) {
        return;
    }

    releaseTextResource(node);

    if (node.contentKind === "tag") {
        for (const child of node.content) {
            releaseTextResources(child);
        }
    }
};

const disconnectControllers = (targets: readonly SignalTarget[]): void => {
    for (const target of targets) {
        if (target.object instanceof Gtk.EventController) {
            disconnectAllHandlers(target, pendingEndSignals(target.object));
        }
    }
};

const disconnectRemoved = (target: SignalTarget): void => {
    const window = findOwnWindow(target.object);

    if (window !== null) {
        destroyWindow(window, target);
    } else if (!isListItemFactory(target)) {
        disconnectAllHandlers(target, pendingEndSignals(target.object));
    }
};

const releaseSubtree = (child: AnyNode): void => {
    const objects = discardedNodes(child)
        .flatMap(signalTargets)
        .map(({ object }) => object);

    for (const object of objects) {
        releaseTabs(object);
    }

    detachSubtree(child);

    for (const object of objects) {
        releaseListModel(object);
        releaseColumn(object);
        releaseMenus(object);
    }
};

const releaseNode = (node: AnyNode, adopted: Removal["adopted"]): void => {
    if (node.kind === ELEMENT_KIND) {
        disconnectAllHandlers(node);
        releaseProps(node, node.object);
    } else if (node.kind === LAZY_KIND) {
        releaseProps(node, adopted.get(node) ?? null);
    }
};

const tearDown = ({ child, nodes, adopted, container }: Removal): void => {
    settleCommit(container, () => {
        runCommitWork(child, releaseSubtree);

        for (const node of nodes) {
            runCommitWork(node, () => {
                releaseNode(node, adopted);
            });

            node.parent = null;
        }

        flushRemovedPages();
        flushMenus();
        forgetPlaces();
        flushTextHosts(rewriteProps);
    });
};

const settleRemoval = (removal: Removal): void => {
    if (!removal.isTakenOut || !removal.isCleanedUp) {
        return;
    }

    removals.delete(removal.child);

    queueMicrotask(() => {
        tearDown(removal);
    });
};

const takeOut = (removal: Removal, detach: () => void): void => {
    const { child, nodes } = removal;
    const targets = nodes.flatMap(signalTargets);

    for (const node of nodes.filter(isElement)) {
        discardAccessible(node);
    }

    releaseTextResources(child);
    disconnectControllers(targets);
    detach();

    for (const target of targets) {
        disconnectRemoved(target);
    }

    child.parent = null;
    removal.isTakenOut = true;
    settleRemoval(removal);
};

const adoptedObjects = (nodes: readonly AnyNode[]): ReadonlyMap<LazyNode, GObject.Object> =>
    new Map(nodes.flatMap((node) => (node.kind === LAZY_KIND && node.adopted !== null ? [[node, node.adopted]] : [])));

const createRemoval = (child: AnyNode): Removal => {
    const nodes = removedNodes(child);

    const removal: Removal = {
        child,
        nodes,
        adopted: adoptedObjects(nodes),
        container: treeMutation.container,
        isTakenOut: false,
        isCleanedUp: false,
    };

    removals.set(child, removal);

    return removal;
};

const disconnectForRemoval = (targets: readonly SignalTarget[]): void => {
    for (const target of targets) {
        disconnectHandlersExcept(target, REMOVAL_SIGNALS);
    }
};

const passFocus = (child: AnyNode, targets: readonly SignalTarget[]): Adw.TabView | null => {
    const closingView = whileSilenced(targets, () => releaseFocus(child));

    if (closingView !== null) {
        disconnectForRemoval(targets);
    }

    return closingView;
};

const removeSubtree = (child: AnyNode, detach: () => void): void => {
    const removal = createRemoval(child);
    const targets = removal.nodes.flatMap(signalTargets);
    const isLeaving = child.kind === ELEMENT_KIND && isDismissedPage(child.object);

    for (const node of removal.nodes.filter(isElement)) {
        leaveHeldValues(node);
    }

    if (isLeaving) {
        detach();
    }

    const closingView = isLeaving ? null : passFocus(child, targets);

    const remove = (): void => {
        takeOut(removal, isLeaving ? () => undefined : detach);

        if (closingView !== null) {
            recoverFocus(closingView);
        }
    };

    if (removeOnceClosed(child, remove)) {
        disconnectForRemoval(targets);
    } else {
        remove();
    }
};

const runMountCallback = ({ object, props }: ElementNode): void => {
    (props.runOnMount as ((object: GObject.Object) => void) | undefined)?.(object);
};

const commitInserted = (node: AnyNode): void => {
    if (node.kind === ELEMENT_KIND && !isUncommitted(node)) {
        return;
    }

    for (const child of childNodes(node)) {
        commitInserted(child);
    }

    if (node.kind === LAZY_KIND && node.isParentOwned) {
        commitParentOwned(node);
    } else if (node.kind === LAZY_KIND && isUncommitted(node)) {
        placeMounting(node, () => {
            commitLazy(node);
        });
    } else if (node.kind === ELEMENT_KIND) {
        elementNodes.set(node.object, node);
        commitElement(node);
        commitAttaches(node);

        placeMounting(node, () => {
            runMountCallback(node);
        });

        queueSlotCheck(node);
    }
};

const insertSubtree = (child: AnyNode, attach: () => void): void => {
    const isMounted = isMounting(child);
    commitInserted(child);

    if (isMounted) {
        placeMounting(child, attach);
    } else {
        attach();
    }
};

const updateElement = (node: ElementNode, prev: Props, next: Props): void => {
    if (didRefusePropChange(node.typeName, prev, next)) {
        return;
    }

    if (getMenus(node.object).length > 0) {
        flushMenus();
    }

    applyElementProps(node, prev, next);

    if (prev.layoutManager !== next.layoutManager) {
        readoptLayoutChildren(node);
    }

    if (prev.visible === false && next.visible !== false) {
        queueDroppedCheck(node.object);
    }
};

const updateLazy = (node: LazyNode, prev: Props, next: Props): void => {
    if (!node.isParentOwned) {
        refuseUnknownLazyProps(node.typeName, givenPropNames(next));
    }

    if (didRefusePropChange(node.typeName, prev, next)) {
        return;
    }

    node.props = next;

    if (node.adopted !== null) {
        applyAdoptedProps(node, node.adopted, prev, next);
    }
};

const updateInstance = (instance: ElementNode | LazyNode, prev: Props, next: Props): void => {
    if (instance.kind === ELEMENT_KIND) {
        updateElement(instance, prev, next);
    } else {
        updateLazy(instance, prev, next);
    }
};

const getContainerObject = (container: HostContainer): GObject.Object | null => {
    const target = container instanceof RenderRoot ? container.container : container;

    return isRootElement(target) ? null : target;
};

const attachToContainer = (container: HostContainer, child: AnyNode, before: AnyNode | null): void => {
    const object = getContainerObject(container);

    insertSubtree(child, () => {
        if (object !== null) {
            const parent = getOrCreateContainerNode(object);
            parent.externalChildren.add(child);
            attachChild(parent, child, before);
        } else if (isBoundaryHidden(child)) {
            syncVisibility(child);
        }
    });
};

const detachFromContainer = (container: HostContainer, child: AnyNode): void => {
    const object = getContainerObject(container);

    removeSubtree(child, () => {
        if (object !== null) {
            const parent = getOrCreateContainerNode(object);
            detachChild(parent, child);
            parent.externalChildren.delete(child);
        }
    });
};

function getPublicInstance(instance: Instance): object | null {
    if (instance.kind === ELEMENT_KIND) {
        return instance.object;
    }

    if (instance.kind === LAZY_KIND && instance.isParentOwned) {
        return instance.adopted;
    }

    return instance;
}

const adoptContainer = (container: GObject.Object): ElementNode => {
    const name = typeName(getClassType(container.constructor as AnyClass));

    if (name === null) {
        throw new Error("Cannot adopt a container whose GType has no registered name");
    }

    return createElementNode(name, container, dispatchEvent, null);
};

const getOrCreateContainerNode = (container: GObject.Object): ElementNode =>
    elementNodes.getOrInsertComputed(container, adoptContainer);

const hidesChildNamed = (object: GObject.Object, name: unknown): boolean =>
    elementNodes
        .get(object)
        ?.children.some((child) => child.kind !== TEXT_KIND && child.props.name === name && isBoundaryHidden(child)) ===
    true;

const routedObject = (node: PropNode | undefined): GObject.Object | null => {
    const [child] = node?.children ?? [];

    return child === undefined ? null : nodeObject(child);
};

const givenPropNames = (props: Props): string[] => [
    ...Object.keys(props).filter((name) => !isEmptyNode(props[name])),
    ...routedPropElements(props).map((element) => element.props.propName),
];

const constructOnlyRoutedObjects = (type: string, props: Props): Props => {
    const info = typeInfoFor(type);
    const objects: Props = {};

    for (const element of routedPropElements(props)) {
        const { propName } = element.props;

        const isConstructed =
            info.constructOnly.has(propName) || (info.createProps.has(propName) && canPlaceElement(info, propName));

        const object = isConstructed ? routedObject(propNodes.get(element.props)) : null;

        if (object !== null) {
            objects[propName] = object;
        }
    }

    return objects;
};

const takesText = (context: HostContext, type: string): boolean =>
    type !== Prop && !context.isParentOwned && canAcceptText(typeInfoFor(type).contentKind);

const createNode = (type: string, props: Props, isParentOwned: boolean): Instance => {
    if (type === Prop || type === ParentOwnedProp) {
        const propNode = createPropNode(props.propName as string);
        propNodes.set(props, propNode);

        return propNode;
    }

    if (isParentOwned) {
        return createLazyNode(type, props, dispatchEvent, true);
    }

    const routedObjects = constructOnlyRoutedObjects(type, props);
    const node = resolveElementNode(type, props, dispatchEvent, routedObjects);

    if (node.kind === LAZY_KIND) {
        refuseUnknownLazyProps(type, givenPropNames(props));
        markUncommitted(node);
    }

    if (node.kind === ELEMENT_KIND) {
        if (node.object instanceof Gtk.Window) {
            trackWindow(node, node.object);
        }

        recordConstructedSlots(node, routedObjects);
        applyElementProps(node, {}, props, node.props);
    }

    return node;
};

export { dispatchEvent, getOrCreateContainerNode, hidesChildNamed, isMutatingTree, reconciler, type InspectionConfig };
