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

<span id="split-view-navigator"></span><span id="tab-view-navigator"></span><span id="tab-context-menu"></span><span id="windows-and-transfers"></span>The split view and tab view navigators have their own pages, [Split View Navigator](/guide/split-view-navigator) and [Tab View Navigator](/guide/tab-view-navigator).

The package re-exports React Navigation's core hooks, actions and types. Use its [navigation documentation](https://reactnavigation.org/docs/navigation-object/) for those shared concepts and the [GTKX reference](/reference/@gtkx/navigation/) for navigator options.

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

Navigation outside the tree uses React Navigation's [container API](https://reactnavigation.org/docs/navigation-container/).

### Restoring state

Pass a saved state to `initialState` and save the container's `getState()` whenever `onStateChange` runs. Do not save the state that `onStateChange` receives: it leaves out the pages inside every tab or drawer screen that has not been opened since the launch.

The sample saves with [write-file-atomic](https://github.com/npm/write-file-atomic#readme), which writes the states in order, so the newest one is on disk last:

```bash
npm install write-file-atomic
npm install --save-dev @types/write-file-atomic
```

React Navigation's [state persistence](https://reactnavigation.org/docs/state-persistence/) example renders `null` until the saved state loads, but a GTKX application ends when its first render shows no window. Keep the window rendered and load the state inside it:

```tsx
import * as GLib from "@gtkx/gi/glib";
import {
    AdwApplication,
    AdwApplicationWindow,
    AdwSpinner,
} from "@gtkx/jsx/adw";
import {
    createNavigationContainerRef,
    type InitialState,
    NavigationContainer,
} from "@gtkx/navigation";
import { quit } from "@gtkx/react";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { useEffect, useState } from "react";
import writeFileAtomic from "write-file-atomic";

const navigationRef = createNavigationContainerRef();
const dataDir = join(GLib.getUserDataDir(), "notes");
const stateFile = join(dataDir, "navigation.json");

const loadState = async (): Promise<InitialState | undefined> => {
    try {
        await mkdir(dataDir, { recursive: true });
        return JSON.parse(await readFile(stateFile, "utf8"));
    } catch {
        return undefined;
    }
};

const saveState = () => {
    writeFileAtomic(
        stateFile,
        JSON.stringify(navigationRef.getState()),
    ).catch((error: unknown) => {
        console.error(error);
    });
};

export const App = () => {
    const [restored, setRestored] = useState<{
        state: InitialState | undefined;
    }>();

    useEffect(() => {
        void loadState().then((state) => setRestored({ state }));
    }, []);

    return (
        <AdwApplication>
            <AdwApplicationWindow
                title="Notes"
                defaultWidth={800}
                defaultHeight={600}
                onCloseRequest={quit}
            >
                {restored ? (
                    <NavigationContainer
                        ref={navigationRef}
                        initialState={restored.state}
                        onStateChange={saveState}
                    >
                        <Notes />
                    </NavigationContainer>
                ) : (
                    <AdwSpinner />
                )}
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
```

### Opening links

`NavigationContainer` has no `linking` prop: React Navigation's linking reads URLs through React Native, while a desktop application receives them from `GApplication`. Register the scheme with `deploy.protocols` in `gtkx.config.ts`, set `Gio.ApplicationFlags.HANDLES_OPEN`, and turn each URI into a navigation state with `getStateFromPath`.

A launch with a URI emits `open` before the window renders, so pass that state to `initialState`. A URI forwarded from a second launch reaches the running container, which `resetRoot` updates:

```tsx
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import {
    createNavigationContainerRef,
    getStateFromPath,
    type InitialState,
    NavigationContainer,
} from "@gtkx/navigation";
import { quit } from "@gtkx/react";
import { useState } from "react";

type NotesParams = { List: undefined; Note: { id: string } };

const navigationRef = createNavigationContainerRef<NotesParams>();

const linking = {
    initialRouteName: "List",
    screens: { List: "", Note: "note/:id" },
} as const;

const stateFromUri = (uri: string) =>
    getStateFromPath<NotesParams>(uri.replace(/^notes:\/\//, ""), linking);

export const App = () => {
    const [initialState, setInitialState] = useState<InitialState>();

    const open = (files: Gio.File[]) => {
        const uri = files.at(-1)?.getUri();
        const state = uri === undefined ? undefined : stateFromUri(uri);
        if (state === undefined) return;
        if (navigationRef.isReady()) navigationRef.resetRoot(state);
        else setInitialState(state);
    };

    return (
        <AdwApplication flags={Gio.ApplicationFlags.HANDLES_OPEN} onOpen={open}>
            <AdwApplicationWindow
                title="Notes"
                defaultWidth={800}
                defaultHeight={600}
                onCloseRequest={quit}
            >
                <NavigationContainer
                    ref={navigationRef}
                    initialState={initialState}
                >
                    <Notes />
                </NavigationContainer>
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
```

`initialRouteName` keeps the list beneath a linked note, so Back returns to it. During development, pass a URI after `--`, as in `pnpm dev -- notes://note/42`; see [command-line apps](/guide/application-lifecycle#command-line-apps).

## Stack navigator

`createStackNavigator` renders an `AdwNavigationView`. Define the route parameters to typecheck screens, `navigate` calls, and `route.params`:

<<< @/figures/guide/navigation-stack.tsx [src/notes.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-stack-light.png" width="360" height="260" loading="lazy" alt="A window whose header bar shows the title Notes above a centered Open note 42 button." />
    <img class="result-dark" src="/figures/guide-navigation-stack-dark.png" width="360" height="260" loading="lazy" alt="A window whose header bar shows the title Notes above a centered Open note 42 button." />
    <figcaption>Captured from the sample above. The navigator draws the header bar and its title from the screen options.</figcaption>
</figure>

Each screen should render one root widget; wrap several widgets in a container such as `GtkBox`.

The stack uses React Navigation's routing behavior. See the [navigation API](https://reactnavigation.org/docs/navigation-object/) for route identity and action behavior.

<span id="transition-events"></span>Pushes and pops use Adwaita transitions, which screens report through the `transitionStart` and `transitionEnd` [events](/reference/@gtkx/navigation/type-aliases/StackNavigationEventMap). Replacing or resetting the stack switches pages without a transition.

To run cleanup when a page closes, add the listener inside the screen with `navigation.addListener`. A screen's `listeners` prop misses the closing events of a page that code pops, for example with `goBack()`, and of every [modal screen](#modal-screens), because the route has already left the state.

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

Header content renders in its screen's navigation and route context, as in React Navigation, so a header button can call `useNavigation` and `useRoute` instead of taking them as props.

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

The header back button, Escape, Alt+Left, mouse back button and swipe gestures use the native Adwaita behavior.

Native back controls dispatch `StackActions.pop()`. Use `usePreventRemove` to guard against losing edits; if it prevents removal, the page returns to its position and the callback receives the attempted action:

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

`tabBar` draws the tabs in place of the switcher, for example for views that the user can rename or reorder. It receives every route with its screen's options. Emit `tabPress` for a pressed tab, so that the screen's listener runs and can keep the current tab:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
import type { TabBarProps } from "@gtkx/navigation";

const ViewTabs = ({ state, descriptors, navigation }: TabBarProps) => (
    <GtkBox spacing={6} accessibleRole={Gtk.AccessibleRole.TAB_LIST}>
        {state.routes.map(({ key, name, params }, index) => (
            <GtkButton
                key={key}
                label={descriptors[key]?.options.tabBarLabel ?? name}
                cssClasses={[index === state.index ? "raised" : "flat"]}
                accessibleRole={Gtk.AccessibleRole.TAB}
                accessibleSelected={index === state.index}
                onClicked={() => {
                    const event = navigation.emit({
                        type: "tabPress",
                        target: key,
                        canPreventDefault: true,
                    });

                    if (!event.defaultPrevented) {
                        navigation.navigate(name, params);
                    }
                }}
            />
        ))}
    </GtkBox>
);

<Tabs.Navigator tabBar={(props) => <ViewTabs {...props} />}>
    <Tabs.Screen name="Inbox" component={Inbox} />
    <Tabs.Screen
        name="Archive"
        component={Archive}
        options={{ tabBarLabel: "Archived" }}
    />
</Tabs.Navigator>;
```

Programmatic selection uses React Navigation's tab actions. The [tab options reference](/reference/@gtkx/navigation/type-aliases/TabNavigationOptions) covers the remaining settings.

## Drawer navigator

`createDrawerNavigator` uses an `AdwOverlaySplitView`. Its sidebar lists the screens and marks the focused one; a button in the content header toggles the sidebar:

<<< @/figures/guide/navigation-drawer.tsx [src/app.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-navigation-drawer-light.png" width="640" height="400" loading="lazy" alt="A window with a sidebar titled Mail listing Inbox, selected, and Preferences with their icons, beside a content pane whose header has a sidebar toggle and the title Inbox above a No New Mail status page." />
    <img class="result-dark" src="/figures/guide-navigation-drawer-dark.png" width="640" height="400" loading="lazy" alt="A window with a sidebar titled Mail listing Inbox, selected, and Preferences with their icons, beside a content pane whose header has a sidebar toggle and the title Inbox above a No New Mail status page." />
    <figcaption>Captured from the sample above with <code>isNarrow={false}</code>. The sidebar stays beside the content and marks the focused screen.</figcaption>
</figure>

Keep `isNarrow` in state that a [window breakpoint](/guide/native-state#window-breakpoints) sets. See the [drawer configuration reference](/reference/@gtkx/navigation/type-aliases/DrawerNavigationConfig) for sizing and placement.

`drawerContent` can wrap the default `DrawerItemList` with application-specific content:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar, AdwToolbarView, AdwWindowTitle } from "@gtkx/jsx/adw";
import { GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { type DrawerContentProps, DrawerItemList } from "@gtkx/navigation";

const Sidebar = (props: DrawerContentProps) => (
    <AdwToolbarView
        top={<AdwHeaderBar titleWidget={<AdwWindowTitle title="Mail" />} />}
    >
        <GtkScrolledWindow hscrollbarPolicy={Gtk.PolicyType.NEVER}>
            <DrawerItemList {...props} />
        </GtkScrolledWindow>
    </AdwToolbarView>
);

<Drawer.Navigator drawerContent={(props) => <Sidebar {...props} />}>
    <Drawer.Screen name="Inbox" component={Inbox} />
    <Drawer.Screen name="Settings" component={Settings} />
</Drawer.Navigator>;
```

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

`useNavigationState` works only inside a navigator. In a component outside the navigators, such as one that renders window actions, read the state with `useRootNavigationState`:

```tsx
import { createNavigationContainerRef, useRootNavigationState } from "@gtkx/navigation";

const navigationRef = createNavigationContainerRef<NotesParams>();

const useOpenNoteId = () =>
    useRootNavigationState(navigationRef, (state) => {
        const route = state.routes[state.index];
        return route?.name === "Note" ? route.params?.id : undefined;
    });
```

Pass the same `navigationRef` to `NavigationContainer`.

`useRootNavigationOptions` selects from the options of the focused screen in the same way. Use it to title a window after the screen it shows, including a title the screen changes with `setOptions`:

```tsx
import { AdwWindow } from "@gtkx/jsx/adw";
import {
    NavigationContainer,
    useNavigationContainerRef,
    useRootNavigationOptions,
} from "@gtkx/navigation";

const NotesWindow = () => {
    const navigation = useNavigationContainerRef<NotesParams>();
    const title = useRootNavigationOptions(
        navigation,
        (options) => options.title,
    );

    return (
        <AdwWindow title={title ?? "Notes"}>
            <NavigationContainer ref={navigation}>
                <Notes />
            </NavigationContainer>
        </AdwWindow>
    );
};
```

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

GTKX uses the interface declared by `@react-navigation/core`, so augment that module. Without the augmentation, `navigate` from `useNavigation()` rejects every route, typed as `never`. The same pattern works with a static navigator. See React Navigation's [TypeScript guide](https://reactnavigation.org/docs/typescript/) for nested screens and inferred route parameters.

## Testing

Drive the rendered widgets with `@gtkx/testing`. Animations are disabled by default, and queries find the visible page:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { render, screen, userEvent } from "@gtkx/testing";
import { expect, it } from "vitest";

it("opens a note and comes back", async () => {
    await render(
        <NavigationContainer>
            <Notes />
        </NavigationContainer>,
    );

    await userEvent.click(
        await screen.findByRole(Gtk.AccessibleRole.BUTTON, {
            name: "Open note 42",
        }),
    );
    await screen.findByText("Showing note 42");

    await userEvent.click(
        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" }),
    );
    expect(screen.queryByText("Showing note 42")).toBeNull();
});
```

For tab navigation, query the view switcher's `Gtk.AccessibleRole.TAB` and its label. `userEvent.keyboard(widget, "{Escape}")` exercises native back navigation. See [Testing](/guide/testing) for setup and query behavior.
