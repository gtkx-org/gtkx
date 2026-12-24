import type * as Adw from "@gtkx/gi/adw";
import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, type Ref, useMemo, useRef, useState } from "react";
import type { Props } from "../reconciler/registry.js";
import { type ControlledValue, useControlledValue } from "../hooks/use-controlled-value.js";
import { useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { appHandlerNameFor } from "../utils/dismissal.js";
import { ControlledChildrenContext } from "./controlled-context.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

type ControlOptions<P extends GObject.Object, V> = ControlledValue<P, V> & {
    parse?: (value: unknown) => V | undefined;
    adoptedChildType?: string;
    /** The handler prop that reports the user's change; restoring a value the user dismissed then warns. */
    dismissedThrough?: string;
};

const createControlledComponent = <P extends GObject.Object, V>(
    Component: NamedComponent<Props>,
    prop: string,
    operations: ControlOptions<P, V>,
): NamedComponent<object> => {
    const { dismissedThrough } = operations;

    const ControlledElement = (props: object): ReactNode => {
        const nativeProps: Props = { ...props };
        const ref = useRef<P | null>(null);
        const mergedRef = useMergedRef(nativeProps.ref as Ref<P> | undefined, ref);
        const value =
            operations.parse === undefined ? (nativeProps[prop] as V | undefined) : operations.parse(nativeProps[prop]);
        const handlerName =
            dismissedThrough === undefined
                ? undefined
                : (appHandlerNameFor(nativeProps[dismissedThrough]) ?? dismissedThrough);
        const notify = useControlledValue(ref, value, prop, operations, handlerName);
        const context = useMemo(
            () =>
                operations.adoptedChildType === undefined ? null : { typeName: operations.adoptedChildType, notify },
            [notify],
        );
        nativeProps.ref = mergedRef;
        Reflect.deleteProperty(nativeProps, prop);
        const element = Component(nativeProps);

        return context === null ? (
            element
        ) : (
            <ControlledChildrenContext value={context}>{element}</ControlledChildrenContext>
        );
    };

    return nameComponent(ControlledElement, Component.displayName);
};

const desiredIndex = (input: unknown): number | undefined => {
    const value = input as number | null | undefined;

    if (value === null) {
        return -1;
    }

    if (value !== undefined && !Number.isSafeInteger(value)) {
        throw new RangeError("A selected index must be a whole number");
    }

    return value;
};

const createListBoxComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createControlledComponent<Gtk.ListBox, number>(Component, "selectedIndex", {
        signal: "selected-rows-changed",
        parse: desiredIndex,
        read: (box) => box.getSelectedRow()?.getIndex() ?? -1,
        write: (box, index) => {
            if (index < 0) {
                box.unselectAll();
            } else {
                const row = box.getRowAtIndex(index);

                if (row !== null) {
                    box.selectRow(row);
                }
            }
        },
        observe: (box) => box.observeChildren(),
    });

const createStackComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createControlledComponent<Gtk.Stack, string>(Component, "visibleChildName", {
        signal: "notify::visible-child-name",
        read: (stack) => stack.getVisibleChildName(),
        write: (stack, name) => {
            stack.setVisibleChildName(name);
        },
        canApply: (stack, name) => stack.getChildByName(name) !== null,
        namedChildType: "GtkStackPage",
        observe: (stack) => stack.getPages(),
    });

const createViewStackComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createControlledComponent<Adw.ViewStack, string>(Component, "visibleChildName", {
        signal: "notify::visible-child-name",
        read: (stack) => stack.getVisibleChildName(),
        write: (stack, name) => {
            stack.setVisibleChildName(name);
        },
        canApply: (stack, name) => stack.getChildByName(name) !== null,
        namedChildType: "AdwViewStackPage",
        observe: (stack) => stack.getPages(),
    });

const createMultiLayoutViewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createControlledComponent<Adw.MultiLayoutView, string>(Component, "layoutName", {
        signal: "notify::layout-name",
        read: (view) => view.getLayoutName(),
        write: (view, name) => {
            view.setLayoutName(name);
        },
        canApply: (view, name) => view.getLayoutByName(name) !== null,
        namedChildType: "AdwLayout",
        adoptedChildType: "AdwLayout",
    });

const createToggleGroupComponent = (Component: NamedComponent<Props>): NamedComponent<object> => {
    const ActiveToggleGroup = createControlledComponent<Adw.ToggleGroup, number>(Component, "active", {
        signal: "notify::active",
        read: (group) => group.getActive(),
        write: (group, index) => {
            group.setActive(index);
        },
        observe: (group) => group.getToggles(),
    });

    return createControlledComponent<Adw.ToggleGroup, Adw.ToggleGroup["activeName"]>(ActiveToggleGroup, "activeName", {
        signal: "notify::active-name",
        read: (group) => group.getActiveName(),
        write: (group, name) => {
            group.setActiveName(name);
        },
        canApply: (group, name) => name === null || group.getToggleByName(name) !== null,
        namedChildType: "AdwToggle",
        observe: (group) => group.getToggles(),
    });
};

const createOpenStateComponent = <P extends GObject.Object>(
    Component: NamedComponent<Props>,
    prop: string,
    property: string,
    read: (object: P) => boolean,
    write: (object: P, value: boolean) => void,
    options: Pick<ControlledValue<P, boolean>, "canApply" | "observe"> = {},
): NamedComponent<object> =>
    createControlledComponent<P, boolean>(Component, prop, {
        signal: `notify::${property}`,
        read,
        write,
        ...options,
        ...(process.env.NODE_ENV === "production"
            ? {}
            : { dismissedThrough: `onNotify${prop.charAt(0).toUpperCase()}${prop.slice(1)}` }),
    });

const createOverlaySplitViewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Adw.OverlaySplitView>(
        Component,
        "showSidebar",
        "show-sidebar",
        (view) => view.getShowSidebar(),
        (view, show) => {
            view.setShowSidebar(show);
        },
    );

const createNavigationSplitViewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Adw.NavigationSplitView>(
        Component,
        "showContent",
        "show-content",
        (view) => view.getShowContent(),
        (view, show) => {
            view.setShowContent(show);
        },
    );

const createTabOverviewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Adw.TabOverview>(
        Component,
        "open",
        "open",
        (overview) => overview.getOpen(),
        (overview, open) => {
            overview.setOpen(open);
        },
        {
            canApply: (overview) => (overview.getView()?.getNPages() ?? 0) > 0,
            observe: (overview) => overview.getView()?.getPages() ?? null,
        },
    );

const createSearchBarComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Gtk.SearchBar>(
        Component,
        "searchModeEnabled",
        "search-mode-enabled",
        (bar) => bar.getSearchMode(),
        (bar, enabled) => {
            bar.setSearchMode(enabled);
        },
    );

const isSheetClosing = (props: Props): boolean => props.open === undefined || typeof props.onNotifyOpen === "function";

const useSheetCloseRequests = (props: Props): Props => ({
    ...props,
    canClose: props.canClose !== false && isSheetClosing(props),
});

const useSheetCloseWarnings = (props: Props): Props => {
    const [sheet, setSheet] = useState<Adw.BottomSheet | null>(null);
    const ref = useMergedRef(props.ref as Ref<Adw.BottomSheet> | undefined, setSheet);
    const isAnswered = isSheetClosing(props) || typeof props.onCloseAttempt === "function";

    useRefusedCloseWarning(
        sheet,
        props.canClose !== false && !isAnswered,
        "AdwBottomSheet:close-attempt",
        () =>
            "<AdwBottomSheet> was asked to close (a swipe, Escape or a click outside the sheet), but nothing " +
            "handles onNotifyOpen, so it stays open. Update open from onNotifyOpen, or leave open out to let " +
            "the sheet manage it.",
    );

    return { ...useSheetCloseRequests(props), ref };
};

const createBottomSheetComponent = (Component: NamedComponent<Props>): NamedComponent<object> => {
    const ControlledSheet = createOpenStateComponent<Adw.BottomSheet>(
        Component,
        "open",
        "open",
        (sheet) => sheet.getOpen(),
        (sheet, open) => {
            sheet.setOpen(open);
        },
    );
    const useSheetProps = process.env.NODE_ENV === "production" ? useSheetCloseRequests : useSheetCloseWarnings;

    const BottomSheet = (props: object): ReactNode => ControlledSheet(useSheetProps({ ...props }));

    return nameComponent(BottomSheet, Component.displayName);
};

export {
    createBottomSheetComponent,
    createListBoxComponent,
    createStackComponent,
    createViewStackComponent,
    createMultiLayoutViewComponent,
    createToggleGroupComponent,
    createOverlaySplitViewComponent,
    createNavigationSplitViewComponent,
    createTabOverviewComponent,
    createSearchBarComponent,
};
