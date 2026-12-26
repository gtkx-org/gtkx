import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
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
    assertPropsCanChange,
    commitElement,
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
    isEmptyNode,
    keepAnimatedProps,
    refuseUnknownLazyProps,
    leaveHeldValues,
    releaseFunctions,
    releaseHandovers,
    restorePageNames,
    restoreControlledProps,
    rewriteProps,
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
import { flushEditing, focusEditing, releaseFocus } from "./focus.js";
import { resolveElementNode } from "./instance.js";
import { flushMenus, forgetPlaces, getMenus, releaseMenus } from "./menu-places.js";
import { typeInfoFor } from "./metadata.js";
import {
    type AnyNode,
    childNodes,
    createElementNode,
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
    disconnectAllHandlers,
    disconnectHandlersExcept,
    type EndSignals,
    scheduleQueuedNotifies,
    whileInserting,
    whileRendering,
    whileSilenced,
} from "./signals.js";
import { flushStyles, releaseCssClasses, releaseStyle } from "./style.js";
import {
    canAcceptText,
    enclosingHost,
    flushTextHosts,
    hasUnsettledHistory,
    markTextDirty,
    releaseTextResource,
    settleHistory,
    textRestrictionError,
    validateAnchorMoves,
    validateContentMix,
} from "./text.js";

/** A container React passes to the host config: that of a portal, or a render root. */
type HostContainer = Container | RenderRoot;

/** Whether the parent of an instance configures an object it owns with it, and whether that parent refuses text. */
type HostContext = { isParentOwned: boolean; refusesText: boolean };

/**
 * The translation between host instances and the objects they create, which the renderer gives React DevTools as
 * `rendererConfig` in development so a development tool can highlight and pick widgets.
 */
