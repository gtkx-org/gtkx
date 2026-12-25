import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, type SignalHandler, typeFromName, typeIsA } from "@gtkx/runtime";
import type { ElementBehavior, Props } from "./registry.js";

type ContentKind = "label" | "buffer" | "tag" | "anchor";
type HandlerRecord = {
    signal: string;
    handler: SignalHandler;
    wrapped: SignalHandler;
    isBlockable: boolean;
    object: GObject.Object;
    owner: SignalTarget;
};
type Dispatch = <T>(fn: () => T) => T;

type SignalTarget = {
    object: GObject.Object;
    handlers: Map<string, HandlerRecord>;
    typeName: string;
    dispatch: Dispatch;
};

type PlacedChild = {
    node: PlaceableNode;
    object: GObject.Object;
    typeName: string;
    adopted: GObject.Object | null;
    slot: string;
    behavior: ElementBehavior | null;
    attachOrder: number;
};

type ElementNode = SignalTarget & {
    kind: typeof ELEMENT_KIND;
    props: Props;
    children: ElementChild[];
    propChildren: Set<PropNode>;
    placements: Map<string, PlacedChild[]>;
    externalChildren: Set<AnyNode>;
    ownedClasses: Set<string>;
    behaviorProps: Set<string>;
    parent: ParentNode | null;
    content: ContentChild[];
    contentKind: ContentKind | null;
    bufferView: Gtk.TextView | null;
    bufferEditable: Gtk.Editable | null;
};

type PropNode = {
    kind: typeof PROP_KIND;
    slot: string;
    children: PlaceableNode[];
    parent: ElementNode | LazyNode | null;
};

type LazyNode = {
    kind: typeof LAZY_KIND;
    typeName: string;
    props: Props;
    children: PlaceableNode[];
    parent: ParentNode | null;
    adopted: GObject.Object | null;
    handlers: Map<string, HandlerRecord>;
    dispatch: Dispatch;
    adoptionListeners: Set<() => void>;
    propChildren: Set<PropNode>;
    propertyHost: ElementNode | null;
    isParentOwned: boolean;
};

type TextNode = {
    kind: typeof TEXT_KIND;
    text: string;
    parent: ParentNode | null;
};

type PlaceableNode = ElementNode | LazyNode;
type ParentNode = ElementNode | PropNode | LazyNode;
type ContentChild = TextNode | ElementNode;
type ElementChild = PlaceableNode | TextNode;
type Instance = ElementNode | PropNode | LazyNode;
type AnyNode = Instance | TextNode;

const ELEMENT_KIND = "element";
const PROP_KIND = "prop";
const TEXT_KIND = "text";
const LAZY_KIND = "lazy";
const DEFAULT_SLOT = "children";

const createPropNode = (slot: string): PropNode => ({
    kind: PROP_KIND,
    slot,
    children: [],
    parent: null,
});

const createLazyNode = (typeName: string, props: Props, dispatch: Dispatch, isParentOwned: boolean): LazyNode => ({
    kind: LAZY_KIND,
    typeName,
    props,
    children: [],
    parent: null,
    adopted: null,
    handlers: new Map(),
    dispatch,
    adoptionListeners: new Set(),
    propChildren: new Set(),
    propertyHost: null,
    isParentOwned,
});

const createElementNode = (
    typeName: string,
    object: GObject.Object,
    dispatch: Dispatch,
    contentKind: ContentKind | null,
): ElementNode => ({
    kind: ELEMENT_KIND,
    typeName,
    object,
    props: {},
    children: [],
    propChildren: new Set(),
    handlers: new Map(),
    placements: new Map(),
    externalChildren: new Set(),
    ownedClasses: new Set(),
    behaviorProps: new Set(),
    parent: null,
    content: [],
    contentKind,
    bufferView: null,
    bufferEditable: null,
    dispatch,
});

const createTextNode = (text: string): TextNode => ({ kind: TEXT_KIND, text, parent: null });

const leafElement = (node: PlaceableNode): ElementNode | null => {
    if (node.kind !== LAZY_KIND) {
        return node;
    }

    const child = node.children.at(-1);

    return child === undefined ? null : leafElement(child);
};

const nodeObject = (node: PlaceableNode): GObject.Object | null => leafElement(node)?.object ?? null;

/** Whether `node` configures the layout child that the layout manager of its widget's parent keeps for that widget. */
const isLayoutChildNode = (node: AnyNode): node is LazyNode =>
    node.kind === LAZY_KIND && typeIsA(typeFromName(node.typeName), getClassType(Gtk.LayoutChild));

