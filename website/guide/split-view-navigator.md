---
title: "Split View Navigator"
description: "Keep a sidebar selection beside its detail pages with the split view navigator."
---

# Split View Navigator

[`createSplitViewNavigator`](/reference/@gtkx/navigation/functions/createSplitViewNavigator) keeps its first screen in the sidebar and places the other screens in a content stack. Use it when the sidebar selects data, such as a folder whose messages appear beside it:

<<< @/figures/guide/navigation-split-view.tsx [src/mail.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-split-view-light.png" width="720" height="420" loading="lazy" alt="A window with a sidebar titled Mail holding a selected Inbox row, beside a content pane whose header bar is titled Inbox above a centered Open message 1 button." />
    <img class="result-dark" src="/figures/guide-navigation-split-view-dark.png" width="720" height="420" loading="lazy" alt="A window with a sidebar titled Mail holding a selected Inbox row, beside a content pane whose header bar is titled Inbox above a centered Open message 1 button." />
    <figcaption>Captured from the sample above. The navigator opens on the Inbox folder, which the sidebar selects first.</figcaption>
</figure>

`AdwSidebar` selects its first item on its own, so the sample opens that folder with `initialRouteName` and `initialParams`.

The navigator comes from `@gtkx/navigation` and renders inside a [`NavigationContainer`](/guide/navigation#navigationcontainer).

## Selecting content

In a split view, `navigate` selects a content route: it updates that route and removes pages above it. Use `push` to keep multiple copies of a content page.

A content route that is not open yet is pushed above the current one, as in a stack. When each sidebar row has a screen of its own, as in a settings app, `navigate("Proxy")` from Wi-Fi therefore leaves a Back button to Wi-Fi. To switch from one section to another, reset the content instead, and keep the sidebar's own route so that the sidebar stays mounted:

```tsx
import { GtkLabel, GtkListBox, GtkListBoxRow } from "@gtkx/jsx/gtk";
import type { SplitViewScreenProps } from "@gtkx/navigation";

type SettingsParams = {
    Sections: undefined;
    Wifi: undefined;
    Proxy: undefined;
};

const sections = [
    { name: "Wifi", label: "Wi-Fi" },
    { name: "Proxy", label: "Proxy" },
] as const;

const Sections = ({
    navigation,
    route,
}: SplitViewScreenProps<SettingsParams, "Sections">) => (
    <GtkListBox
        cssClasses={["navigation-sidebar"]}
        onRowActivated={(row) => {
            const section = sections[row.getIndex()];
            if (!section) return;
            const { name } = section;
            const isOtherOpen = navigation
                .getState()
                .routes.some(
                    (open) => open.name !== route.name && open.name !== name,
                );
            if (isOtherOpen)
                navigation.reset({
                    index: 1,
                    routes: [route, { key: name, name }],
                });
            else navigation.navigate(name);
        }}
    >
        {sections.map((section) => (
            <GtkListBoxRow key={section.name}>
                <GtkLabel label={section.label} xalign={0} />
            </GtkListBoxRow>
        ))}
    </GtkListBox>
);
```

The sidebar stays pinned beneath the content routes. While the panes are side by side, going back from the first content page removes that page and shows `contentPlaceholder`.

Content pages use the [stack's](/guide/navigation#stack-navigator) headers, back controls and transition events.

## Collapsing the panes

`collapseCondition` collapses the panes while an [`Adw.BreakpointCondition`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/type_func.BreakpointCondition.parse.html) holds, measured against the navigator's size. As with [window breakpoints](/guide/adaptive-layouts#window-breakpoints), give the window a minimum size the collapsed layout fits. Use `collapsed` when the layout depends on application state instead of size.

With the [`v3KeptSplitViewContent`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3keptsplitviewcontent) future flag, which a new project turns on, going back to the sidebar of collapsed panes keeps the content screens. Without it, they are removed.

An `AdwSidebar` that fills the window should look like a page rather than a sidebar. Read [`useSplitViewCollapsed()`](/reference/@gtkx/navigation/functions/useSplitViewCollapsed) in the sidebar screen to switch its mode:

```tsx
import * as Adw from "@gtkx/gi/adw";
import { AdwSidebar } from "@gtkx/jsx/adw";
import { useSplitViewCollapsed } from "@gtkx/navigation";

const Folders = () => {
    const isCollapsed = useSplitViewCollapsed();

    return (
        <AdwSidebar
            mode={isCollapsed ? Adw.SidebarMode.PAGE : Adw.SidebarMode.SIDEBAR}
        >
            {/* The sections of the first sample */}
        </AdwSidebar>
    );
};
```

The [split view configuration reference](/reference/@gtkx/navigation/type-aliases/SplitViewNavigationConfig) covers sizing and sidebar placement.