type InspectionConfig = {
    /** The widget a host instance created, or the nearest widgets below it when it created none. */
    getWidgetsForInstance: (instance: AnyNode) => Gtk.Widget[];
    /** The host instance the renderer keeps for an object, or `null` when it keeps none. */
    getInstanceForObject: (object: GObject.Object) => AnyNode | null;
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
const treeMutation = { isRunning: false };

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
    prepareForCommit: (): null => {
        treeMutation.isRunning = true;

        return null;
    },
    resetAfterCommit: (containerInfo: HostContainer): void => {
        treeMutation.isRunning = false;
        settleClosingWidgets();
        settleCommit(containerInfo, () => {
            flushGroups();
            releaseHandovers();

            for (const node of flushObjectProps()) {
                runCommitWork(node, readoptLayoutChildren);
            }

            flushReattaches();
            flushSlotClears();

            for (const node of flushHandovers()) {
                runCommitWork(node, readoptLayoutChildren);
            }

            restorePageNames();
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
            flushEditing();
            flushCommittedHooks();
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
    detachDeletedInstance: (): void => undefined,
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

/**
 * Commits an update inside a `<ViewTransition>` at once, as React DOM does in a browser without view transitions, and
 * returns `null` to say that no transition is running.
 */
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

/**
 * Whether React is mutating the tree for a commit. A ref that an insertion effect writes, such as one from
 * `useLatestRef`, can still hold the previous render's value then, while an effect event already runs the new one.
 */
const isMutatingTree = (): boolean => treeMutation.isRunning;

/**
 * Runs `fn`, which calls an application's handler, as an event: React commits the updates it schedules in a microtask
 * rather than in a later scheduler task.
 */
const dispatchEvent: Dispatch = (fn) => {
    const result = priority.withDiscrete(fn);

    if ((hasControlledChanges() || hasUnsettledHistory()) && !controlledRestore.isScheduled) {
        controlledRestore.isScheduled = true;
        queueMicrotask(restoreAfterEvent);
    }

    return result;
};

const SHUTDOWN_SIGNALS: EndSignals = { names: new Set(["shutdown"]), last: "shutdown" };
const DRAG_END_SIGNALS: EndSignals = { names: new Set(["drag-cancel", "drag-end"]), last: "drag-end" };

/** The signals that a removed element still makes its objects emit while a dialog around it closes. */
const REMOVAL_SIGNALS: ReadonlySet<string> = new Set([
    "drag-cancel",
    "drag-end",
    "teardown",
    "unbind",
    "unmap",
    "unrealize",
]);

/** The signals that end the work `object` is doing: a running application's shutdown, or the end of a drag. */
const pendingEndSignals = (object: GObject.Object): EndSignals | null => {
    if (object instanceof Gio.Application && object.getIsRegistered() && !object.getIsRemote()) {
        return SHUTDOWN_SIGNALS;
    }

    return object instanceof Gtk.DragSource && object.getDrag() !== null ? DRAG_END_SIGNALS : null;
};

const removedChildren = (instance: ElementNode): AnyNode[] =>
    childNodes(instance).filter((child) => !instance.externalChildren.has(child));

const detachElement = (instance: ElementNode): void => {
    discardAccessible(instance);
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

/** `node` and the nodes React removes with it. */
const removedNodes = (node: AnyNode): AnyNode[] => [
    node,
    ...(node.kind === ELEMENT_KIND ? removedChildren(node) : childNodes(node)).flatMap(removedNodes),
];

const isElement = (node: AnyNode): node is ElementNode => node.kind === ELEMENT_KIND;

/** The signal target of `node`, if it has one. */
const signalTargets = (node: AnyNode): SignalTarget[] => {
    if (node.kind === ELEMENT_KIND) {
        return [node];
    }

    return node.kind === LAZY_KIND && node.adopted !== null ? [lazyTarget(node, node.adopted)] : [];
};

/**
 * Takes the model from `object` if it is a widget that shows a list model. Such a widget follows its model until it is
 * finalized, and garbage collection can end the widget the model belongs to, such as the stack whose pages it lists,
 * first.
 *
 * TODO: libadwaita 1.9 announces the removal of each page of a tab view, navigation view or toggle group it disposes
 * while the model still counts the pages, and GTK 4.22 does so for a notebook, which crashes a list of them. Remove
 * once releases of both that GTKX requires drop the pages first, as `GtkStack` does.
 * https://github.com/gtkx-org/gtkx/issues/2658
 */
const releaseListModel = (object: GObject.Object): void => {
    if (
        object instanceof Gtk.ListView ||
        object instanceof Gtk.GridView ||
        object instanceof Gtk.ColumnView ||
        object instanceof Gtk.DropDown ||
        object instanceof Adw.ComboRow
    ) {
        object.setModel(null);
    }
};

/**
 * Takes the factory from `object` if it is a column of a column view, and forgets its element, whose props hold the
 * factory too. The factory holds what its cells render, such as the items of the list.
 *
 * TODO: GTK 4.22 never frees the column that gets the focus when the focused one is removed. Remove once a GTK release
 * frees it and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2750
 */
const releaseColumn = (object: GObject.Object): void => {
    if (object instanceof Gtk.ColumnViewColumn) {
        object.setFactory(null);
        elementNodes.delete(object);
    }
};

/**
 * Takes the stack from `object` if it is an inline view switcher, which then drops its tabs. A switcher that keeps its
 * stack builds its tabs again whenever a page of the stack goes.
 *
 * TODO: libadwaita 1.9 never frees the child of a toggle, which is the label and icon of a tab of the switcher, so a
 * behavior of the switcher takes it from the tabs that go. Remove once a libadwaita release frees it and GTKX requires
 * it.
 * https://github.com/gtkx-org/gtkx/issues/2771
 */
const releaseTabs = (object: GObject.Object): void => {
    if (object instanceof Adw.InlineViewSwitcher) {
        object.setStack(null);
    }
};

/**
 * The signal targets that go away with `node`: those of the elements React removes and of the objects these own. An
 * object that belongs to an element which stays is left out, as it stays too.
 */
const discardedTargets = (node: AnyNode): SignalTarget[] =>
    node.kind === ELEMENT_KIND ? removedNodes(node).flatMap(signalTargets) : childNodes(node).flatMap(discardedTargets);

/**
 * Takes `child` apart and out of its parent with `detach`. The handlers of `nodes`, the nodes it removes, do not hear
 * GTKX take the tabs of view switchers, and stay connected while GTK unparents their widgets, so `onUnmap` and
 * `onUnrealize` run, and so do the `onUnbind` and `onTeardown` of the rows of lists. The lists among them then lose
 * their models and the columns their factories, which only the item factories of rows that are still there hear, the
 * menus their entries, and the handlers are disconnected, or for a window once it is destroyed.
 */
const takeOut = (child: AnyNode, nodes: readonly AnyNode[], detach: () => void): void => {
    const removed = nodes.flatMap(signalTargets);
    const discarded = discardedTargets(child);
    whileSilenced(removed, () => {
        for (const { object } of discarded) {
            releaseTabs(object);
        }
    });
    detachSubtree(child);
    detach();
    whileSilenced(
        removed.filter(({ object }) => !(object instanceof Gtk.ListItemFactory)),
        () => {
            for (const { object } of discarded) {
                releaseListModel(object);
                releaseColumn(object);
                releaseMenus(object);
            }
        },
    );

    for (const target of removed) {
        const window = findOwnWindow(target.object);

        if (window === null) {
            disconnectAllHandlers(target, pendingEndSignals(target.object));
        } else {
            destroyWindow(window, target);
        }
    }

    for (const node of nodes) {
        node.parent = null;
    }

    for (const node of nodes.filter(isElement)) {
        releaseFunctions(node);
    }
};

/**
 * Removes `child` as {@link takeOut} says, once the focus has left it, which its handlers do not hear. A dialog that
 * fades out and the elements removed with it stay in place until it has closed, and their handlers then hear only the
 * signals of the removal.
 */
const removeSubtree = (child: AnyNode, detach: () => void): void => {
    const nodes = removedNodes(child);
    const removed = nodes.flatMap(signalTargets);
    whileSilenced(removed, () => {
        releaseFocus(child);
    });

    for (const node of nodes.filter(isElement)) {
        leaveHeldValues(node);
    }

    const remove = (): void => {
        takeOut(child, nodes, detach);
    };

    if (removeOnceClosed(child, remove)) {
        for (const target of removed) {
            disconnectHandlersExcept(target, REMOVAL_SIGNALS);
        }
    } else {
        remove();
    }
};

/**
 * Commits the instances React commits for the first time by inserting `node`, children first: each element, lazy
 * node and parent-owned node queues the work the end of the commit does for it, and each element has its slots checked
 * in development. An element React committed before, and the instances below it, are left alone. Returns the elements
 * it commits.
 */
const commitInserted = (node: AnyNode): ElementNode[] => {
    if (node.kind === ELEMENT_KIND && !isUncommitted(node)) {
        return [];
    }

    const inserted = childNodes(node).flatMap(commitInserted);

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
        queueSlotCheck(node);

        return [node, ...inserted];
    }

    return inserted;
};

/**
 * Commits the instances React inserts with `child`, then places it with `attach`, holding the signals of the inserted
 * widgets as {@link whileInserting} says, and keeping an error for the instance it is about as
 * {@link keepPlacementError} says.
 */
const insertSubtree = (child: AnyNode, attach: () => void): void => {
    const place = isMounting(child)
        ? () => {
              placeMounting(child, attach);
          }
        : attach;

    whileInserting(
        commitInserted(child).filter((node) => node.object instanceof Gtk.Widget),
        place,
    );
};

const updateInstance = (instance: ElementNode | LazyNode, prev: Props, next: Props): void => {
    if (instance.kind === ELEMENT_KIND) {
        assertPropsCanChange(instance.typeName, prev, next);

        if (getMenus(instance.object).length > 0) {
            flushMenus();
        }

        applyElementProps(instance, prev, next);

        if (prev.layoutManager !== next.layoutManager) {
            readoptLayoutChildren(instance);
        }

        if (prev.visible === false && next.visible !== false) {
            queueDroppedCheck(instance.object);
        }

        return;
    }

    if (instance.kind === LAZY_KIND) {
        if (!instance.isParentOwned) {
            refuseUnknownLazyProps(instance.typeName, givenPropNames(next));
        }

        assertPropsCanChange(instance.typeName, prev, next);
        instance.props = next;

        if (instance.adopted !== null) {
            applyAdoptedProps(instance, instance.adopted, prev, next);
        }
    }
};

/** The object React renders into through `container`, or `null` at the top level. */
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

/** Whether a boundary hides the child of `object` that is given `name`, which `object` may not hold meanwhile. */
const hidesChildNamed = (object: GObject.Object, name: unknown): boolean =>
    elementNodes
        .get(object)
        ?.children.some((child) => child.kind !== TEXT_KIND && child.props.name === name && isBoundaryHidden(child)) ===
    true;

const routedObject = (node: PropNode | undefined): GObject.Object | null => {
    const [child] = node?.children ?? [];

    return child === undefined ? null : nodeObject(child);
};

/** The names of the props whose value is not an empty node, the props routed to children included. */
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

/** Whether an element of `type`, whose surroundings `context` describes, takes text children. */
const takesText = (context: HostContext, type: string): boolean =>
    type !== Prop && !context.isParentOwned && canAcceptText(typeInfoFor(type).contentKind);

const createNode = (type: string, props: Props, isParentOwned: boolean): Instance => {
    if (type === Prop || type === ParentOwnedProp) {
        const propNode = createPropNode(props.propName as string);
        propNodes.set(props, propNode);

        return propNode;
    }

    const routedObjects = constructOnlyRoutedObjects(type, props);
    const node = resolveElementNode(type, props, dispatchEvent, routedObjects, isParentOwned);

    if (node.kind === LAZY_KIND && !isParentOwned) {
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
