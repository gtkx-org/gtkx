import type * as Adw from "@gtkx/gi/adw";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { kebabCase } from "@gtkx/utils";
import { type ReactNode, type Ref, useLayoutEffect, useMemo, useRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import type { Props } from "../reconciler/registry.js";
import { applyControlledValue, type ControlledValue, useControlledValue } from "../hooks/use-controlled-value.js";
import { useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { applyWrite } from "../reconciler/signals.js";
import { afterLayout } from "../utils/after-layout.js";
import { formerIndices, getCarouselPages, pendingPages, shownPages } from "../utils/carousel.js";
import { appHandlerNameFor } from "../utils/dismissal.js";
import { ControlledChildrenContext } from "./controlled-context.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

type ControlOptions<P extends GObject.Object, V> = ControlledValue<P, V> & {
    parse?: (value: unknown) => V | undefined;
    adoptedChildType?: string;
    dismissedThrough?: string;
    isWrittenOnMount?: boolean;
};

const createControlledComponent = <P extends GObject.Object, V>(
    Component: NamedComponent<Props>,
    prop: string,
    operations: ControlOptions<P, V>,
): NamedComponent<object> => {
    const { dismissedThrough, isWrittenOnMount = true } = operations;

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

        const notify = useControlledValue(ref, { prop, value, handlerName }, operations);

        const context = useMemo(
            () =>
                operations.adoptedChildType === undefined ? null : { typeName: operations.adoptedChildType, notify },
            [notify],
        );

        if (isWrittenOnMount) {
            const runOuter = nativeProps.runOnMount as ((object: P) => void) | undefined;

            nativeProps.runOnMount = (object: P): void => {
                runOuter?.(object);
                applyControlledValue(object, value, prop, operations);
            };
        }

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
    pendingPages.set(carousel, page);

    afterLayout(carousel, () => {
        if (pendingPages.get(carousel) !== page) {
            return;
        }

        pendingPages.delete(carousel);

        if (page.getParent() === carousel) {
            applyWrite("page", () => {
                carousel.scrollTo(page, isAnimated);
            });
        }
    });
};

const scrollToPage = (carousel: Adw.Carousel, index: number): void => {
    const page = carousel.getNthPage(index);
    const isOnScreen = carousel.getMapped() && carousel.getWidth() > 0;
    const isTurned = shownPages.get(carousel)?.getParent() === carousel && formerIndices.get(carousel) !== index;
    shownPages.set(carousel, page);
    scrollAfterLayout(carousel, page, isOnScreen && (isTurned || carousel.getRevealDuration() > 0));
};

const followShownPage = (props: Props): Props => ({
    ...props,
    onPageChanged: (index: number, carousel: Adw.Carousel): void => {
        if (pendingPages.has(carousel)) {
            return;
        }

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
    operations: Omit<ControlOptions<P, boolean>, "signal">,
): NamedComponent<object> =>
    createControlledComponent<P, boolean>(Component, prop, {
        signal: `notify::${kebabCase(prop)}`,
        ...operations,
        ...(process.env.NODE_ENV === "production"
            ? {}
            : { dismissedThrough: `onNotify${prop.charAt(0).toUpperCase()}${prop.slice(1)}` }),
    });

/**
 * TODO: An overlay split view of libadwaita 1.9 gives its content a negative width when its sidebar starts closed and
 * opens before the first frame. Without Glitter, `showSidebar` is therefore first written in the layout effect, where a
 * sidebar that an effect opens is open from the first frame. Write it on mount, as for the other views, once GTKX 3
 * requires Glitter.
 * https://github.com/gtkx-org/gtkx/issues/3591
 */
const createOverlaySplitViewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Adw.OverlaySplitView>(Component, "showSidebar", {
        read: (view) => view.getShowSidebar(),
        write: (view, isShown) => {
            view.setShowSidebar(isShown);
        },
        isWrittenOnMount: future.v3UseGlitter,
    });

const createNavigationSplitViewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Adw.NavigationSplitView>(Component, "showContent", {
        read: (view) => view.getShowContent(),
        write: (view, isShown) => {
            view.setShowContent(isShown);
        },
    });

const createTabOverviewComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createOpenStateComponent<Adw.TabOverview>(Component, "open", {
        read: (overview) => overview.getOpen(),
        write: (overview, isOpen) => {
            overview.setOpen(isOpen);
        },
        canApply: (overview) => (overview.getView()?.getNPages() ?? 0) > 0,
        observe: (overview) => overview.getView()?.getPages() ?? null,
    });

const focusSearch = (entry: unknown): void => {
    if (entry instanceof Gtk.Entry) {
        entry.grabFocusWithoutSelecting();
    } else if (entry instanceof Gtk.SearchEntry) {
        entry.grabFocus();
    }
};

const useSearchFocus = (props: Props): Props => {
    const mountedRef = useRef<Gtk.SearchBar | null>(null);

    useLayoutEffect(() => {
        const bar = mountedRef.current;
        mountedRef.current = null;

        if (bar?.getSearchMode() === true) {
            focusSearch(props.entry === undefined ? bar.getChild() : props.entry);
        }
    });

    return {
        ...props,
        runOnMount: (bar: Gtk.SearchBar): void => {
            mountedRef.current = bar;
        },
    };
};

const createSearchBarComponent = (Component: NamedComponent<Props>): NamedComponent<object> => {
    const ControlledSearchBar = createOpenStateComponent<Gtk.SearchBar>(Component, "searchModeEnabled", {
        read: (bar) => bar.getSearchMode(),
        write: (bar, isEnabled) => {
            bar.setSearchMode(isEnabled);
        },
    });

    const SearchBar = (props: object): ReactNode => ControlledSearchBar(useSearchFocus({ ...props }));

    return nameComponent(SearchBar, Component.displayName);
};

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
    const ControlledSheet = createOpenStateComponent<Adw.BottomSheet>(Component, "open", {
        read: (sheet) => sheet.getOpen(),
        write: (sheet, isOpen) => {
            sheet.setOpen(isOpen);
        },
    });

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
