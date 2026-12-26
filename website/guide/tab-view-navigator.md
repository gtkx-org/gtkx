---
title: "Tab View Navigator"
description: "Open any number of documents as tabs, with an overview and context menus, using the tab view navigator."
---

# Tab View Navigator

[`createTabViewNavigator`](/reference/@gtkx/navigation/functions/createTabViewNavigator) renders its routes as the pages of an `AdwTabView`, with an `AdwTabBar` under the header and an optional `AdwTabOverview`. Unlike the [tab navigator](/guide/navigation#tab-navigator), it opens any number of tabs from one screen, so a document or browser window declares the screen once and opens it repeatedly:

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

Closing the last tab is left unhandled, so the container's `onUnhandledAction` can close the window. `usePreventRemove` is not asked then, so check for unsaved edits before you close the window. In a section of the app, set [`replaceLastTab`](/reference/@gtkx/navigation/type-aliases/TabViewRouterOptions#replacelasttab) to open a new tab instead.

An `AdwTabButton` shows the number of tabs and opens the overview with the `overview.open` action, as in the sample above. It needs the navigator's native view, which [`useTabView`](/reference/@gtkx/navigation/functions/useTabView) returns inside the navigator.

The [tab view configuration reference](/reference/@gtkx/navigation/type-aliases/TabViewNavigationConfig) lists the settings of the bars, the overview and the menu. <span id="dropping-content-on-tabs"></span>To let tabs take other content, such as a file from another app, pass an [`extraDropTarget`](/reference/@gtkx/navigation/type-aliases/TabViewNavigationConfig#extradroptarget).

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

## Windows and transfers

To let the user drag a tab into a window of its own, pass `onCreateWindow`. [Tabs Across Windows](/guide/tab-windows) shows the windows, a menu item that moves a tab, and how to keep a moved screen running after its first window closes.

## Tabs without the navigator

Ordinary `AdwTabView` children work for tabs that share their parent's React lifetime. For tabs the user opens, closes, reorders and drags between windows, use the tab view navigator, which keeps the open tabs in navigation state and follows native transfers.

To let the user close a tab, handle `onClosePage`: remove the page from your state and confirm the close, as in the sample. [Closing](/guide/modals-and-portals#closing) covers the elements that work this way.

<<< @/figures/guide/components-tabs.tsx [src/documents.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-tabs-light.png" width="400" height="260" loading="lazy" alt="A window titled AdwTabView with a tab bar holding a selected Notes tab with a close button and an Ideas tab, above the Notes page." />
    <img class="result-dark" src="/figures/guide-components-tabs-dark.png" width="400" height="260" loading="lazy" alt="A window titled AdwTabView with a tab bar holding a selected Notes tab with a close button and an Ideas tab, above the Notes page." />
    <figcaption>Captured from the sample above. The tab bar shows a tab for each page the component renders.</figcaption>
</figure>
