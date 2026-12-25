---
title: "Tab View Navigator"
description: "Open any number of documents as tabs, with context menus and window transfers, using the tab view navigator."
---

# Tab View Navigator

`createTabViewNavigator` renders its routes as the pages of an `AdwTabView`, with an `AdwTabBar` under the header and an optional `AdwTabOverview`. Unlike the [tab navigator](/guide/navigation#tab-navigator), it opens any number of tabs from one screen, so a document or browser window declares the screen once and opens it repeatedly:

<<< @/figures/guide/navigation-tab-view.tsx [src/documents.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-tab-view-light.png" width="440" height="280" loading="lazy" alt="A window titled Documents with a button counting 2 tabs in its header, a tab bar holding an Untitled tab and a selected Related tab, and a page showing Related and an Open related button." />
    <img class="result-dark" src="/figures/guide-navigation-tab-view-dark.png" width="440" height="280" loading="lazy" alt="A window titled Documents with a button counting 2 tabs in its header, a tab bar holding an Untitled tab and a selected Related tab, and a page showing Related and an Open related button." />
    <figcaption>Captured from the sample above after clicking <strong>Open related</strong> in the first tab.</figcaption>
</figure>

The navigator comes from `@gtkx/navigation` and renders inside a [`NavigationContainer`](/guide/navigation#navigationcontainer).

## Opening and closing tabs

Tabs are addressed by route key. The navigation object adds [tab actions](/reference/@gtkx/navigation/type-aliases/TabViewActionHelpers) such as `openTab`, `closeTab`, `selectTab` and `pinTab`, also available as `TabViewActions`.

[Screen options](/reference/@gtkx/navigation/type-aliases/TabViewNavigationOptions) set the native tab page's properties, such as `title`, `icon`, `loading` and `needsAttention`.

`navigate` selects the last open tab of a screen and updates its params, or opens one when none is open. Give the screen a `getId` to identify tabs by their params: `navigate` and `openTab` then select the tab with the same id and open a new tab for a new id.

Native interaction flows back into the state: selecting a tab emits a cancellable `tabPress`, dragging reorders the route, and the close button dispatches `closeTab`, which `usePreventRemove` can refuse.

Closing the last tab is left unhandled, so a parent navigator or the container's `onUnhandledAction` decides whether the window closes. A tab view inside a section of the app has no window to close; set `replaceLastTab` there, and closing the last tab replaces it with a new tab of the initial route.

An `AdwTabButton` shows the number of tabs and opens the overview with the `overview.open` action, as in the sample above. It needs the navigator's native view, which `useTabView` returns inside the navigator.

The overview's `open` follows the same rule as other [open-state props](/guide/modals-and-portals#closing): when given, update it from `onOpenChange`, or leave it out to let the overview open and close on its own. The [tab view configuration reference](/reference/@gtkx/navigation/type-aliases/TabViewNavigationConfig) lists the settings of the bars, the overview, the menu and the drop target.

## Tab context menu

`renderMenu` declares the menu that right-clicking a tab or pressing Shift+F10 opens, and [`onSetupMenu`](/reference/@gtkx/navigation/type-aliases/TabViewNavigationConfig#onsetupmenu) reports the tab it opens for:

```tsx
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import {
    NavigationContainer,
    TabViewActions,
    useNavigationContainerRef,
} from "@gtkx/navigation";
import { useRef } from "react";

export const DocumentWindow = () => {
    const navigation = useNavigationContainerRef<DocumentParams>();
    const menuTab = useRef<string | null>(null);

    return (
        <AdwApplicationWindow
            actions={
                <GSimpleAction
                    name="close-others"
                    onActivate={() =>
                        navigation.dispatch(
                            TabViewActions.closeOtherTabs(
                                menuTab.current ?? undefined,
                            ),
                        )
                    }
                />
            }
        >
            <NavigationContainer ref={navigation}>
                <Tabs.Navigator
                    renderMenu={(ref) => (
                        <GMenu
                            ref={ref}
                            items={[
                                {
                                    label: "Close Other Tabs",
                                    action: "win.close-others",
                                },
                            ]}
                        />
                    )}
                    onSetupMenu={(route) => {
                        menuTab.current = route?.key ?? null;
                    }}
                >
                    <Tabs.Screen name="Document" component={Document} />
                </Tabs.Navigator>
            </NavigationContainer>
        </AdwApplicationWindow>
    );
};
```

To reuse a menu model that already exists, such as one shared with another widget, pass it as `menuModel` instead. A navigator given both `renderMenu` and `menuModel` throws.

## Dropping content on tabs

`extraDropTarget` lets tabs take other content, such as a card dragged from the page or a file from another app, and `onExtraDragDrop` receives it with the route of the tab. To refuse a tab before the drop, or to choose between a copy and a move, return the action from [`onExtraDragValue`](/reference/@gtkx/navigation/type-aliases/TabViewNavigationConfig#onextradragvalue). `extraDragPreload` loads the content early enough for that handler to read it:

```tsx
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";

<Tabs.Navigator
    extraDropTarget={{
        actions: Gdk.DragAction.MOVE,
        types: [GObject.TYPE_STRING],
    }}
    extraDragPreload
    onExtraDragValue={(route, value) =>
        canMoveCard(value?.getString(), route.params.title)
            ? Gdk.DragAction.MOVE
            : Gdk.DragAction.NONE
    }
    onExtraDragDrop={(route, value) =>
        moveCard(value.getString(), route.params.title)
    }
>
    <Tabs.Screen name="Document" component={Document} />
</Tabs.Navigator>;
```

## Windows and transfers

Pass `onCreateWindow` to open a window for a tab dragged out: create an `Adw.TabView`, store it, and return it. Render the new window with its own `NavigationContainer` and a navigator that receives that view through the `view` prop; the transferred page becomes its initial route.

To move a tab from its [context menu](#tab-context-menu) instead, transfer its native page to the view of the new window with [`transferPage`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/method.TabView.transfer_page.html). The page has the same position in the view as its route has in the state. Every window passes its navigator a `view` here, the first one included, so each can transfer its tabs. `Tabs`, `Document` and `DocumentParams` are those of the sample at the top of this page:

```tsx [src/document-window.tsx]
import type * as Adw from "@gtkx/gi/adw";
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import {
    NavigationContainer,
    useNavigationContainerRef,
} from "@gtkx/navigation";
import { useRef } from "react";

type DocumentWindowProps = {
    view: Adw.TabView;
    openWindow: () => Adw.TabView;
    onClose: () => void;
};

export const DocumentWindow = ({
    view,
    openWindow,
    onClose,
}: DocumentWindowProps) => {
    const navigation = useNavigationContainerRef<DocumentParams>();
    const menuTab = useRef<string | null>(null);

    const moveTab = () => {
        const routes = navigation.getRootState()?.routes ?? [];
        const position = routes.findIndex(({ key }) => key === menuTab.current);
        view.transferPage(view.getNthPage(position), openWindow(), 0);
    };

    return (
        <AdwApplicationWindow
            title="Documents"
            defaultWidth={800}
            defaultHeight={600}
            onCloseRequest={() => {
                onClose();
                return true;
            }}
            actions={<GSimpleAction name="move-tab" onActivate={moveTab} />}
        >
            <NavigationContainer
                ref={navigation}
                onUnhandledAction={({ type }) => {
                    if (type === "CLOSE_TAB") onClose();
                }}
            >
                <Tabs.Navigator
                    view={view}
                    onCreateWindow={openWindow}
                    onSetupMenu={(route) => {
                        menuTab.current = route?.key ?? null;
                    }}
                    renderMenu={(ref) => (
                        <GMenu
                            ref={ref}
                            items={[
                                {
                                    label: "Move to New Window",
                                    action: "win.move-tab",
                                },
                            ]}
                        />
                    )}
                    screenOptions={({ route }) => ({
                        title: route.params.title,
                    })}
                >
                    <Tabs.Screen
                        name="Document"
                        component={Document}
                        initialParams={{ title: "Untitled" }}
                    />
                </Tabs.Navigator>
            </NavigationContainer>
        </AdwApplicationWindow>
    );
};
```

```tsx [src/app.tsx]
import * as Adw from "@gtkx/gi/adw";
import { AdwApplication } from "@gtkx/jsx/adw";
import { useState } from "react";
import { DocumentWindow } from "./document-window.js";

const createWindow = () => ({
    id: crypto.randomUUID(),
    view: new Adw.TabView(),
});

export const App = () => {
    const [windows, setWindows] = useState(() => [createWindow()]);

    const openWindow = () => {
        const opened = createWindow();
        setWindows((current) => [...current, opened]);
        return opened.view;
    };

    const closeWindow = (id: string) => {
        setWindows((current) => current.filter((window) => window.id !== id));
    };

    return (
        <AdwApplication>
            {windows.map(({ id, view }) => (
                <DocumentWindow
                    key={id}
                    view={view}
                    openWindow={openWindow}
                    onClose={() => closeWindow(id)}
                />
            ))}
        </AdwApplication>
    );
};
```

A tab that moves to another window, by a drag or with `transferPage`, joins that navigator with its params, and its screen stays mounted: it reads the contexts around the new navigator, and its dialogs present over the new window. It also keeps its route key, unless a tab there already has that key: the tab that arrives then gets a new one. The move asks no `usePreventRemove` or `beforeRemove` listener, and moving a window's last tab out ends in an unhandled `CLOSE_TAB`, as closing it does. A tab whose screen the other navigator does not have goes back to the view it came from, as does one dropped on an `AdwTabView` that no navigator renders.

A screen lives as long as the window that opened it. When that window closes, the screens of the tabs that moved out of it mount again where they are, so keep state that must outlast it in params or an external store.

To keep those screens mounted instead, such as a terminal with a running shell, render one [`TabViewScreenOwner`](/reference/@gtkx/navigation/functions/TabViewScreenOwner) above the windows of the app, here in the `App` above:

```tsx
import { TabViewScreenOwner } from "@gtkx/navigation";

<AdwApplication>
    <TabViewScreenOwner>
        {windows.map(({ id, view }) => (
            <DocumentWindow
                key={id}
                view={view}
                openWindow={openWindow}
                onClose={() => closeWindow(id)}
            />
        ))}
    </TabViewScreenOwner>
</AdwApplication>;
```

Every screen below the owner belongs to it, including those whose tabs never move. Its errors and suspensions therefore reach the boundaries around the owner, not those inside the window, and a boundary there replaces or hides every window. Give the navigator a `screenLayout` that renders the boundaries around each screen, here with the `ErrorBoundary` of [react-error-boundary](https://github.com/bvaughn/react-error-boundary):

```tsx
<Tabs.Navigator
    view={view}
    screenLayout={({ children }) => (
        <ErrorBoundary fallback={<GtkLabel label="This document failed." />}>
            <Suspense fallback={<AdwSpinner />}>{children}</Suspense>
        </ErrorBoundary>
    )}
>
    <Tabs.Screen name="Document" component={Document} />
</Tabs.Navigator>
```

The [Adwaita demo](https://github.com/gtkx-org/gtkx/tree/v2.10.0/examples/adwaita-demo) shows the complete window lifecycle with menus, shortcuts and the overview.

## Tabs without the navigator

Ordinary `AdwTabView` children work for tabs that share their parent's React lifetime. For tabs the user opens, closes, reorders and drags between windows, use the tab view navigator, which keeps the open tabs in navigation state and follows native transfers.

A JSX tab stays open while React renders it. To let the user close tabs with their close buttons or the tab overview, handle `onClosePage`: remove the page from the state that renders it and confirm the close. Without a handler, the close does nothing and GTKX warns in development; see [Closing](/guide/modals-and-portals#closing).

<<< @/figures/guide/components-tabs.tsx [src/documents.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-tabs-light.png" width="400" height="260" loading="lazy" alt="A window titled AdwTabView with a tab bar holding a selected Notes tab with a close button and an Ideas tab, above the Notes page." />
    <img class="result-dark" src="/figures/guide-components-tabs-dark.png" width="400" height="260" loading="lazy" alt="A window titled AdwTabView with a tab bar holding a selected Notes tab with a close button and an Ideas tab, above the Notes page." />
    <figcaption>Captured from the sample above. The tab bar shows a tab for each page the component renders.</figcaption>
</figure>

`onNotifySelectedPage` reports the selection libadwaita makes: the first page once the view mounts, and the neighbour it selects after your state drops the selected page, so a window subtitle or per-tab action mirrored from that handler stays current.
