import { createElement, type ElementType, type ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import type { ChildrenProps, CustomChildrenProps, MenuItem, MenuItemProps, MenuProps } from "../prop-types.js";
import { createElementComponent, Prop } from "./element.js";

const CUSTOM_CHILD_SLOT_PREFIX = "customChildren.";

const customChildSlot = (id: string): string => `${CUSTOM_CHILD_SLOT_PREFIX}${id}`;

const customChildId = (slot: string): string | null =>
    slot.startsWith(CUSTOM_CHILD_SLOT_PREFIX) ? slot.slice(CUSTOM_CHILD_SLOT_PREFIX.length) : null;

const createMenuItemComponent =
    (Component: ElementType): ((props: MenuItemProps) => ReactNode) =>
    ({ label = null, action = null, ...props }): ReactNode => <Component {...props} label={label} action={action} />;

const Item = createMenuItemComponent(createElementComponent<MenuItemProps>("GMenuItem", Gio.MenuItem));

const createItemKeys = (items: readonly MenuItem[]): string[] => {
    const counts: Map<string, number> = new Map();

    return items.map(({ submenu, section, ...attributes }) => {
        const entry = JSON.stringify([attributes, submenu !== undefined, section !== undefined]);
        const occurrence = counts.get(entry) ?? 0;
        counts.set(entry, occurrence + 1);

        return `${String(occurrence)}:${entry}`;
    });
};

const createMenuComponent = (Component: ElementType): ((props: MenuProps) => ReactNode) => {
    const Menu = ({ items, children, ...props }: MenuProps): ReactNode => {
        const keys = createItemKeys(items ?? []);

        return (
            <Component {...props}>
                {items?.map(({ label, action, submenu, section, ...attributes }, index) => (
                    <Item
                        key={keys[index]}
                        {...attributes}
                        label={label ?? null}
                        action={submenu === undefined && section === undefined ? (action ?? null) : null}
                        submenu={submenu === undefined ? undefined : <Menu items={submenu} />}
                        section={submenu === undefined && section !== undefined ? <Menu items={section} /> : undefined}
                    />
                ))}
                <>{children}</>
            </Component>
        );
    };

    return Menu;
};

const createCustomChildrenComponent =
    (Component: ElementType): ((props: CustomChildrenProps & ChildrenProps) => ReactNode) =>
    ({ customChildren, children, ...props }): ReactNode => (
        <Component {...props}>
            {Object.entries(customChildren ?? {}).map(([id, child]) =>
                createElement(Prop, { propName: customChildSlot(id), key: id }, child),
            )}
            <>{children}</>
        </Component>
    );

export { createCustomChildrenComponent, createMenuComponent, createMenuItemComponent, customChildId };
