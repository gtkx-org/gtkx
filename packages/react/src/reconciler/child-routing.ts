import { indexBeforeOrEnd, remove } from "@gtkx/utils";
import type {
    AnyNode,
    ContentChild,
    ElementChild,
    ElementNode,
    LazyNode,
    ParentNode,
    PlaceableNode,
    PropNode,
} from "./node.js";
import { applyActivityVisibility, hidesThroughVisible } from "./apply-props.js";
import { keepPlacementError } from "./commit-errors.js";
import {
    DEFAULT_SLOT,
    ELEMENT_KIND,
    hidesThroughChildren,
    isBoundaryHidden,
    isMounting,
    LAZY_KIND,
    markHidden,
    markRevealed,
    nodeObject,
    PROP_KIND,
    TEXT_KIND,
} from "./node.js";
import { isKeptOut, isPlaced, placeChild, queueSlotCheck, refusePresentedChild, unplaceChild } from "./placement.js";
import { addContent, isContentElement, removeContent, syncContentVisibility } from "./text.js";

const asPlaceable = (node: AnyNode | null): PlaceableNode | null =>
    node !== null && (node.kind === ELEMENT_KIND || node.kind === LAZY_KIND) ? node : null;

const isContent = (parent: ElementNode, child: ElementChild): child is ContentChild =>
    child.kind === TEXT_KIND || (child.kind === ELEMENT_KIND && isContentElement(parent, child));

const followingSiblings = ({ children }: { children: readonly ElementChild[] }, node: ElementChild): ElementChild[] =>
    children.slice(children.indexOf(node) + 1);

const firstMatch = <T>(siblings: readonly ElementChild[], match: (sibling: ElementChild) => T | undefined): T | null =>
    siblings
        .values()
        .map(match)
        .find((found) => found !== undefined) ?? null;

const placedSuccessor = (owner: ElementNode, slot: string, siblings: readonly ElementChild[]): PlaceableNode | null => {
    const entries = owner.placements.get(slot) ?? [];

    return firstMatch(siblings, (sibling) => entries.find((entry) => entry.node === sibling)?.node);
};

const contentSuccessor = (owner: ElementNode, siblings: readonly ElementChild[]): ContentChild | null =>
    firstMatch(siblings, (sibling) => owner.content.find((child) => child === sibling));

const propOwner = (parent: ElementNode | LazyNode | null): ElementNode | null =>
    parent?.kind === LAZY_KIND ? parent.propertyHost : parent;

/** The element that holds the children of `parent`, and their slot there, or `null` when no element does. */
const getPlace = (parent: ParentNode): [owner: ElementNode, slot: string] | null => {
    if (parent.kind === ELEMENT_KIND) {
        return [parent, DEFAULT_SLOT];
    }

    const owner =
        parent.kind === PROP_KIND ? propOwner(parent.parent) : parent.isParentOwned ? parent.propertyHost : null;

    return owner === null ? null : [owner, parent.kind === PROP_KIND ? parent.slot : DEFAULT_SLOT];
};

/** Takes `node` out of the element that holds it while a boundary keeps it out, and puts it back in its place after. */
const syncPlacement = (node: PlaceableNode, parent: ParentNode): void => {
    const place = getPlace(parent);

    if (place === null) {
        return;
    }

    if (isKeptOut(...place, node)) {
        unplaceChild(...place, node);
    } else if (!isPlaced(node)) {
        placeChild(...place, node, placedSuccessor(...place, followingSiblings(parent, node)));
    }
};

/**
 * Hides `node` when a boundary hides it, and shows it as rendered otherwise. An object with a `visible` of its own hides
 * through it, text, tags and marks leave the text around them, and any other object leaves the element that holds it,
 * except for the nodes that hide through their children.
 */
const syncVisibility = (node: AnyNode): void => {
    if (node.kind === PROP_KIND) {
        return;
    }

    const { parent } = node;

    if (node.kind === ELEMENT_KIND && hidesThroughVisible(node)) {
        applyActivityVisibility(node, isBoundaryHidden(node));
    } else if (parent?.kind === ELEMENT_KIND && isContent(parent, node)) {
        syncContentVisibility(parent, node);
    } else if (parent !== null && node.kind !== TEXT_KIND && !hidesThroughChildren(node)) {
        syncPlacement(node, parent);
    }

    if (hidesThroughChildren(node)) {
        for (const child of node.children) {
            syncVisibility(child);
        }
    }
};

/** Hides `node`, which React hides, once it has the parent that decides how, or is committed without one. */
const hideNode = (node: AnyNode): void => {
    markHidden(node);

    if (node.parent !== null || !isMounting(node)) {
        syncVisibility(node);
    }
};

/** Shows `node`, which React reveals, as it would be had no boundary hidden it. */
const revealNode = (node: AnyNode): void => {
    if (markRevealed(node)) {
        syncVisibility(node);
    }
};

/** Puts `node` among the children of `parent`, and hides it there when a boundary hides it. */
const insertNode = <T extends ElementChild>(
    parent: ParentNode & { children: T[] },
    node: T,
    before: AnyNode | null,
): void => {
    const { children } = parent;
    remove(children, node);

    children.splice(
        indexBeforeOrEnd(children, before, (item, target) => item === target),
        0,
        node,
    );

    node.parent = parent;

    if (isBoundaryHidden(node)) {
        syncVisibility(node);
    }
};

