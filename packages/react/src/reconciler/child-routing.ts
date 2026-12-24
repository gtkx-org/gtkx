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
import { keepPlacementError } from "./commit-errors.js";
import { DEFAULT_SLOT, ELEMENT_KIND, LAZY_KIND, nodeObject, PROP_KIND, TEXT_KIND } from "./node.js";
import { placeChild, queueSlotCheck, refusePresentedChild, unplaceChild } from "./placement.js";
import { addContent, isContentElement, removeContent } from "./text.js";

const asPlaceable = (node: AnyNode | null): PlaceableNode | null =>
    node !== null && (node.kind === ELEMENT_KIND || node.kind === LAZY_KIND) ? node : null;

const insertNode = <T extends AnyNode>(list: T[], node: T, before: AnyNode | null): void => {
    remove(list, node);

    list.splice(
        indexBeforeOrEnd(list, before, (item, target) => item === target),
        0,
        node,
    );
};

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

const attachPropToElement = (parent: ElementNode | LazyNode, node: PropNode, before: AnyNode | null): void => {
    node.parent = parent;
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

    insertNode(parent.children, child, before);

    if (child.kind === ELEMENT_KIND && isContentElement(parent, child)) {
        refusePresentedChild(parent, { slot: DEFAULT_SLOT, object: child.object, typeName: child.typeName });
    }

    if (child.kind === TEXT_KIND || (child.kind === ELEMENT_KIND && isContentElement(parent, child))) {
        addContent(parent, child, contentSuccessor(parent, followingSiblings(parent, child)));

        return;
    }

    if (child.kind === LAZY_KIND) {
        child.parent = parent;
    }

    placeChild(parent, DEFAULT_SLOT, child, placedSuccessor(parent, DEFAULT_SLOT, followingSiblings(parent, child)));
};

const insertChild = (parent: PropNode | LazyNode, child: AnyNode, before: AnyNode | null): PlaceableNode | null => {
    const placeable = asPlaceable(child);

    if (placeable === null) {
        return null;
    }

    insertNode(parent.children, placeable, before);

    return placeable;
};

const attachToProp = (parent: PropNode, child: AnyNode, before: AnyNode | null): void => {
    const placeable = insertChild(parent, child, before);

    if (placeable === null) {
        return;
    }

    if (placeable.kind === LAZY_KIND) {
        placeable.parent = parent;
    }

    const owner = propOwner(parent.parent);

    if (owner === null) {
        return;
    }

    placeChild(owner, parent.slot, placeable, asPlaceable(before));
};

const syncLazy = (node: LazyNode): void => {
    const { parent } = node;
    const [owner, slot] = parent?.kind === PROP_KIND ? [propOwner(parent.parent), parent.slot] : [parent, DEFAULT_SLOT];

    if (parent === null || owner === null) {
        return;
    }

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
        parent.propChildren.add(child);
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

    if (child.kind === TEXT_KIND || (child.kind === ELEMENT_KIND && isContentElement(parent, child))) {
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
        parent.propChildren.delete(child);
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

export { attachChild, detachChild };
