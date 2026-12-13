import { typeFromName, typeName } from "@gtkx/runtime";
import { propertyValueType } from "@gtkx/runtime/internal";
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
import { propertyNameFor, typeInfoFor } from "./metadata.js";
import { DEFAULT_SLOT, ELEMENT_KIND, LAZY_KIND, nodeObject, PROP_KIND, TEXT_KIND } from "./node.js";
import { placeChild, unplaceChild } from "./placement.js";
import { addContent, canAcceptText, isContentElement, removeContent, textRestrictionError } from "./text.js";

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

const followingSiblings = (owner: ElementNode, node: ElementChild): ElementChild[] =>
    owner.children.slice(owner.children.indexOf(node) + 1);

const firstMatch = <T>(siblings: readonly ElementChild[], match: (sibling: ElementChild) => T | undefined): T | null =>
    siblings
        .values()
        .map(match)
        .find((found) => found !== undefined) ?? null;

const placedSuccessor = (owner: ElementNode, siblings: readonly ElementChild[]): PlaceableNode | null => {
    const entries = owner.placements.get(DEFAULT_SLOT) ?? [];

    return firstMatch(siblings, (sibling) => entries.find((entry) => entry.node === sibling)?.node);
};

const contentSuccessor = (owner: ElementNode, siblings: readonly ElementChild[]): ContentChild | null =>
    firstMatch(siblings, (sibling) => owner.content.find((child) => child === sibling));

const propOwner = (parent: ElementNode | LazyNode | null): ElementNode | null =>
    parent?.kind === LAZY_KIND ? parent.propertyHost : parent;

/**
 * The GLib type name of the objects that the prop `slot` of an element of type `owner` holds, when they are those of a
 * lazy element, which only their container creates, as an `AdwTabView` creates its tab pages.
 */
const findChildObjectTypeName = (owner: string, slot: string): string | null => {
    const property = propertyNameFor(typeInfoFor(owner), slot);
    const name = property === undefined ? null : typeName(propertyValueType(typeFromName(owner), property));

    return name !== null && typeInfoFor(name).isLazy ? name : null;
};

/** Throws when the prop `slot` of `owner` holds objects that only their container creates, which no element builds. */
const refuseChildObjectElement = (owner: string, slot: string): void => {
    const name = findChildObjectTypeName(owner, slot);

    if (name !== null) {
        throw new Error(
            `<${owner}> takes an instance as ${slot}, not an element: each <${name}> element stands for the ${name} ` +
                "that its container creates, so pass that instance, which the element's ref receives.",
        );
    }
};

const attachPropToElement = (parent: ElementNode | LazyNode, node: PropNode, before: AnyNode | null): void => {
    refuseChildObjectElement(parent.typeName, node.slot);
    node.parent = parent;
    const owner = propOwner(parent);

    if (owner === null) {
        return;
    }

    for (const child of node.children) {
        placeChild(owner, node.slot, child, asPlaceable(before));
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

    if (child.kind === TEXT_KIND && !canAcceptText(parent)) {
        throw textRestrictionError(child.text);
    }

    insertNode(parent.children, child, before);

    if (child.kind === TEXT_KIND || (child.kind === ELEMENT_KIND && isContentElement(parent, child))) {
        addContent(parent, child, contentSuccessor(parent, followingSiblings(parent, child)));

        return;
    }

    if (child.kind === LAZY_KIND) {
        child.parent = parent;
    }

    placeChild(parent, DEFAULT_SLOT, child, placedSuccessor(parent, followingSiblings(parent, child)));
};

const insertChild = (parent: PropNode | LazyNode, child: AnyNode, before: AnyNode | null): PlaceableNode | null => {
    if (child.kind === TEXT_KIND) {
        throw textRestrictionError(child.text);
    }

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

    const owner = propOwner(parent.parent);

    if (owner === null) {
        return;
    }

    placeChild(owner, parent.slot, placeable, asPlaceable(before));
};

const placeLazy = (owner: ElementNode, node: LazyNode, hasObject: boolean): void => {
    const index = owner.children.indexOf(node);

    if (hasObject && index !== -1) {
        placeChild(owner, DEFAULT_SLOT, node, placedSuccessor(owner, owner.children.slice(index + 1)));
    }
};

const syncLazy = (node: LazyNode): void => {
    const owner = node.parent;

    if (owner === null) {
        return;
    }

    const entry = owner.placements.get(DEFAULT_SLOT)?.find((entry) => entry.node === node);
    const object = nodeObject(node);

    if (entry === undefined) {
        placeLazy(owner, node, object !== null);
    } else if (entry.object !== object) {
        unplaceChild(owner, DEFAULT_SLOT, node);
        placeLazy(owner, node, object !== null);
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
