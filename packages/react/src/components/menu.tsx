import type { NativeInstance } from "@gtkx/runtime";
import * as Gio from "@gtkx/gi/gio";
import { Children, createElement, Fragment, isValidElement, type ReactNode } from "react";
import type { ChildrenProps, CustomChildrenProps, MenuItem, MenuItemProps, MenuProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { createElementComponent, Prop, useBuildKey } from "./element.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const CUSTOM_CHILD_SLOT_PREFIX = "customChildren.";

const customChildSlot = (id: string): string => `${CUSTOM_CHILD_SLOT_PREFIX}${id}`;

const customChildId = (slot: string): string | null =>
    slot.startsWith(CUSTOM_CHILD_SLOT_PREFIX) ? slot.slice(CUSTOM_CHILD_SLOT_PREFIX.length) : null;

const isMenuModel = (link: unknown): link is NativeInstance<Gio.MenuModel> => link instanceof Gio.MenuModel;

const getLinkIdentity = (link: MenuItemProps["submenu"]): unknown[] =>
    isMenuModel(link)
        ? [link]
        : Children.toArray(link).flatMap((child) =>
              isValidElement<ChildrenProps>(child)
                  ? [child.type, child.key, child.type === Fragment ? getLinkIdentity(child.props.children) : []]
                  : [],
          );

const createMenuItemComponent = (Component: NamedComponent<Props>): NamedComponent<MenuItemProps> => {
    const MenuItem = (props: MenuItemProps & Props): ReactNode => {
        const key = useBuildKey([
            {
                ...props,
                ref: null,
                submenu: getLinkIdentity(props.submenu),
                section: getLinkIdentity(props.section),
            },
        ]);

        return <Fragment key={key}>{Component(props)}</Fragment>;
    };

    return nameComponent(MenuItem, Component.displayName);
};

const Item: NamedComponent<MenuItemProps> = createMenuItemComponent(createElementComponent("GMenuItem", Gio.MenuItem));

const iconIdentity = (icon: unknown): unknown => (icon instanceof Gio.Icon ? icon.hash() : icon);

const createItemKeys = (items: readonly MenuItem[]): string[] => {
    const counts: Map<string, number> = new Map();

    return items.map(({ target, icon, verbIcon, submenu, section, ...attributes }) => {
        const entry = JSON.stringify([
            attributes,
            target?.print(true),
            iconIdentity(icon),
            iconIdentity(verbIcon),
            submenu !== undefined,
            section !== undefined,
        ]);

        const occurrence = counts.get(entry) ?? 0;
        counts.set(entry, occurrence + 1);

        return `${String(occurrence)}:${entry}`;
    });
};

const createMenuComponent = (Component: NamedComponent<Props>): NamedComponent<MenuProps> => {
    const renderLink = (link: MenuItem["submenu"]): MenuItemProps["submenu"] =>
        link === undefined || isMenuModel(link) ? link : <Menu items={link} />;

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
                            submenu={renderLink(submenu)}
                            section={submenu === undefined ? renderLink(section) : undefined}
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
