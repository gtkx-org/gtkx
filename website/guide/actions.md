---
title: "Actions and Shortcuts"
description: "Declare application and window actions, and reach them from menus, buttons, keyboard accelerators and the shortcuts dialog."
---

# Actions and Shortcuts

A command that a menu item, a button and a keyboard shortcut all run is a GTK [action](https://docs.gtk.org/gtk4/actions.html): a named `Gio.Action` that each of them activates by its prefixed name, such as `win.new`.

## Declaring actions

Pass `GSimpleAction` elements to the `actions` prop of the application element or a window. Actions on the application are named `app.<name>`, and those on an `AdwApplicationWindow` or `GtkApplicationWindow` are named `win.<name>`:

```tsx [src/components/window.tsx]
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { quit } from "@gtkx/react";
import { useState } from "react";

export const Window = () => {
    const [count, setCount] = useState(0);

    return (
        <AdwApplicationWindow
            title="Notes"
            onCloseRequest={quit}
            actions={
                <>
                    <GSimpleAction
                        name="new"
                        onActivate={() => setCount(count + 1)}
                    />
                    <GSimpleAction
                        name="clear"
                        enabled={count > 0}
                        onActivate={() => setCount(0)}
                    />
                </>
            }
        >
            <GtkLabel label={`${count} notes`} />
        </AdwApplicationWindow>
    );
};
```

`enabled={false}` grays out every menu item and button that runs the action and stops its accelerators.

### Parameters and state

An action can take a parameter, which menu items and buttons pass as their target. Declare it with [`ParameterAction`](/reference/@gtkx/components/functions/ParameterAction) from [`@gtkx/components`](/guide/components). Its `parameterType` is a [GVariant type string](https://docs.gtk.org/glib/struct.VariantType.html), and `onActivate` receives the parameter as a plain value:

```tsx
import { ParameterAction } from "@gtkx/components";

export const OpenAction = ({ onOpen }: { onOpen: (name: string) => void }) => (
    <ParameterAction name="open" parameterType="s" onActivate={onOpen} />
);
```

An action with a state is a toggle or a choice. [`StatefulAction`](/reference/@gtkx/components/variables/StatefulAction) takes the state as a plain value. Render it from React and update it in `onStateChange`, which receives the requested value. A menu item shows a boolean state as a check box:

```tsx
import { StatefulAction } from "@gtkx/components";

export const PreviewAction = ({
    preview,
    onPreviewChange,
}: {
    preview: boolean;
    onPreviewChange: (preview: boolean) => void;
}) => (
    <StatefulAction
        name="preview"
        state={preview}
        onStateChange={onPreviewChange}
    />
);
```

A string state makes a choice: each menu item or button passes its value as the target, and `onStateChange` receives the one the user picked.

### Actions for one widget

Actions that belong to part of the window, such as a pane with its own context menu, go in a `GSimpleActionGroup` in that widget's `actionGroups` prop. Bind their keys with a `GtkShortcutController` on the same widget:

```tsx
import { GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkNamedAction,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";
import type { ReactNode } from "react";

export const NotePane = ({
    onPin,
    onClose,
    children,
}: {
    onPin: () => void;
    onClose: () => void;
    children: ReactNode;
}) => (
    <GtkBox
        actionGroups={
            <GSimpleActionGroup
                prefix="note"
                actions={
                    <>
                        <GSimpleAction name="pin" onActivate={onPin} />
                        <GSimpleAction name="close" onActivate={onClose} />
                    </>
                }
            />
        }
        controllers={
            <GtkShortcutController
                shortcuts={
                    <GtkShortcut
                        trigger={
                            <GtkShortcutTrigger accelerator="<Control>w" />
                        }
                        action={<GtkNamedAction actionName="note.close" />}
                    />
                }
            />
        }
    >
        {children}
    </GtkBox>
);
```

<span id="actions-of-the-open-document"></span>A menu outside the widget, such as one in the header bar, does not reach these actions. [Advanced Elements](/guide/advanced-elements#a-component-that-renders-in-two-places) shows how the open document can declare actions for the whole window.

## Menus

`GMenu` describes a menu as data. Pass it as the `menuModel` of a `GtkMenuButton`, or of a `GtkPopoverMenu` for a [context menu](#context-menus), and point each item at an action:

<<< @/figures/guide/actions-main-menu.tsx [src/components/main-menu.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-actions-main-menu-light.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open below the menu button in the sidebar's header bar: New Note with Ctrl+N, a checked Show Preview, a separator, Keyboard Shortcuts with Ctrl+?, and About Notes." />
    <img class="result-dark" src="/figures/guide-actions-main-menu-dark.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open below the menu button in the sidebar's header bar: New Note with Ctrl+N, a checked Show Preview, a separator, Keyboard Shortcuts with Ctrl+?, and About Notes." />
    <figcaption>Captured from the sample above, in a window that declares its actions and their accelerators. The check mark is the state of <code>win.preview</code>.</figcaption>
</figure>

An item passes its action a parameter as `target`, a `GLib.Variant` of the action's parameter type:

```tsx
import * as GLib from "@gtkx/gi/glib";
import { GMenu } from "@gtkx/jsx/gio";

export const RecentMenu = ({ names }: { names: string[] }) => (
    <GMenu
        items={names.map((name) => ({
            label: name.replaceAll("_", "__"),
            action: "win.open",
            target: GLib.Variant.newString(name),
        }))}
    />
);
```

An underscore in a label marks a mnemonic, so the sample doubles those of a file name.

If an item stays grayed out while its action is enabled, see [Troubleshooting](/guide/troubleshooting#a-menu-item-or-button-stays-grayed-out).

<span id="widgets-in-menus"></span>A popover menu can also [show a widget](/guide/advanced-elements#widgets-in-menus) in place of an item.

### Context menus

A context menu opens at the pointer on a right-click, and at the widget on the Menu key or Shift+F10. Render a `GtkPopoverMenu` as a child of the widget, and open it from the widget's `controllers`:

<<< @/figures/guide/actions-context-menu.tsx [src/components/note-button.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-actions-context-menu-light.png" width="360" height="260" loading="lazy" alt="A window titled Notes with a Shopping button and a context menu open over it, listing Rename and Delete." />
    <img class="result-dark" src="/figures/guide-actions-context-menu-dark.png" width="360" height="260" loading="lazy" alt="A window titled Notes with a Shopping button and a context menu open over it, listing Rename and Delete." />
    <figcaption>Captured from the sample above after a right-click on the button, in a window that declares <code>win.rename</code> and <code>win.delete</code>.</figcaption>
</figure>

The keys work while the widget has the focus. For the rows of a list, pass a [`rowMenu`](/guide/components#row-menus) to the list component instead.

## Buttons

Any widget that implements `Gtk.Actionable`, such as `GtkButton`, `GtkToggleButton` or `GtkCheckButton`, runs an action through its `actionName`, and passes `actionTarget` as the parameter:

<<< @/figures/guide/actions-toolbar.tsx [src/components/toolbar.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-actions-toolbar-light.png" width="440" height="200" loading="lazy" alt="A window titled Notes whose header bar starts with a plus icon button and an Open To-do button." />
    <img class="result-dark" src="/figures/guide-actions-toolbar-dark.png" width="440" height="200" loading="lazy" alt="A window titled Notes whose header bar starts with a plus icon button and an Open To-do button." />
    <figcaption>Captured from the sample above at the start of a header bar, in a window that declares <code>win.new</code> and <code>win.open</code>.</figcaption>
</figure>

A toggle button for a stateful action shows the action's state.

## Running an action from code

Call `activateAction` with the action's prefixed name and its parameter or `null`, on a widget inside the window. Under [`future.v3InterfaceMethodPrecedence`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3interfacemethodprecedence), the window itself has another method of that name. In this command palette, Enter runs the first match:

<<< @/figures/guide/actions-command-palette.tsx [src/components/command-palette.tsx]

## Keyboard accelerators

Bind keys to actions with the application element's `actionAccels` prop. Each entry takes the detailed action name and one or more accelerators in GTK's [accelerator syntax](https://docs.gtk.org/gtk4/func.accelerator_parse.html):

```tsx [src/app.tsx]
import { AdwApplication } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { quit } from "@gtkx/react";
import { Window } from "./components/window.js";

export const App = () => (
    <AdwApplication
        actionAccels={[
            { detailedActionName: "win.new", accels: ["<Control>n"] },
            {
                detailedActionName: "win.shortcuts",
                accels: ["<Control>question"],
            },
            { detailedActionName: "app.quit", accels: ["<Control>q"] },
        ]}
        actions={<GSimpleAction name="quit" onActivate={quit} />}
    >
        <Window />
    </AdwApplication>
);
```

The keys work in every window that has the action, and menus show them beside the item. While a [dialog](/guide/modals-and-portals#dialogs) or a popover is open over the window, they do not run, but an open menu still runs the keys it shows. [Keyboard](https://developer.gnome.org/hig/guidelines/keyboard.html) in the GNOME HIG lists the standard keys.

### Shortcuts without an action

For a key that runs code without an action, that text fields use too, such as Delete, or that only applies in part of the window, use a `GtkShortcutController` in a widget's `controllers` prop:

```tsx [src/components/search-shortcut.tsx]
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkCallbackAction,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";

export const SearchShortcut = ({
    onToggleSearch,
}: {
    onToggleSearch: () => void;
}) => (
    <GtkShortcutController
        scope={Gtk.ShortcutScope.GLOBAL}
        shortcuts={
            <GtkShortcut
                trigger={<GtkShortcutTrigger accelerator="<Control>f" />}
                action={
                    <GtkCallbackAction
                        callback={() => {
                            onToggleSearch();
                            return true;
                        }}
                    />
                }
            />
        }
    />
);
```

Add it as `controllers={<SearchShortcut onToggleSearch={toggleSearch} />}` on the window. `GLOBAL` scope handles the key anywhere in the window. [`Gtk.ShortcutScope`](https://docs.gtk.org/gtk4/enum.ShortcutScope.html) describes the other scopes.

## The shortcuts dialog

`AdwShortcutsDialog` lists the app's shortcuts. Give an item the `actionName` of an action with an accelerator, and it shows the keys from `actionAccels`; give it an `accelerator` for keys that no action owns:

<<< @/figures/guide/actions-shortcuts.tsx [src/dialogs/shortcuts.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-actions-shortcuts-light.png" width="480" height="520" loading="lazy" alt="A shortcuts dialog over a window titled Notes, with a search entry and a General group listing New note Ctrl N, Search notes Ctrl F, Keyboard shortcuts Ctrl ?, and Quit Ctrl Q." />
    <img class="result-dark" src="/figures/guide-actions-shortcuts-dark.png" width="480" height="520" loading="lazy" alt="A shortcuts dialog over a window titled Notes, with a search entry and a General group listing New note Ctrl N, Search notes Ctrl F, Keyboard shortcuts Ctrl ?, and Quit Ctrl Q." />
    <figcaption>Captured from the sample above, in an app with the accelerators from <a href="#keyboard-accelerators">Keyboard accelerators</a>.</figcaption>
</figure>

The items describe shortcuts; they do not register them. Render the dialog from state that a `win.shortcuts` action sets, and clear that state in `onClosed`, as [Dialogs](/guide/modals-and-portals#dialogs) shows.

<span id="actions-in-a-registered-class"></span>For actions that a widget class of your own declares, see [Subclassing GObject](/guide/subclassing#adding-actions).
