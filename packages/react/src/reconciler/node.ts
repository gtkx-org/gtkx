import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { SignalHandler } from "@gtkx/runtime";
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
    parent: ElementNode | PropNode | null;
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

const childNodes = (node: AnyNode): AnyNode[] => {
    if (node.kind === TEXT_KIND) {
        return [];
    }

    if (node.kind === ELEMENT_KIND) {
        return [...node.placements.values().flatMap((entries) => entries.map((entry) => entry.node)), ...node.content];
    }

    return node.kind === LAZY_KIND ? [...node.propChildren, ...node.children] : node.children;
};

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

/** The children React rendered below `node`, including those it holds unplaced, such as a stack page with no child. */
const renderedChildren = (node: AnyNode): Iterable<AnyNode> =>
    node.kind === ELEMENT_KIND ? new Set([...node.children, ...childNodes(node)]) : childNodes(node);

/** `node` and every instance React rendered below it. */
const subtree = (node: AnyNode): AnyNode[] => [node, ...[...renderedChildren(node)].flatMap(subtree)];

const lazyTarget = (node: LazyNode, adopted: GObject.Object): SignalTarget => ({
    object: adopted,
    handlers: node.handlers,
    typeName: node.typeName,
    dispatch: node.dispatch,
});

export {
    ELEMENT_KIND,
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
    isFromCurrentRender,
    isMounting,
    isUncommitted,
    lazyTarget,
    markCommitted,
    markUncommitted,
    renderedChildren,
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
