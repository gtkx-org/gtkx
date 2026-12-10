import { isRecord } from "@gtkx/utils";
import { createElement, type ElementType, isValidElement, type ReactNode } from "react";
import { typeInfoFor } from "../reconciler/metadata.js";

const objectKeys: WeakMap<object, number> = new WeakMap();
const counter: { next: number } = { next: 0 };

const nextObjectKey = (): number => {
    counter.next += 1;

    return counter.next;
};

const keyPart = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value.map(keyPart);
    }

    if (isValidElement(value)) {
        return "element";
    }

    return typeof value === "object" && value !== null ? objectKeys.getOrInsertComputed(value, nextObjectKey) : value;
};

/**
 * Creates the component factory for an element whose GObject props are all construct-only, such as a cursor. The
 * component keys the element by those props, so React builds a new object when one changes and moves the element's
 * ref to it, as on a remount. An object counts by its identity and an element-valued prop only by its presence: as
 * for any construct-only prop, that element must keep its object.
 */
const createRebuiltComponent =
    (typeName: string) =>
    (Component: ElementType): ((props: unknown) => ReactNode) =>
    (props) => {
        const record = isRecord(props) ? props : {};
        const values = [...typeInfoFor(typeName).constructOnly].map((name) => keyPart(record[name]));

        return createElement(Component, { ...record, key: JSON.stringify(values) });
    };

const createCursorComponent: (Component: ElementType) => (props: unknown) => ReactNode =
    createRebuiltComponent("GdkCursor");

const createThemedIconComponent: (Component: ElementType) => (props: unknown) => ReactNode =
    createRebuiltComponent("GThemedIcon");

export { createCursorComponent, createThemedIconComponent };
