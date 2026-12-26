---
title: "Tabs Across Windows"
description: "Let the user move document tabs between windows."
---

# Tabs Across Windows

The [tab view navigator](/guide/tab-view-navigator) can hand its tabs to other windows. This page builds an app whose user drags a tab out into a new window, drags it into another window, or moves it from its menu.

## Give each window a view

Create an `Adw.TabView` for each window and keep the list in state, so that `openWindow` can return a view before its window renders:

```tsx [src/app.tsx]
import * as Adw from "@gtkx/gi/adw";
import { AdwApplication } from "@gtkx/jsx/adw";
import { TabViewScreenOwner } from "@gtkx/navigation";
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
        </AdwApplication>
    );
};
```

`TabViewScreenOwner` keeps the screen of a moved tab mounted, such as a terminal with a running shell, after the window that opened the tab closes. Without it, that screen starts again in its new window. The owner also changes where an error in a screen goes: it reaches the error boundaries around the owner, and a boundary there replaces every window. To handle the error in its own tab, render the boundaries in the navigator's `screenLayout`, as the [`TabViewScreenOwner` reference](/reference/@gtkx/navigation/functions/TabViewScreenOwner) shows.

## Move tabs between the windows

Each window renders its own `NavigationContainer` and a navigator that receives the view of the window. The navigator calls `onCreateWindow` when the user drags a tab out, and the tab becomes the first one of the new window. To move a tab from its [context menu](/guide/tab-view-navigator#tab-context-menu), transfer its native page with [`transferPage`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/method.TabView.transfer_page.html). The page has the same position in the view as its route has in the state.

Export `Tabs`, `Document` and `DocumentParams` from the [navigator's sample](/guide/tab-view-navigator) for this window:

```tsx [src/document-window.tsx]
import type * as Adw from "@gtkx/gi/adw";
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import {
    NavigationContainer,
    useNavigationContainerRef,
} from "@gtkx/navigation";
import { useRef } from "react";
import { Document, type DocumentParams, Tabs } from "./documents.js";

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

A tab takes its params and its mounted screen along, and no `usePreventRemove` guard can hold it back. Moving the last tab out of a window ends in an unhandled `CLOSE_TAB`, as closing it does, so the sample closes the empty window.

The [Adwaita demo](https://github.com/gtkx-org/gtkx/tree/v2.10.0/examples/adwaita-demo) adds shortcuts and the overview to such windows.
