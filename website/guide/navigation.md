---
title: "Navigation"
description: "Choose an Adwaita navigator and connect its pages, headers, and native back controls."
---

# Navigation

`@gtkx/navigation` renders [React Navigation](https://reactnavigation.org) with Adwaita widgets. Install it with React Navigation's core package:

```bash
npm install @gtkx/navigation @react-navigation/core@^7
```

## Choosing a navigator

Choose a navigator for the layout:

| Navigator                                 | Use it for                                     | Native widgets                           |
| ----------------------------------------- | ---------------------------------------------- | ---------------------------------------- |
| [Stack](#stack-navigator)                 | Moving through a sequence of pages             | `AdwNavigationView`                      |
| [Tabs](#tab-navigator)                    | Switching between a few peer sections          | `AdwViewStack` and a view switcher       |
| [Drawer](#drawer-navigator)               | Choosing an application section from a sidebar | `AdwOverlaySplitView`                    |
| [Split view](/guide/split-view-navigator) | Keeping a selection beside its detail pages    | `AdwNavigationSplitView`                 |
| [Tab view](/guide/tab-view-navigator)     | Opening any number of documents as tabs        | `AdwTabView` with a tab bar and overview |

<span id="split-view-navigator"></span><span id="tab-view-navigator"></span><span id="tab-context-menu"></span><span id="windows-and-transfers"></span>The package re-exports React Navigation's core hooks, actions and types. Use its [navigation documentation](https://reactnavigation.org/docs/navigation-object/) for those shared concepts and the [GTKX reference](/reference/@gtkx/navigation/) for navigator options.

## NavigationContainer

`NavigationContainer` hosts the navigation tree. Render it once, inside the window, around the root navigator:

```tsx
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { NavigationContainer } from "@gtkx/navigation";
import { quit } from "@gtkx/react";

export const App = () => (
    <AdwApplication>
        <AdwApplicationWindow
            title="Notes"
            defaultWidth={800}
            defaultHeight={600}
            onCloseRequest={quit}
        >
            <NavigationContainer>
                <Notes />
            </NavigationContainer>
        </AdwApplicationWindow>
    </AdwApplication>
);
```

Code outside the tree navigates through React Navigation's [container ref](https://reactnavigation.org/docs/navigation-container/). <span id="restoring-state"></span><span id="opening-links"></span>With the same ref, an app can [reopen on its last page](/guide/navigation-state#restoring-state) and [open a page from a URI](/guide/navigation-state#opening-links).

## Stack navigator

`createStackNavigator` renders an `AdwNavigationView`. Define the route parameters to typecheck screens, `navigate` calls, and `route.params`:

<<< @/figures/guide/navigation-stack.tsx [src/notes.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-stack-light.png" width="360" height="260" loading="lazy" alt="A window whose header bar shows the title Notes above a centered Open note 42 button." />
    <img class="result-dark" src="/figures/guide-navigation-stack-dark.png" width="360" height="260" loading="lazy" alt="A window whose header bar shows the title Notes above a centered Open note 42 button." />
    <figcaption>Captured from the sample above. The navigator draws the header bar and its title from the screen options.</figcaption>
</figure>

Each screen should render one root widget; wrap several widgets in a container such as `GtkBox`.

<span id="transition-events"></span>Pushes and pops use Adwaita transitions, which screens report through the `transitionStart` and `transitionEnd` [events](/reference/@gtkx/navigation/type-aliases/StackNavigationEventMap).

### Headers

Each page gets an `AdwHeaderBar` with a title and native back button.

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-stack-note-light.png" width="360" height="260" loading="lazy" alt="A window whose header bar shows a back button and the title Note 42, above the text Showing note 42 and a Done button." />
    <img class="result-dark" src="/figures/guide-navigation-stack-note-dark.png" width="360" height="260" loading="lazy" alt="A window whose header bar shows a back button and the title Note 42, above the text Showing note 42 and a Done button." />
    <figcaption>Captured from <a href="#stack-navigator">the stack sample</a> after clicking <strong>Open note 42</strong>. The pushed page gets the back button and the title from its options.</figcaption>
</figure>

Add header actions through screen options:

```tsx
import { GtkButton } from "@gtkx/jsx/gtk";

<Stack.Screen
    name="Note"
    component={Note}
    options={({ route }) => ({
        title: `Note ${route.params.id}`,
        headerEnd: <GtkButton iconName="document-edit-symbolic" />,
    })}
/>;
```

Set shared defaults through the navigator's `screenOptions`; a screen's `options` take precedence. See the [header options reference](/reference/@gtkx/navigation/type-aliases/HeaderOptions).

### Modal screens

A screen with `presentation: "modal"` opens in an `AdwDialog` over the page beneath it, which stays in view. It is a route like any other, so any screen can open it with `navigate`, and the close button, Escape, a swipe and `goBack()` all pop it:

<<< @/figures/guide/navigation-modal.tsx [src/board.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-modal-light.png" width="360" height="260" loading="lazy" alt="A window titled Board, dimmed behind a dialog titled Card with a close button, the text Editing card 7 and a Done button." />
    <img class="result-dark" src="/figures/guide-navigation-modal-dark.png" width="360" height="260" loading="lazy" alt="A window titled Board, dimmed behind a dialog titled Card with a close button, the text Editing card 7 and a Done button." />
    <figcaption>Captured from the sample above after clicking <strong>Open card 7</strong>. The dialog's header bar comes from the screen options, as on a page.</figcaption>
</figure>

To present a screen over a drawer, tabs or a split view, put that navigator in the first screen of a stack and the modal screens beside it. See the [`presentation` reference](/reference/@gtkx/navigation/type-aliases/StackNavigationOptions#presentation) for its limits.

### Native back controls

The back button, Escape, Alt+Left, the mouse back button and swipes pop the page. Guard unsaved edits with `usePreventRemove`: the page stays, and the callback receives the attempted action:

```tsx
import type { NavigationAction } from "@gtkx/navigation";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkBox, GtkEntry } from "@gtkx/jsx/gtk";
import { useNavigation, usePreventRemove } from "@gtkx/navigation";
import { useState } from "react";

const Compose = () => {
    const navigation = useNavigation();
    const [text, setText] = useState("");
    const [pending, setPending] = useState<NavigationAction | null>(null);

    usePreventRemove(text !== "", ({ data }) => {
        setPending(data.action);
    });

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkEntry
                placeholderText="Write something"
                onChanged={(entry) => setText(entry.text)}
            />
            {pending && (
                <AdwAlertDialog
                    heading="Discard draft?"
                    body="The text you wrote will be lost."
                    defaultResponse="keep"
                    closeResponse="keep"
                    responses={[
                        { id: "keep", label: "Keep Editing" },
                        {
                            id: "discard",
                            label: "Discard",
                            appearance: Adw.ResponseAppearance.DESTRUCTIVE,
                        },
                    ]}
                    onResponse={(id) => {
                        if (id === "discard") {
                            navigation.dispatch(pending);
                        }

                        setPending(null);
                    }}
                />
            )}
        </GtkBox>
    );
};
```

React Navigation documents the rest of the [removal guard lifecycle](https://reactnavigation.org/docs/preventing-going-back/). If a guard blocks a leave it should allow, see [Troubleshooting](/guide/troubleshooting#a-navigation-guard-blocks-leaving-a-screen).

## Tab navigator

`createTabNavigator` renders an `AdwViewStack`. The switcher occupies the header title by default; `tabBarPosition="bottom"` puts an `AdwViewSwitcherBar` below the content:

<<< @/figures/guide/navigation-tabs.tsx [src/mail.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-tabs-light.png" width="360" height="440" loading="lazy" alt="A window titled Inbox showing an Inbox status page, with a switcher bar at the bottom holding an Inbox button with a badge of 3 and an Archived button." />
    <img class="result-dark" src="/figures/guide-navigation-tabs-dark.png" width="360" height="440" loading="lazy" alt="A window titled Inbox showing an Inbox status page, with a switcher bar at the bottom holding an Inbox button with a badge of 3 and an Archived button." />
    <figcaption>Captured from the sample above with <code>unread={3}</code>. The bottom switcher shows each screen's icon, label and badge.</figcaption>
</figure>

To draw the tabs yourself, for example when the user can rename them, pass a [`tabBar`](/reference/@gtkx/navigation/type-aliases/TabNavigationConfig#tabbar). The [tab options reference](/reference/@gtkx/navigation/type-aliases/TabNavigationOptions) covers the settings of each screen.

## Drawer navigator

`createDrawerNavigator` uses an `AdwOverlaySplitView`. Its sidebar lists the screens and marks the focused one; a button in the content header toggles the sidebar:

<<< @/figures/guide/navigation-drawer.tsx [src/app.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-drawer-light.png" width="640" height="400" loading="lazy" alt="A window with a sidebar titled Mail listing Inbox, selected, and Preferences with their icons, beside a content pane whose header has a sidebar toggle and the title Inbox above a No New Mail status page." />
    <img class="result-dark" src="/figures/guide-navigation-drawer-dark.png" width="640" height="400" loading="lazy" alt="A window with a sidebar titled Mail listing Inbox, selected, and Preferences with their icons, beside a content pane whose header has a sidebar toggle and the title Inbox above a No New Mail status page." />
    <figcaption>Captured from the sample above with <code>isNarrow={false}</code>. The sidebar stays beside the content and marks the focused screen.</figcaption>
</figure>

Keep `isNarrow` in state that a [window breakpoint](/guide/adaptive-layouts#window-breakpoints) sets. See the [drawer configuration reference](/reference/@gtkx/navigation/type-aliases/DrawerNavigationConfig) for sizing and placement.

To add your own content to the sidebar, such as a menu button in its header, pass a [`drawerContent`](/reference/@gtkx/navigation/type-aliases/DrawerNavigationConfig#drawercontent) that renders the default `DrawerItemList` among your widgets.

## Nesting navigators

Use a navigator as a screen to nest it, for example a stack inside each drawer section. Set `headerShown: false` on the containing screen so only the inner navigator draws a header:

```tsx
import type { NavigatorScreenParams } from "@gtkx/navigation";
import { createDrawerNavigator, createStackNavigator } from "@gtkx/navigation";

type NotesParams = { List: undefined; Note: { id: string } };
type AppParams = {
    Notes: NavigatorScreenParams<NotesParams>;
    Settings: undefined;
};

const Drawer = createDrawerNavigator<AppParams>();
const Stack = createStackNavigator<NotesParams>();

const NotesStack = () => (
    <Stack.Navigator>
        <Stack.Screen
            name="List"
            component={List}
            options={{ title: "Notes" }}
        />
        <Stack.Screen name="Note" component={Note} />
    </Stack.Navigator>
);

export const App = () => (
    <Drawer.Navigator>
        <Drawer.Screen
            name="Notes"
            component={NotesStack}
            options={{ headerShown: false }}
        />
        <Drawer.Screen name="Settings" component={Settings} />
    </Drawer.Navigator>
);
```

Hiding the drawer header also hides its toggle. Add a button to the inner stack's `headerStart` that dispatches `DrawerActions.toggleDrawer()`, and keep it pressed while the sidebar shows with `useDrawerStatus`:

```tsx
import { GtkToggleButton } from "@gtkx/jsx/gtk";
import {
    DrawerActions,
    useDrawerStatus,
    useNavigation,
} from "@gtkx/navigation";

const SidebarToggle = () => {
    const navigation = useNavigation();
    const isOpen = useDrawerStatus() === "open";

    return (
        <GtkToggleButton
            iconName="sidebar-show-symbolic"
            active={isOpen}
            onToggled={(button) => {
                if (button.getActive() !== isOpen) {
                    navigation.dispatch(DrawerActions.toggleDrawer());
                }
            }}
        />
    );
};

<Stack.Navigator screenOptions={{ headerStart: <SidebarToggle /> }}>
    <Stack.Screen name="List" component={List} />
    <Stack.Screen name="Note" component={Note} />
</Stack.Navigator>;
```

Route parameters and actions follow React Navigation's [nesting rules](https://reactnavigation.org/docs/nesting-navigators/).

## Hooks

Import React Navigation's hooks, such as [`useFocusEffect`](https://reactnavigation.org/docs/use-focus-effect/) and [`useNavigation`](https://reactnavigation.org/docs/use-navigation/), from `@gtkx/navigation`.

Outside the navigators, read the state with [`useRootNavigationState`](/reference/@gtkx/navigation/functions/useRootNavigationState), and the focused screen's options, such as a window title, with [`useRootNavigationOptions`](/reference/@gtkx/navigation/functions/useRootNavigationOptions). [Reading state outside the navigators](/guide/navigation-state#reading-state-outside-the-navigators) shows both.

## Static configuration

The navigators also accept React Navigation's [static configuration](https://reactnavigation.org/docs/static-configuration/). Import `createStaticNavigation` from `@gtkx/navigation`; the resulting component includes GTKX's `NavigationContainer`.

## Typing the root param list

Declare the root navigator once to type `useNavigation()` and navigation refs throughout the application:

```ts
import { createStackNavigator } from "@gtkx/navigation";

type RootParams = { List: undefined; Note: { id: string } };

const RootStack = createStackNavigator<RootParams>();

type RootStackType = typeof RootStack;

declare module "@react-navigation/core" {
    interface RootNavigator extends RootStackType {}
}
```

GTKX uses the interface declared by `@react-navigation/core`, so augment that module. Without the augmentation, `navigate` from `useNavigation()` rejects every route, typed as `never`. See React Navigation's [TypeScript guide](https://reactnavigation.org/docs/typescript/) for nested screens and inferred route parameters.

## Testing

Tests drive a navigator through its widgets, as [Testing](/guide/testing) shows for any component. Find a tab of the view switcher by the role `Gtk.AccessibleRole.TAB` and its label, and go back by clicking **Back** or with `userEvent.keyboard(widget, "{Escape}")`.
