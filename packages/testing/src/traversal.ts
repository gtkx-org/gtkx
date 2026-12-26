import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, getInstanceType, typeIsA } from "@gtkx/runtime";

/**
 * A scope that resolves to a single root widget: the widget itself, the widget a controller or
 * layout manager is attached to, or a list item's or header's child.
 */
type QueryContainer = Gtk.Accessible | Gtk.EventController | Gtk.LayoutManager | Gtk.ListItem | Gtk.ListHeader;
/**
 * A scope that queries and traversal can run against: a widget, an event
 * controller, a layout manager, a list item or header, an application, or the
 * sentinel representing all current toplevel windows.
 */
type Container = QueryContainer | Gtk.Application | typeof TOPLEVELS;
type WidgetClass<T extends object> = abstract new (...args: never[]) => T;
type ChildContainer = Pick<Gtk.Widget, "getFirstChild">;

/** Container sentinel that widens a query to every toplevel window currently open. */
const TOPLEVELS: unique symbol = Symbol("gtkx.toplevels");
const nativeWidgetTypes: Map<bigint, boolean> = new Map();
/**
 * The accessible parent of each object found that is not a widget, kept for as long as the object is: a label's link
 * takes its name from its label, and does not keep the label itself.
 */
const accessibleParents: WeakMap<Gtk.Accessible, Gtk.Accessible> = new WeakMap();

const isApplication = (container: Container): container is Gtk.Application => container instanceof Gtk.Application;
const isAnyWidget = (): boolean => true;
const isOnScreen = (widget: Gtk.Widget): boolean => widget.getMapped();

const isNativeWidget = (widget: Gtk.Widget): boolean => {
    const type = getInstanceType(widget);
    const cached = nativeWidgetTypes.get(type);

    if (cached !== undefined) {
        return cached;
    }

    const isNative = typeIsA(type, getClassType(Gtk.Native));
    nativeWidgetTypes.set(type, isNative);

    return isNative;
};

const traverseWidgetTree = function* (
    root: Gtk.Widget,
    isIncluded: (widget: Gtk.Widget) => boolean,
): Generator<Gtk.Widget> {
    if (isIncluded(root)) {
        yield root;
    }

    let child = root.getFirstChild();

    while (child) {
        yield* traverseWidgetTree(child, isIncluded);
        child = child.getNextSibling();
    }
};

const children = function* (widget: ChildContainer): Generator<Gtk.Widget> {
    let child = widget.getFirstChild();

    while (child) {
        yield child;
        child = child.getNextSibling();
    }
};

const descendants = function* (widget: Gtk.Widget): Generator<Gtk.Widget> {
    const tree = traverseWidgetTree(widget, isAnyWidget);
    tree.next();
    yield* tree;
};

const accessibleChildren = function* (accessible: Gtk.Accessible): Generator<Gtk.Accessible> {
    let child = accessible.getFirstAccessibleChild();

    while (child) {
        yield child;
        child = child.getNextAccessibleSibling();
    }
};

/** The accessible objects that are not widgets which a widget or another accessible object exposes. */
const exposedAccessibles = function* (accessible: Gtk.Accessible): Generator<Gtk.Accessible> {
    for (const child of accessibleChildren(accessible)) {
        if (!(child instanceof Gtk.Widget)) {
            accessibleParents.set(child, accessible);
            yield child;
            yield* exposedAccessibles(child);
        }
    }
};

/** The widget that exposes an accessible object: the object itself when it is a widget, or its nearest widget parent. */
const owningWidget = (accessible: Gtk.Accessible): Gtk.Widget | null => {
    let current: Gtk.Accessible | null = accessible;

    while (current !== null && !(current instanceof Gtk.Widget)) {
        current = current.getAccessibleParent();
    }

    return current;
};

const ancestors = function* (widget: Gtk.Widget): Generator<Gtk.Widget> {
    let parent = widget.getParent();

    while (parent) {
        yield parent;
        parent = parent.getParent();
    }
};

const ancestorFor = <T extends object>(widget: Gtk.Widget, type: WidgetClass<T>): T | null => {
    for (const ancestor of ancestors(widget)) {
        if (ancestor instanceof type) {
            return ancestor;
        }
    }

    return null;
};

const mappedWidgets = function* (widget: Gtk.Widget, isParentMapped: boolean): Generator<Gtk.Widget> {
    const isMapped = (isParentMapped || isNativeWidget(widget)) && isOnScreen(widget);

    if (isMapped) {
        yield widget;
    }

    for (const child of children(widget)) {
        yield* mappedWidgets(child, isMapped);
    }
};

const nearestSiblings = function* (widget: Gtk.Widget): Generator<Gtk.Widget> {
    let previous = widget.getPrevSibling();
    let next = widget.getNextSibling();

    while (previous || next) {
        if (previous) {
            yield previous;
            previous = previous.getPrevSibling();
        }

        if (next) {
            yield next;
            next = next.getNextSibling();
        }
    }
};