const attachPropToElement = (parent: ElementNode | LazyNode, node: PropNode, before: AnyNode | null): void => {
    node.parent = parent;
    parent.propChildren.add(node);
    const owner = propOwner(parent);

    if (owner === null) {
        return;
    }

    for (const child of node.children) {
        keepPlacementError(child, () => {
            placeChild(owner, node.slot, child, asPlaceable(before));
        });
    }
};

const detachPropFromElement = (parent: ElementNode | LazyNode, node: PropNode): void => {
    parent.propChildren.delete(node);
    const owner = propOwner(parent);

    if (owner === null) {
        return;
    }

    for (const child of node.children) {
        unplaceChild(owner, node.slot, child);
    }
};

const attachToElement = (parent: ElementNode, child: AnyNode, before: AnyNode | null): void => {
    if (child.kind === PROP_KIND) {
        attachPropToElement(parent, child, before);

        return;
    }

    insertNode<ElementChild>(parent, child, before);

    if (isContent(parent, child)) {
        if (child.kind === ELEMENT_KIND) {
            refusePresentedChild(parent, { slot: DEFAULT_SLOT, object: child.object, typeName: child.typeName });
        }

        addContent(parent, child, contentSuccessor(parent, followingSiblings(parent, child)));

        return;
    }

    placeChild(parent, DEFAULT_SLOT, child, placedSuccessor(parent, DEFAULT_SLOT, followingSiblings(parent, child)));
};

const insertChild = (parent: PropNode | LazyNode, child: AnyNode, before: AnyNode | null): PlaceableNode | null => {
    const placeable = asPlaceable(child);

    if (placeable === null) {
        return null;
    }

    insertNode<PlaceableNode>(parent, placeable, before);

    return placeable;
};

const attachToProp = (parent: PropNode, child: AnyNode, before: AnyNode | null): void => {
    const placeable = insertChild(parent, child, before);

    if (placeable === null) {
        return;
    }

    const owner = propOwner(parent.parent);

    if (owner === null) {
        return;
    }

    placeChild(owner, parent.slot, placeable, asPlaceable(before));
};

const syncLazy = (node: LazyNode): void => {
    const { parent } = node;
    const place = parent === null ? null : getPlace(parent);

    if (parent === null || place === null) {
        return;
    }

    const [owner, slot] = place;
    const entry = owner.placements.get(slot)?.find((placed) => placed.node === node);
    const object = nodeObject(node);

    if (entry !== undefined && entry.object === object) {
        return;
    }

    unplaceChild(owner, slot, node);

    if (object !== null) {
        placeChild(owner, slot, node, placedSuccessor(owner, slot, followingSiblings(parent, node)));
    }
};

const attachToLazy = (parent: LazyNode, child: AnyNode, before: AnyNode | null): void => {
    if (child.kind === PROP_KIND) {
        attachPropToElement(parent, child, before);

        return;
    }

    const placeable = insertChild(parent, child, before);

    if (placeable === null) {
        return;
    }

    if (!parent.isParentOwned) {
        syncLazy(parent);
        queueSlotCheck(parent);
    } else if (parent.propertyHost !== null) {
        placeChild(parent.propertyHost, DEFAULT_SLOT, placeable, asPlaceable(before));
    }
};

const attachChild = (parent: ParentNode, child: AnyNode, before: AnyNode | null): void => {
    if (parent.kind === ELEMENT_KIND) {
        attachToElement(parent, child, before);
    } else if (parent.kind === PROP_KIND) {
        attachToProp(parent, child, before);
    } else {
        attachToLazy(parent, child, before);
    }
};

const detachFromElement = (parent: ElementNode, child: AnyNode): void => {
    if (child.kind === PROP_KIND) {
        detachPropFromElement(parent, child);

        return;
    }

    remove(parent.children, child);

    if (isContent(parent, child)) {
        removeContent(parent, child);
    } else {
        unplaceChild(parent, DEFAULT_SLOT, child);
    }
};

const detachFromProp = (parent: PropNode, child: AnyNode): void => {
    const placeable = asPlaceable(child);

    if (placeable === null) {
        return;
    }

    remove(parent.children, placeable);
    const owner = propOwner(parent.parent);

    if (owner === null) {
        return;
    }

    unplaceChild(owner, parent.slot, placeable);
};

const detachFromLazy = (parent: LazyNode, child: AnyNode): void => {
    if (child.kind === PROP_KIND) {
        detachPropFromElement(parent, child);

        return;
    }

    const placeable = asPlaceable(child);

    if (placeable === null) {
        return;
    }

    remove(parent.children, placeable);

    if (!parent.isParentOwned) {
        syncLazy(parent);
    } else if (parent.propertyHost !== null) {
        unplaceChild(parent.propertyHost, DEFAULT_SLOT, placeable);
    }
};

const detachChild = (parent: ParentNode, child: AnyNode): void => {
    if (parent.kind === ELEMENT_KIND) {
        detachFromElement(parent, child);
    } else if (parent.kind === PROP_KIND) {
        detachFromProp(parent, child);
    } else {
        detachFromLazy(parent, child);
    }
};

export { attachChild, detachChild, hideNode, revealNode, syncVisibility };
