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

`enabled={false}` greys out every menu item and button that points at the action and stops its accelerators.

### Parameters and state

An action can take a parameter, which menu items and buttons pass as their target. Declare it with `ParameterAction` from [`@gtkx/components`](/guide/components). Its `parameterType` is a [GVariant type string](https://docs.gtk.org/glib/struct.VariantType.html), and `onActivate` receives the parameter as a plain value:

```tsx
import { ParameterAction } from "@gtkx/components";

export const OpenAction = ({ onOpen }: { onOpen: (name: string) => void }) => (
    <ParameterAction name="open" parameterType="s" onActivate={onOpen} />
);
```

An action with a state is a toggle or a choice. `StatefulAction` takes the state as a plain value. Render it from React and update it in `onStateChange`, which receives the requested value. A menu item shows a boolean state as a check box:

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

Activating a boolean action without a parameter requests the opposite state, so the menu item toggles it without an `onActivate` handler. A string state makes a choice: each menu item or button passes its value as the target, and `onStateChange` receives the one the user picked.

### Actions for one widget

Actions that belong to part of the window, such as a tab's context menu, go in a `GSimpleActionGroup` in that widget's `actionGroups` prop. Its `prefix` names them, and they reach the widget and its descendants. Bind their keys with a `GtkShortcutController` on the same widget, because [`actionAccels`](#keyboard-accelerators) never runs them:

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

export const NoteTab = ({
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

The key works while the focus is inside the widget, and a menu shows it beside the item.

### Actions of the open document

A menu in the header bar is outside the document's widget, so it does not reach the actions there. Pass the component that renders the document to the window's `actionGroups` instead. It returns the group together with a [portal](/guide/modals-and-portals#createportal) for the document's widgets, and keeps the document's state:

<<< @/figures/guide/actions-open-document.tsx [src/components/document-window.tsx]

Because the group is on the window, `actionAccels` runs its actions too.

## Menus

`GMenu` describes a menu as data. Pass it as the `menuModel` of a `GtkMenuButton`, or of a `GtkPopoverMenu` for a context menu, and point each item at an action:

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
            label: name,
            action: "win.open",
            target: GLib.Variant.newString(name),
        }))}
    />
);
```

GTK greys out an item or a button when it does not find the action, or when the target is not of the action's parameter type. Run the app with `GTK_DEBUG=actions` to see the reason.

The `section` or `submenu` of an item can also be a `Gio.MenuModel` that already exists, such as the menu of corrections that a spell-checking library returns.

A `GtkMenuButton` builds its popover and every item as soon as it has the model. In a list, let the rows share one menu or build a row's menu only when it opens, as [Row menus](/guide/components#row-menus) shows.

### Widgets in menus

A popover menu can show a widget in place of a menu item, as GNOME Text Editor does with its style selector. Give the item a `custom` ID and pass the widget under that ID in `customChildren` on the `GtkMenuButton`, `GtkPopoverMenu` or `GtkPopoverMenuBar` showing the menu, as GtkBuilder's `<child type="ID">` does:

<<< @/figures/guide/components-menu-widget.tsx [src/components/app-menu.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-menu-widget-light.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open: a row of linked System, Light and Dark buttons with System selected, a separator, and a Preferences item with Ctrl+,." />
    <img class="result-dark" src="/figures/guide-components-menu-widget-dark.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open: a row of linked System, Light and Dark buttons with System selected, a separator, and a Preferences item with Ctrl+,." />
    <figcaption>Captured from the sample above with the menu open, in a window that declares <code>win.preferences</code>.</figcaption>
</figure>

## Buttons

Any widget that implements `Gtk.Actionable`, such as `GtkButton`, `GtkToggleButton` or `GtkCheckButton`, runs an action through its `actionName`, and passes `actionTarget` as the parameter:

<<< @/figures/guide/actions-toolbar.tsx [src/components/toolbar.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-actions-toolbar-light.png" width="440" height="200" loading="lazy" alt="A window titled Notes whose header bar starts with a plus icon button and an Open To-do button." />
    <img class="result-dark" src="/figures/guide-actions-toolbar-dark.png" width="440" height="200" loading="lazy" alt="A window titled Notes whose header bar starts with a plus icon button and an Open To-do button." />
    <figcaption>Captured from the sample above at the start of a header bar, in a window that declares <code>win.new</code> and <code>win.open</code>.</figcaption>
</figure>

The button follows the action's `enabled` state. A toggle button for a stateful action shows the action's state.

## Running an action from code

Call `activateAction` on a widget inside the window, with the action's prefixed name and its parameter or `null`. In this command palette, Enter runs the first match:

<<< @/figures/guide/actions-command-palette.tsx [src/components/command-palette.tsx]

Do not call it on the window itself. An application window also has the `activateAction` of `Gio.ActionGroup`, which takes the name without its prefix, and [`future.v3InterfaceMethodPrecedence`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3interfacemethodprecedence) makes that the one you call. When you have only the window, as from `useParentWindow`, name the method you mean: `Gtk.Widget.prototype.activateAction.call(window, "win.new", null)`.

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

The keys work in every window that has the action, except [while an Adwaita dialog is open](/guide/modals-and-portals#shortcuts-while-a-dialog-is-open) over it, and menus show them beside the item. They do not run the actions in the `actionGroups` of a widget inside the window, although a menu shows them beside those too: bind their keys on [the widget itself](#actions-for-one-widget). [Keyboard](https://developer.gnome.org/hig/guidelines/keyboard.html) in the GNOME HIG lists the standard keys.

An accelerator runs its action before the focused widget sees the key, so an accelerator on a key that text fields also use, such as Delete or `<Control>c`, takes that key from a text field the user is editing. Bind such a key with a [shortcut controller](#shortcuts-without-an-action) on the window instead, and make the shortcut's action `<GtkNamedAction actionName="win.trash" />`: GTK runs it after the focused widget, so the action runs only when no widget used the key.

### Shortcuts without an action

For a key that runs code without an action, or that only applies in part of the window, use a `GtkShortcutController` in a widget's `controllers` prop:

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

Add it as `controllers={<SearchShortcut onToggleSearch={toggleSearch} />}` on the window. `GLOBAL` scope handles the key anywhere in the window, but not in an [Adwaita dialog open over it](/guide/modals-and-portals#shortcuts-while-a-dialog-is-open). A callback that returns `false` leaves the key unhandled, so other handlers still receive it. See [`Gtk.ShortcutController`](https://docs.gtk.org/gtk4/class.ShortcutController.html) for the other scopes.

## The shortcuts dialog

`AdwShortcutsDialog` lists the app's shortcuts. Give an item the `actionName` of an action with an accelerator, and it shows the keys from `actionAccels`; give it an `accelerator` for keys that no action owns:

<<< @/figures/guide/actions-shortcuts.tsx [src/dialogs/shortcuts.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-actions-shortcuts-light.png" width="480" height="520" loading="lazy" alt="A shortcuts dialog over a window titled Notes, with a search entry and a General group listing New note Ctrl N, Search notes Ctrl F, Keyboard shortcuts Ctrl ?, and Quit Ctrl Q." />
    <img class="result-dark" src="/figures/guide-actions-shortcuts-dark.png" width="480" height="520" loading="lazy" alt="A shortcuts dialog over a window titled Notes, with a search entry and a General group listing New note Ctrl N, Search notes Ctrl F, Keyboard shortcuts Ctrl ?, and Quit Ctrl Q." />
    <figcaption>Captured from the sample above, in an app with the accelerators from <a href="#keyboard-accelerators">Keyboard accelerators</a>.</figcaption>
</figure>

The items describe shortcuts; they do not register them. Render the dialog from state that a `win.shortcuts` action sets, and clear that state in `onClosed`, as [Dialogs](/guide/modals-and-portals#dialogs) shows.

Sections and items are fixed once the dialog is mounted: libadwaita can add them but not remove or move them. To change them, give the dialog a `key` that changes with its sections, so React builds a new dialog.

## Actions in a registered class

In a [registered class](/guide/subclassing) that builds its own action group, such as a widget with a context menu, add a table of actions with `addActionEntries`:

```ts
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class ChartBase extends Gtk.Widget {
    declare private chartActions: Gio.SimpleActionGroup;
    declare depth: number;

    override vfuncConstructed(): void {
        super.vfuncConstructed();
        this.depth = 5;
        this.chartActions = new Gio.SimpleActionGroup();
        this.chartActions.addActionEntries([
            { name: "zoom-in", activate: () => this.setDepth(this.depth - 1) },
            {
                name: "set-depth",
                parameterType: "i",
                activate: (_action, depth) =>
                    this.setDepth(depth?.getInt32() ?? 5),
            },
        ]);
        this.insertActionGroup("chart", this.chartActions);
    }

    setDepth(depth: number): void {
        this.depth = Math.max(1, depth);
        this.queueDraw();
    }
}

export const Chart = registerClass(ChartBase, { typeName: "ExampleChart" });
```

A menu item with the action `chart.zoom-in` then activates the first entry.
