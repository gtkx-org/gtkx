---
title: "Navigation State and Links"
description: "Save and restore the navigation state, open links, and read the state outside the navigators."
---

# Navigation State and Links

An app can save its place between runs, open a page from a URI, and use the current page in its window's title and actions. All three work from outside the navigators, through the ref of the [`NavigationContainer`](/guide/navigation#navigationcontainer). `Notes` in the samples is the navigator of the [stack sample](/guide/navigation#stack-navigator).

## Restoring state

Pass the saved state to `initialState`, and save the ref's `getState()` whenever `onStateChange` runs. Do not save the state that `onStateChange` receives: it leaves out the pages inside tabs and drawer screens that the user has not opened yet.

A GTKX app ends when its [first render shows no window](/guide/application-lifecycle#when-the-app-ends), so render the window at once and load the state inside it. The sample saves with [write-file-atomic](https://github.com/npm/write-file-atomic#readme), which writes the states in order, so the newest one is on disk last:

```bash
npm install write-file-atomic
npm install --save-dev @types/write-file-atomic
```

```tsx [src/app.tsx]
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
import { Notes } from "./notes.js";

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

## Opening links

`NavigationContainer` has no `linking` prop, because a desktop app receives its URIs from `GApplication`. Register the scheme with [`deploy.protocols`](/reference/@gtkx/config/index/type-aliases/DeployOptions#protocols) in `gtkx.config.ts`, set `Gio.ApplicationFlags.HANDLES_OPEN` on the application, and turn each URI into a navigation state with `getStateFromPath`.

A launch with a URI calls `onOpen` before the window renders, so pass that state to `initialState`. A second launch hands its URI to the running app. Update the container with `resetRoot` then, and present the window, which otherwise stays behind the browser:

```tsx [src/app.tsx]
import type * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import {
    createNavigationContainerRef,
    getStateFromPath,
    type InitialState,
    NavigationContainer,
} from "@gtkx/navigation";
import { quit } from "@gtkx/react";
import { useRef, useState } from "react";
import { Notes } from "./notes.js";

type NotesParams = { List: undefined; Note: { id: string } };

const navigationRef = createNavigationContainerRef<NotesParams>();

const linking = {
    initialRouteName: "List",
    screens: { List: "", Note: "note/:id" },
} as const;

const stateFromUri = (uri: string) =>
    getStateFromPath<NotesParams>(uri.replace(/^notes:\/\//, ""), linking);

export const App = () => {
    const windowRef = useRef<Adw.ApplicationWindow>(null);
    const [initialState, setInitialState] = useState<InitialState>();

    const open = (files: Gio.File[]) => {
        windowRef.current?.present();
        const uri = files.at(-1)?.getUri();
        const state = uri === undefined ? undefined : stateFromUri(uri);
        if (state === undefined) return;
        if (navigationRef.isReady()) navigationRef.resetRoot(state);
        else setInitialState(state);
    };

    return (
        <AdwApplication flags={Gio.ApplicationFlags.HANDLES_OPEN} onOpen={open}>
            <AdwApplicationWindow
                ref={windowRef}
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

`initialRouteName` keeps the list beneath a linked note, so Back returns to it. To try a link during development, pass the URI as an [application argument](/guide/cli#application-arguments).

## Reading state outside the navigators

React Navigation's `useNavigationState` works only inside a navigator. In the window around the container, select from the state with [`useRootNavigationState`](/reference/@gtkx/navigation/functions/useRootNavigationState), and from the focused screen's options with [`useRootNavigationOptions`](/reference/@gtkx/navigation/functions/useRootNavigationOptions). Pass both the ref that the container receives. This window takes its title from the screen it shows, and enables an action while a note is open:

```tsx [src/notes-window.tsx]
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import {
    NavigationContainer,
    useNavigationContainerRef,
    useRootNavigationOptions,
    useRootNavigationState,
} from "@gtkx/navigation";
import { Notes } from "./notes.js";

type NotesParams = { List: undefined; Note: { id: string } };
type NotesWindowProps = { onDelete: (id: string) => void };

export const NotesWindow = ({ onDelete }: NotesWindowProps) => {
    const navigation = useNavigationContainerRef<NotesParams>();
    const title = useRootNavigationOptions(
        navigation,
        (options) => options.title,
    );
    const noteId = useRootNavigationState(navigation, (state) => {
        const route = state.routes[state.index];
        return route?.name === "Note" ? route.params?.id : undefined;
    });

    return (
        <AdwApplicationWindow
            title={title ?? "Notes"}
            actions={
                <GSimpleAction
                    name="delete-note"
                    enabled={noteId !== undefined}
                    onActivate={() => {
                        if (noteId !== undefined) onDelete(noteId);
                    }}
                />
            }
        >
            <NavigationContainer ref={navigation}>
                <Notes />
            </NavigationContainer>
        </AdwApplicationWindow>
    );
};
```