/** Whether `node` configures the page that a container creates for its child. */
const isPageNode = (node: AnyNode): node is LazyNode => node.kind === LAZY_KIND && !isLayoutChildNode(node);

/** The children React rendered below `node`, including those that nothing holds, such as a stack page with no child. */
const childNodes = (node: AnyNode): AnyNode[] => {
    if (node.kind === TEXT_KIND) {
        return [];
    }

    return node.kind === PROP_KIND ? node.children : [...node.children, ...node.propChildren];
};

/** The node of each element React committed, and of each object that content was rendered into, by its object. */
const elementNodes: WeakMap<GObject.Object, ElementNode> = new WeakMap();
const uncommittedNodes: WeakMap<SignalTarget | LazyNode, number> = new WeakMap();
const commits = { count: 0 };

/**
 * Records that React created `node` but has not committed it. Nothing queues work for such a node, and its handlers
 * hear only the signals the render that creates it makes its object emit, so a render React abandons leaves no effect
 * behind once it ends.
 */
const markUncommitted = (node: ElementNode | LazyNode): void => {
    uncommittedNodes.set(node, commits.count);
};

/** Records that React finished a commit, after which the nodes it left uncommitted belong to no render in progress. */
const countCommit = (): void => {
    commits.count += 1;
};

/** Whether `target` is a node React created, and has neither committed nor finished a commit since. */
const isFromCurrentRender = (target: SignalTarget | LazyNode): boolean =>
    uncommittedNodes.get(target) === commits.count;

/** Whether `target` is a node React created but has not committed yet. */
const isUncommitted = (target: SignalTarget | LazyNode): boolean => uncommittedNodes.has(target);

/** Whether React has yet to insert `node`, or the instance above it that it inserts `node` with. */
const isMounting = (node: AnyNode): boolean =>
    node.kind === PROP_KIND ? node.parent === null : node.kind !== TEXT_KIND && isUncommitted(node);

/** Records that React committed `node`. */
const markCommitted = (node: ElementNode | LazyNode): void => {
    uncommittedNodes.delete(node);
};

/** `node` and every instance React rendered below it. */
const subtree = (node: AnyNode): AnyNode[] => [node, ...childNodes(node).flatMap(subtree)];

const hiddenNodes: WeakSet<AnyNode> = new WeakSet();

/** Records that React hides `node`, an outermost instance inside a hidden `Activity` or a suspended boundary. */
const markHidden = (node: AnyNode): void => {
    hiddenNodes.add(node);
};

/** Records that React reveals `node`, and returns whether it was hidden. */
const markRevealed = (node: AnyNode): boolean => hiddenNodes.delete(node);

/**
 * Whether hiding `node` hides its children: a page keeps its tab, a layout child describes the widget in it, a tag or an
 * anchor holds content of the text around it, and a sidebar shows no section without a visible item.
 */
const hidesThroughChildren = (node: AnyNode): node is LazyNode | ElementNode => {
    if (node.kind === LAZY_KIND) {
        return !node.isParentOwned;
    }

    return (
        node.kind === ELEMENT_KIND &&
        (node.contentKind === "tag" || node.contentKind === "anchor" || node.object instanceof Adw.SidebarSection)
    );
};

/** Whether a boundary hides `node`, or hides a node above it that hides through its children. */
const isBoundaryHidden = (node: AnyNode): boolean =>
    hiddenNodes.has(node) ||
    (node.parent !== null && hidesThroughChildren(node.parent) && isBoundaryHidden(node.parent));

const lazyTarget = (node: LazyNode, adopted: GObject.Object): SignalTarget => ({
    object: adopted,
    handlers: node.handlers,
    typeName: node.typeName,
    dispatch: node.dispatch,
});

export {
    ELEMENT_KIND,
    elementNodes,
    PROP_KIND,
    TEXT_KIND,
    LAZY_KIND,
    DEFAULT_SLOT,
    createPropNode,
    createLazyNode,
    createElementNode,
    createTextNode,
    leafElement,
    nodeObject,
    childNodes,
    countCommit,
    hidesThroughChildren,
    isBoundaryHidden,
    isFromCurrentRender,
    isLayoutChildNode,
    isMounting,
    isPageNode,
    isUncommitted,
    lazyTarget,
    markCommitted,
    markHidden,
    markRevealed,
    markUncommitted,
    subtree,
    type ContentKind,
    type HandlerRecord,
    type Dispatch,
    type SignalTarget,
    type PlacedChild,
    type ElementNode,
    type PropNode,
    type LazyNode,
    type TextNode,
    type PlaceableNode,
    type ParentNode,
    type ContentChild,
    type ElementChild,
    type Instance,
    type AnyNode,
};
