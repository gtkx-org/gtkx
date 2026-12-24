---
title: "Split View Navigator"
description: "Keep a sidebar selection beside its detail pages with the split view navigator."
---

# Split View Navigator

`createSplitViewNavigator` keeps its first screen in the sidebar and places the other screens in a content stack. Use it when the sidebar selects data, such as a folder whose messages appear beside it:

<<< @/figures/guide/navigation-split-view.tsx [src/mail.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-split-view-light.png" width="720" height="420" loading="lazy" alt="A window with a sidebar titled Mail holding a selected Inbox row, beside a content pane whose header bar is titled Inbox above a centered Open message 1 button." />
    <img class="result-dark" src="/figures/guide-navigation-split-view-dark.png" width="720" height="420" loading="lazy" alt="A window with a sidebar titled Mail holding a selected Inbox row, beside a content pane whose header bar is titled Inbox above a centered Open message 1 button." />
    <figcaption>Captured from the sample above. The navigator opens on the Inbox folder, which the sidebar selects first.</figcaption>
</figure>

`AdwSidebar` selects its first item on its own, and `activated` fires only when the user activates a row. The sample therefore names a content screen in `initialRouteName`, with `initialParams`, so the pane opens on the folder the sidebar shows as selected instead of on the placeholder.

The navigator comes from `@gtkx/navigation` and renders inside a [`NavigationContainer`](/guide/navigation#navigationcontainer).

## Selecting content

In a split view, `navigate` selects a content route: it updates that route and removes pages above it. Use `push` to keep multiple copies of a content page.

A content route that is not open yet is pushed above the current one, as in a stack. In a sidebar of distinct section screens, as in a settings app, `navigate("Proxy")` from Wi-Fi therefore leaves a Back button to Wi-Fi, and `popTo` replaces only the top page, which keeps the previous section beneath a section's sub-page. Reset the content instead, keeping the sidebar's own route so the sidebar is not remounted:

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
            if (section)
                navigation.reset({
                    index: 1,
                    routes: [route, { name: section.name }],
                });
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

The sidebar stays pinned beneath the content routes. Going back from the first content page clears the selection and restores `contentPlaceholder`.

Content pages use the [stack's](/guide/navigation#stack-navigator) headers, back controls and transition events. The first selection fills an empty pane and emits no page transition.

Focus follows the selected content route even when the sidebar remains visible. A sidebar's `useFocusEffect` therefore stops when a content page is selected; refresh sidebar data based on the data source or navigation state instead.

## Collapsing the panes

`collapseCondition` collapses the panes while an [`Adw.BreakpointCondition`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/type_func.BreakpointCondition.parse.html) holds, measured against the navigator's size. Setting `collapsed` from a breakpoint's `onApply` and `onUnapply` handlers lands after GTK has moved focus, and widening the window can then select the focused sidebar row. Use `collapsed` when the layout depends on application state rather than size.

As with [window breakpoints](/guide/native-state#window-breakpoints), give the window a minimum size the collapsed layout fits:

```tsx
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import { NavigationContainer } from "@gtkx/navigation";

export const App = () => (
    <AdwApplicationWindow title="Mail" widthRequest={360} heightRequest={294}>
        <NavigationContainer>
            <Mail />
        </NavigationContainer>
    </AdwApplicationWindow>
);
```

Going back from the content to the sidebar of collapsed panes removes the content screens. Turn on the [`v3KeptSplitViewContent`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3keptsplitviewcontent) future flag to keep them, as libadwaita does, so the content is as the user left it when they open it again or widen the window. The content routes then stay in the navigator's state, whose `index` is `0` while the sidebar shows. A sidebar that selects the open item should read it at `index`:

```tsx
const openFolder = useNavigationState<MailParams, string | null>((state) => {
    const params = state.routes[state.index]?.params;

    return params && "folder" in params ? params.folder : null;
});
```

`useSplitViewCollapsed()` tells the navigator's screens whether the panes are collapsed, whether `collapsed` or `collapseCondition` collapsed them. libadwaita's [`AdwSidebar`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.Sidebar.html) switches to page mode with the breakpoint that collapses its split view, so a sidebar screen should read the hook instead of repeating the condition in a window breakpoint:

```tsx
import * as Adw from "@gtkx/gi/adw";
import { AdwSidebar, AdwSidebarItem, AdwSidebarSection } from "@gtkx/jsx/adw";
import {
    type SplitViewScreenProps,
    useSplitViewCollapsed,
} from "@gtkx/navigation";

const folders = ["Inbox", "Sent", "Archive"];

const Folders = ({
    navigation,
}: SplitViewScreenProps<MailParams, "Folders">) => {
    const isCollapsed = useSplitViewCollapsed();

    return (
        <AdwSidebar
            mode={isCollapsed ? Adw.SidebarMode.PAGE : Adw.SidebarMode.SIDEBAR}
            onActivated={(index) => {
                const folder = folders[index];
                if (folder) navigation.navigate("Messages", { folder });
            }}
        >
            <AdwSidebarSection>
                {folders.map((folder) => (
                    <AdwSidebarItem key={folder} title={folder} />
                ))}
            </AdwSidebarSection>
        </AdwSidebar>
    );
};
```

Sizing and sidebar placement are covered by the [split view configuration reference](/reference/@gtkx/navigation/type-aliases/SplitViewNavigationConfig).
