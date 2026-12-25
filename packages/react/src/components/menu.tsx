import { Children, createElement, Fragment, isValidElement, type ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import type { ChildrenProps, CustomChildrenProps, MenuItem, MenuItemProps, MenuProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { typeInfoFor } from "../reconciler/metadata.js";
import { createElementComponent, Prop, useBuildKey } from "./element.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const CUSTOM_CHILD_SLOT_PREFIX = "customChildren.";

const customChildSlot = (id: string): string => `${CUSTOM_CHILD_SLOT_PREFIX}${id}`;

const customChildId = (slot: string): string | null =>
    slot.startsWith(CUSTOM_CHILD_SLOT_PREFIX) ? slot.slice(CUSTOM_CHILD_SLOT_PREFIX.length) : null;

/** The type and key of each element in a link, by which React keeps the menu that the element renders. */
const getLinkIdentity = (link: ReactNode): unknown[] =>
    Children.toArray(link).flatMap((child) => (isValidElement(child) ? [child.type, child.key] : []));

const createMenuItemComponent = (Component: NamedComponent<Props>): NamedComponent<MenuItemProps> => {
    const MenuItem = (props: MenuItemProps & Props): ReactNode => {
        const attributes = [...typeInfoFor("GMenuItem").declaredConstructOnly].map((name) => props[name]);
        const key = useBuildKey([attributes, getLinkIdentity(props.submenu), getLinkIdentity(props.section)]);

        return <Fragment key={key}>{Component(props)}</Fragment>;
    };

    return nameComponent(MenuItem, Component.displayName);
};

const Item: NamedComponent<MenuItemProps> = createElementComponent("GMenuItem", Gio.MenuItem);

const createItemKeys = (items: readonly MenuItem[]): string[] => {
    const counts: Map<string, number> = new Map();

    return items.map(({ submenu, section, ...attributes }) => {
        const entry = JSON.stringify([attributes, submenu !== undefined, section !== undefined]);
        const occurrence = counts.get(entry) ?? 0;
        counts.set(entry, occurrence + 1);

        return `${String(occurrence)}:${entry}`;
    });
};

const createMenuComponent = (Component: NamedComponent<Props>): NamedComponent<MenuProps> => {
    const Menu = ({ items, children, ...props }: MenuProps): ReactNode => {
        const keys = createItemKeys(items ?? []);

        return Component({
            ...props,
            children: (
                <>
                    {items?.map(({ action, submenu, section, ...attributes }, index) => (
                        <Item
                            key={keys[index]}
                            {...attributes}
                            action={submenu === undefined && section === undefined ? (action ?? null) : null}
                            submenu={submenu === undefined ? undefined : <Menu items={submenu} />}
                            section={
                                submenu === undefined && section !== undefined ? <Menu items={section} /> : undefined
                            }
                        />
                    ))}
                    <>{children}</>
                </>
            ),
        });
    };

    return nameComponent(Menu, Component.displayName);
};

const createCustomChildrenComponent = (
    Component: NamedComponent<Props>,
): NamedComponent<CustomChildrenProps & ChildrenProps> => {
    const CustomChildren = ({ customChildren, children, ...props }: CustomChildrenProps & ChildrenProps): ReactNode =>
        Component({
            ...props,
            children: (
                <>
                    {Object.entries(customChildren ?? {}).map(([id, child]) =>
                        createElement(Prop, { propName: customChildSlot(id), key: id }, child),
                    )}
                    <>{children}</>
                </>
            ),
        });

    return nameComponent(CustomChildren, Component.displayName);
};

export { createCustomChildrenComponent, createMenuComponent, createMenuItemComponent, customChildId };
