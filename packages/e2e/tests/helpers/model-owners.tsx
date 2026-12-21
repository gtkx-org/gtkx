import type * as Gio from "@gtkx/gi/gio";
import type { ComponentType, ReactNode, Ref, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBin,
    AdwNavigationPage,
    AdwNavigationView,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwTabBar,
    AdwTabPage,
    AdwTabView,
    AdwToggle,
    AdwToggleGroup,
    AdwViewStack,
} from "@gtkx/jsx/adw";
import { GtkAssistant, GtkLabel, GtkListView, GtkNoSelection, GtkNotebook, GtkStack } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { useLayoutEffect, useRef, useState } from "react";
import { ItemFactory } from "./list-view-render.js";

type ModelOwnerProps = { listRef?: Ref<Gtk.ListView> | undefined; ownerRef?: RefObject<Gtk.Widget | null> };

const pages = ["First", "Second"].map((title) => <GtkLabel key={title}>{title}</GtkLabel>);

const PagesList = ({ listRef, model }: { listRef?: Ref<Gtk.ListView> | undefined; model: Gio.ListModel }) => (
    <GtkListView
        ref={listRef}
        model={model instanceof Gtk.SelectionModel ? model : <GtkNoSelection model={model} />}
        factory={<ItemFactory renderItem={() => <GtkLabel>Row</GtkLabel>} />}
    />
);

/** A component that shows the model `readModel` reads from `element`'s widget in a list on each side of the widget. */
const listedOwner = <T extends Gtk.Widget>(
    element: (ref: (owner: T | null) => void) => ReactNode,
    readModel: (owner: T) => Gio.ListModel,
): ComponentType<ModelOwnerProps> =>
    function ListedOwner({ listRef, ownerRef }): ReactNode {
        const [model, setModel] = useState<Gio.ListModel | null>(null);
        const [setOwner] = useState(() => (owner: T | null) => {
            if (ownerRef !== undefined) {
                ownerRef.current = owner;
            }

            setModel(owner && readModel(owner));
        });

        return (
            <>
                {model && <PagesList listRef={listRef} model={model} />}
                {element(setOwner)}
                {model && <PagesList model={model} />}
            </>
        );
    };

const createTabView = (): Adw.TabView => {
    const view = new Adw.TabView();
    view.append(new Gtk.Label({ label: "First" }));
    view.append(new Gtk.Label({ label: "Second" }));

    return view;
};

/** A tab view that the application creates and fills, as `createTabViewNavigator` does, beside a list of its pages. */
function SharedTabView({ listRef, ownerRef }: ModelOwnerProps): ReactNode {
    const [view] = useState(createTabView);
    const host = useRef<Adw.Bin>(null);

    useLayoutEffect(() => {
        const bin = host.current;
        bin?.setChild(view);

        if (ownerRef !== undefined) {
            ownerRef.current = view;
        }

        return () => {
            bin?.setChild(null);

            if (ownerRef !== undefined) {
                ownerRef.current = null;
            }
        };
    }, [view, ownerRef]);

    return (
        <>
            <PagesList listRef={listRef} model={view.getPages()} />
            <AdwTabBar view={view} />
            <AdwBin ref={host} />
        </>
    );
}

/** The elements that hand out a list model of their children, each beside lists of that model. */
const MODEL_OWNERS: Record<string, ComponentType<ModelOwnerProps>> = {
    AdwNavigationView: listedOwner<Adw.NavigationView>(
        (ref) => (
            <AdwNavigationView ref={ref}>
                <AdwNavigationPage title="First">{pages[0]}</AdwNavigationPage>
            </AdwNavigationView>
        ),
        (view) => view.getNavigationStack(),
    ),
    AdwSidebar: listedOwner<Adw.Sidebar>(
        (ref) => (
            <AdwSidebar ref={ref}>
                <AdwSidebarSection>
                    <AdwSidebarItem title="First" />
                </AdwSidebarSection>
            </AdwSidebar>
        ),
        (sidebar) => sidebar.getSections(),
    ),
    AdwTabView: listedOwner<Adw.TabView>(
        (ref) => (
            <AdwTabView ref={ref}>
                <AdwTabPage title="First">{pages[0]}</AdwTabPage>
                <AdwTabPage title="Second">{pages[1]}</AdwTabPage>
            </AdwTabView>
        ),
        (view) => view.getPages(),
    ),
    AdwToggleGroup: listedOwner<Adw.ToggleGroup>(
        (ref) => (
            <AdwToggleGroup ref={ref}>
                <AdwToggle label="First" />
                <AdwToggle label="Second" />
            </AdwToggleGroup>
        ),
        (group) => group.getToggles(),
    ),
    AdwViewStack: listedOwner<Adw.ViewStack>(
        (ref) => <AdwViewStack ref={ref}>{pages}</AdwViewStack>,
        (stack) => stack.getPages(),
    ),
    "an AdwTabView the application creates": SharedTabView,
    GtkAssistant: listedOwner<Gtk.Assistant>(
        (ref) => createPortal(<GtkAssistant ref={ref}>{pages}</GtkAssistant>, rootElement),
        (assistant) => assistant.getPages(),
    ),
    GtkNotebook: listedOwner<Gtk.Notebook>(
        (ref) => <GtkNotebook ref={ref}>{pages}</GtkNotebook>,
        (notebook) => notebook.getPages(),
    ),
    GtkStack: listedOwner<Gtk.Stack>(
        (ref) => <GtkStack ref={ref}>{pages}</GtkStack>,
        (stack) => stack.getPages(),
    ),
};

export { MODEL_OWNERS, type ModelOwnerProps };
