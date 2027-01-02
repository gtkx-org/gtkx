import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, getInstanceType, type SignalHandler, typeFromName, typeIsA } from "@gtkx/runtime";
import type { ElementBehavior, Props } from "./registry.js";

type ContentKind = "label" | "buffer" | "tag" | "anchor";

type HandlerRecord = {
    signal: string;
    handler: SignalHandler;
    wrapped: SignalHandler;
    isBlockable: boolean;
    isInternal: boolean;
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
    isAttached: boolean;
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
    dispatch: Dispatch;
    adoptionListeners: Set<() => void>;
    behaviorProps: Set<string>;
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
const elementNodes: WeakMap<GObject.Object, ElementNode> = new WeakMap();
const adoptingNodes: WeakMap<GObject.Object, LazyNode> = new WeakMap();
const uncommittedNodes: WeakMap<SignalTarget | LazyNode, number> = new WeakMap();
const commits = { count: 0 };
const hiddenNodes: WeakSet<AnyNode> = new WeakSet();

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
    dispatch,
    adoptionListeners: new Set(),
    behaviorProps: new Set(),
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

const isLayoutChildNode = (node: AnyNode): node is LazyNode =>
    node.kind === LAZY_KIND && typeIsA(typeFromName(node.typeName), getClassType(Gtk.LayoutChild));

const isPageNode = (node: AnyNode): node is LazyNode => node.kind === LAZY_KIND && !isLayoutChildNode(node);
const lazyNodeFor = (object: GObject.Object): LazyNode | undefined => adoptingNodes.get(object);

const childNodes = (node: AnyNode): AnyNode[] => {
    if (node.kind === TEXT_KIND) {
        return [];
    }

    return node.kind === PROP_KIND ? node.children : [...node.children, ...node.propChildren];
};

const markUncommitted = (node: ElementNode | LazyNode): void => {
    uncommittedNodes.set(node, commits.count);
};

const countCommit = (): void => {
    commits.count += 1;
};

const isFromCurrentRender = (target: SignalTarget | LazyNode): boolean =>
    uncommittedNodes.get(target) === commits.count;

const isUncommitted = (target: SignalTarget | LazyNode): boolean => uncommittedNodes.has(target);

const isMounting = (node: AnyNode): boolean =>
    node.kind === PROP_KIND ? node.parent === null : node.kind !== TEXT_KIND && isUncommitted(node);

const markCommitted = (node: ElementNode | LazyNode): void => {
    uncommittedNodes.delete(node);
};

const subtree = (node: AnyNode): AnyNode[] => [node, ...childNodes(node).flatMap(subtree)];

const markHidden = (node: AnyNode): void => {
    hiddenNodes.add(node);
};

const markRevealed = (node: AnyNode): boolean => hiddenNodes.delete(node);

const isTextContent = ({ contentKind, parent }: ElementNode): boolean =>
    (contentKind === "tag" || contentKind === "anchor") && parent?.kind === ELEMENT_KIND && parent.contentKind !== null;

const hidesThroughChildren = (node: AnyNode): node is LazyNode | ElementNode => {
    if (node.kind === LAZY_KIND) {
        return !node.isParentOwned;
    }

    return (
        node.kind === ELEMENT_KIND &&
        (isTextContent(node) || typeIsA(getInstanceType(node.object), typeFromName("AdwSidebarSection")))
    );
};

const isBoundaryHidden = (node: AnyNode): boolean =>
    hiddenNodes.has(node) ||
    (node.parent !== null && hidesThroughChildren(node.parent) && isBoundaryHidden(node.parent));

const childrenNamed = (object: GObject.Object, name: unknown): ElementChild[] =>
    (elementNodes.get(object)?.children ?? []).filter((child) => child.kind !== TEXT_KIND && child.props.name === name);

export {
    adoptingNodes,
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
    childrenNamed,
    countCommit,
    hidesThroughChildren,
    isBoundaryHidden,
    isFromCurrentRender,
    isLayoutChildNode,
    isMounting,
    isPageNode,
    isUncommitted,
    lazyNodeFor,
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
