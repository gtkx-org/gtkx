import type * as Adw from "@gtkx/gi/adw";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, type Ref, useMemo, useRef, useState } from "react";
import type { Props } from "../reconciler/registry.js";
import { type ControlledValue, useControlledValue } from "../hooks/use-controlled-value.js";
import { useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { applyWrite } from "../reconciler/signals.js";
import { afterLayout } from "../utils/after-layout.js";
import { formerIndices, getCarouselPages, shownPages } from "../utils/carousel.js";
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
        throw new RangeError("An index must be a whole number");
    }

    return value;
};

/** Selects `child` and no other through `select`, or none for a negative `index`. */
const writeSelection = <C extends Gtk.Widget>(
    box: Gtk.ListBox | Gtk.FlowBox,
    index: number,
    child: C | null,
    select: (child: C) => void,
): void => {
    if (index < 0 || (child !== null && box.getSelectionMode() === Gtk.SelectionMode.MULTIPLE)) {
        box.unselectAll();
    }

    if (child !== null) {
        select(child);
    }
};

const createListBoxComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createControlledComponent<Gtk.ListBox, number>(Component, "selectedIndex", {
        signal: "selected-rows-changed",
        parse: desiredIndex,
        read: (box) => box.getSelectedRow()?.getIndex() ?? -1,
        write: (box, index) => {
            writeSelection(box, index, box.getRowAtIndex(index), (row) => {
                box.selectRow(row);
            });
        },
        observe: (box) => box.observeChildren(),
    });

const createFlowBoxComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createControlledComponent<Gtk.FlowBox, number>(Component, "selectedIndex", {
        signal: "selected-children-changed",
        parse: desiredIndex,
        read: (box) => {
            const [child, ...others] = box.getSelectedChildren();

            return others.length > 0 ? undefined : (child?.getIndex() ?? -1);
        },
        write: (box, index) => {
            writeSelection(box, index, box.getChildAtIndex(index), (child) => {
                box.selectChild(child);
            });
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

const scrollAfterLayout = (carousel: Adw.Carousel, page: Gtk.Widget, isAnimated: boolean): void => {
    afterLayout(carousel, () => {
        if (shownPages.get(carousel) === page && page.getParent() === carousel) {
            applyWrite("page", () => {
                carousel.scrollTo(page, isAnimated);
            });
        }
    });
};

/**
 * Scrolls `carousel` to the page at `index` once GTK has laid out its pages. The transition is left out when the
 * carousel opens, when the page it showed is gone, or when its pages changed around the index it shows, unless it
 * reveals the pages it adds: libadwaita follows a page that is being revealed only with a transition.
 */
const scrollToPage = (carousel: Adw.Carousel, index: number): void => {
    const page = carousel.getNthPage(index);
    const isOnScreen = carousel.getMapped() && carousel.getWidth() > 0;
    const isTurned = shownPages.get(carousel)?.getParent() === carousel && formerIndices.get(carousel) !== index;
    shownPages.set(carousel, page);
    scrollAfterLayout(carousel, page, isOnScreen && (isTurned || carousel.getRevealDuration() > 0));
};

/**
 * Follows the pages the user moves the carousel to. With `page` given, its handler does not hear the end of a scroll
 * that GTKX made, whether or not it was animated, and a scroll that ends before the page is fully revealed goes on.
 */
const followShownPage = (props: Props): Props => ({
    ...props,
    onPageChanged: (index: number, carousel: Adw.Carousel): void => {
        const page = getCarouselPages(carousel)[index];
        const report = props.onPageChanged as ((index: number, carousel: Adw.Carousel) => void) | null | undefined;

        if (props.page !== undefined && page !== undefined && shownPages.get(carousel) === page) {
            if (carousel.getPosition() !== index) {
                scrollAfterLayout(carousel, page, true);
            }

            return;
        }

        shownPages.set(carousel, page);
        report?.(index, carousel);
    },
});

const createCarouselComponent = (Component: NamedComponent<Props>): NamedComponent<object> => {
    const ControlledCarousel = createControlledComponent<Adw.Carousel, number>(Component, "page", {
        signal: "page-changed",
        parse: desiredIndex,
        read: (carousel) => {
            const page = shownPages.get(carousel);

            return page === undefined ? undefined : getCarouselPages(carousel).indexOf(page);
        },
        write: scrollToPage,
        canApply: (carousel, index) => index >= 0 && index < carousel.getNPages(),
        observe: (carousel) => carousel.observeChildren(),
    });

    const Carousel = (props: object): ReactNode => ControlledCarousel(followShownPage({ ...props }));

    return nameComponent(Carousel, Component.displayName);
};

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
    createFlowBoxComponent,
    createCarouselComponent,
    createStackComponent,
    createViewStackComponent,
    createMultiLayoutViewComponent,
    createToggleGroupComponent,
    createOverlaySplitViewComponent,
    createNavigationSplitViewComponent,
    createTabOverviewComponent,
    createSearchBarComponent,
};