const surroundings = function* (widget: Gtk.Widget): Generator<Gtk.Widget> {
    yield widget;
    let branch = widget;

    for (const ancestor of ancestors(widget)) {
        yield ancestor;

        for (const sibling of nearestSiblings(branch)) {
            yield* traverseWidgetTree(sibling, isAnyWidget);
        }

        branch = ancestor;
    }
};

const relationCandidates = function* (widget: Gtk.Widget): Generator<Gtk.Widget> {
    yield* widget.listMnemonicLabels();
    yield* descendants(widget);
    const root = widget.getRoot();

    if (root instanceof Gtk.Widget) {
        yield* surroundings(widget);
    }

    for (const toplevel of Gtk.Window.listToplevels()) {
        if (toplevel !== root) {
            yield* traverseWidgetTree(toplevel, isAnyWidget);
        }
    }
};

const lineage = (widget: Gtk.Widget): Gtk.Widget[] => [...ancestors(widget)].reverse().concat(widget);

const isLaterSibling = (widget: Gtk.Widget, sibling: Gtk.Widget): boolean => {
    for (let next = sibling.getNextSibling(); next; next = next.getNextSibling()) {
        if (next === widget) {
            return true;
        }
    }

    return false;
};

const compareTreeOrder = (first: Gtk.Widget, second: Gtk.Widget): number => {
    const firstLineage = lineage(first);
    const secondLineage = lineage(second);
    const depth = firstLineage.findIndex((ancestor, index) => ancestor !== secondLineage[index]);
    const firstBranch = firstLineage[depth];
    const secondBranch = secondLineage[depth];

    if (firstBranch === undefined || secondBranch === undefined) {
        return firstBranch === undefined ? -1 : 1;
    }

    if (depth === 0) {
        const windows = Gtk.Window.listToplevels().toReversed();

        return windows.indexOf(firstBranch) - windows.indexOf(secondBranch);
    }

    return isLaterSibling(secondBranch, firstBranch) ? -1 : 1;
};

/**
 * Orders relation targets found among {@link relationCandidates}: the widget's mnemonic labels and descendants keep
 * the order they were found in, and the other targets, found nearest first, follow in tree order, with windows in the
 * order they were created, as the accessibility tree lists them.
 */
const sortRelationTargets = (widget: Gtk.Widget, targets: Gtk.Widget[]): Gtk.Widget[] => {
    if (targets.length < 2) {
        return targets;
    }

    const mnemonicLabels = new Set(widget.listMnemonicLabels());
    const isNear = (target: Gtk.Widget): boolean => mnemonicLabels.has(target) || target.isAncestor(widget);

    return [...targets.filter(isNear), ...targets.filter((target) => !isNear(target)).sort(compareTreeOrder)];
};

const resolveRoot = (container: QueryContainer): Gtk.Widget | null => {
    if (container instanceof Gtk.Widget) {
        return container;
    }

    if (container instanceof Gtk.EventController) {
        return container.getWidget();
    }

    if (container instanceof Gtk.LayoutManager) {
        return container.getWidget();
    }

    if (container instanceof Gtk.ListItem || container instanceof Gtk.ListHeader) {
        return container.getChild();
    }

    throw new TypeError("Query container must resolve to a Gtk.Widget");
};

const roots = function* (container: Container): Generator<Gtk.Widget> {
    if (container === TOPLEVELS) {
        yield* Gtk.Window.listToplevels();

        return;
    }

    if (isApplication(container)) {
        yield* container.getWindows();

        return;
    }

    const root = resolveRoot(container);

    if (root) {
        yield root;
    }
};

const traverse = function* (container: Container): Generator<Gtk.Widget> {
    for (const root of roots(container)) {
        yield* mappedWidgets(root, true);
    }
};

/** Every mapped widget in a container, each followed by the accessible objects that are not widgets it exposes. */
const traverseAccessibles = function* (container: Container): Generator<Gtk.Accessible> {
    for (const widget of traverse(container)) {
        yield widget;
        yield* exposedAccessibles(widget);
    }
};

const findAll = (container: Container, isMatch: (node: Gtk.Widget) => boolean): Gtk.Widget[] => {
    const results: Gtk.Widget[] = [];

    for (const node of traverse(container)) {
        if (isMatch(node)) {
            results.push(node);
        }
    }

    return results;
};

export {
    TOPLEVELS,
    accessibleChildren,
    ancestorFor,
    ancestors,
    children,
    descendants,
    exposedAccessibles,
    findAll,
    isNativeWidget,
    isOnScreen,
    owningWidget,
    relationCandidates,
    roots,
    sortRelationTargets,
    traverse,
    traverseAccessibles,
    type ChildContainer,
    type Container,
};
