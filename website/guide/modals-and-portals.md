---
title: "Modals and Portals"
description: "Render windows, Adwaita dialogs, and objects outside their surrounding container."
---

# Modals and Portals

Windows and Adwaita dialogs are JSX elements: rendering one opens it, and the app closes it by no longer rendering it. GTKX places them natively, outside the widget tree they are declared in. Use `createPortal` for other objects that belong outside their surrounding container.

## Windows

Window elements present themselves on mount and destroy the native window on unmount. A hidden `Activity` only hides a window, and its reveal shows the same window, with the popovers and menus that were open in it. Render a secondary window conditionally, and handle `onCloseRequest` by clearing the state that rendered it:

```tsx
import {
    AdwApplicationWindow,
    AdwHeaderBar,
    AdwToolbarView,
} from "@gtkx/jsx/adw";

const MirrorWindow = ({
    open,
    onClose,
}: {
    open: boolean;
    onClose: () => void;
}) =>
    open ? (
        <AdwApplicationWindow
            title="Mirror"
            defaultWidth={400}
            defaultHeight={300}
            onCloseRequest={() => {
                onClose();
                return true;
            }}
        >
            <AdwToolbarView top={<AdwHeaderBar />} />
        </AdwApplicationWindow>
    ) : null;
```

Returning `true` keeps the window until React unmounts it.

A window that should keep its state while hidden can stay mounted and pass `visible` instead, setting it to `false` from `onCloseRequest`. It also needs `hideOnClose`, or GTK destroys it when the user closes it; with `future.v3ControlledRestore`, GTKX refuses the close instead, as described in [Controlled Props](/guide/controlled-props#windows-popovers-and-menus).

`AdwApplicationWindow` registers with its nearest application element, normally `AdwApplication`, and throws without one. To associate it with another window, pass `transientFor` explicitly.

<span id="finding-the-parent-window"></span>Plain `AdwWindow` and `GtkWindow` elements default `transientFor` to their nearest window ancestor.

## Dialogs

Adwaita dialog elements present on mount over their nearest window and close on unmount. Handle `onClosed` by clearing the state that rendered the dialog:

```tsx
import { AdwDialog } from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";

const Notice = ({ onClose }: { onClose: () => void }) => (
    <AdwDialog onClosed={onClose} title="Notice">
        <GtkLabel>Nothing to report.</GtkLabel>
    </AdwDialog>
);
```

Specialized dialogs keep the same lifecycle. Place their content in the supported JSX slots; for example, `AdwPreferencesDialog` takes `AdwPreferencesPage` children, and [subpages](#preferences-subpages).

A dialog that is declared outside the window it concerns, such as one in a root of its own, names a widget of that window as its `parent`. This one opens over the window that shows the tab, also after the user has moved the tab to another window:

```tsx
import type * as Adw from "@gtkx/gi/adw";
import { AdwAlertDialog } from "@gtkx/jsx/adw";

const CloseTabDialog = ({
    page,
    onResponse,
}: {
    page: Adw.TabPage;
    onResponse: (response: string) => void;
}) => (
    <AdwAlertDialog
        parent={page.getChild()}
        heading="Close Tab?"
        responses={[
            { id: "cancel", label: "Cancel" },
            { id: "close", label: "Close" },
        ]}
        onResponse={onResponse}
    />
);
```

Without `onClosed`, the close button and Escape do nothing and the dialog stays open, as described in [Closing](#closing). To confirm before closing, for example when there are unsaved changes, set `canClose={false}` and handle `onCloseAttempt`, then stop rendering the dialog once the user confirms. Unmounting always closes the dialog.

`AdwAlertDialog` takes plain-text `heading` and `body` values and a `responses` array:

<<< @/figures/guide/modals-rename-dialog.tsx [src/dialogs/rename-dialog.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-rename-dialog-light.png" width="480" height="360" loading="lazy" alt="A window titled Lists, dimmed behind an alert dialog with the heading Rename, the body Pick a new name for this list., an empty List name entry, and Cancel and Rename buttons, Rename highlighted." />
    <img class="result-dark" src="/figures/guide-modals-rename-dialog-dark.png" width="480" height="360" loading="lazy" alt="A window titled Lists, dimmed behind an alert dialog with the heading Rename, the body Pick a new name for this list., an empty List name entry, and Cancel and Rename buttons, Rename highlighted." />
    <figcaption>Captured from the sample above. <code>SUGGESTED</code> colors the Rename response.</figcaption>
</figure>

A response closes an alert dialog that handles `onResponse`, even while the app still renders it, so rendering an error in its `body` cannot keep it open. To ask again after a response your app rejects, such as a wrong password, stop rendering the dialog from `onResponse` and render it again:

<<< @/figures/guide/modals-unlock-dialog.tsx [src/dialogs/unlock-dialog.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-unlock-dialog-light.png" width="480" height="360" loading="lazy" alt="A window titled Vault, dimmed behind an alert dialog with the heading Unlock, the body Wrong password. Try again., an empty password entry, and Cancel and Unlock buttons, Unlock highlighted." />
    <img class="result-dark" src="/figures/guide-modals-unlock-dialog-dark.png" width="480" height="360" loading="lazy" alt="A window titled Vault, dimmed behind an alert dialog with the heading Unlock, the body Wrong password. Try again., an empty password entry, and Cancel and Unlock buttons, Unlock highlighted." />
    <figcaption>Captured from the sample above after a wrong password.</figcaption>
</figure>

### Preferences subpages

Render an `AdwNavigationPage` as a child of `AdwPreferencesDialog` to open a subpage, and stop rendering it from `onPopped`, which runs when the user goes back:

```tsx
import {
    AdwActionRow,
    AdwHeaderBar,
    AdwNavigationPage,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwStatusPage,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { useState } from "react";

const BoardSettings = ({ onClose }: { onClose: () => void }) => {
    const [member, setMember] = useState<string | null>(null);

    return (
        <AdwPreferencesDialog title="Board Settings" onClosed={onClose}>
            <AdwPreferencesPage title="Members">
                <AdwPreferencesGroup>
                    {["Ada", "Grace"].map((name) => (
                        <AdwActionRow
                            key={name}
                            title={name}
                            activatable
                            onActivated={() => setMember(name)}
                        />
                    ))}
                </AdwPreferencesGroup>
            </AdwPreferencesPage>
            {member !== null && (
                <AdwNavigationPage
                    title={member}
                    onPopped={() => setMember(null)}
                >
                    <AdwToolbarView top={<AdwHeaderBar />}>
                        <AdwStatusPage title={member} />
                    </AdwToolbarView>
                </AdwNavigationPage>
            )}
        </AdwPreferencesDialog>
    );
};
```

Render a second page after the first to open it on top. A component in the dialog or in a subpage shows [toasts](/guide/components#toasts) in the dialog with `useToast()`.

### About dialog metadata

`AdwAboutDialog` takes its metadata as arrays:

<<< @/figures/guide/modals-about-dialog.tsx [src/dialogs/about.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-about-dialog-light.png" width="480" height="600" loading="lazy" alt="A window titled Notes behind an about dialog headed Notes, with a Details row, a group of Credits, Legal and Acknowledgements rows, and a Calendar row reading Plan your day with an external link icon." />
    <img class="result-dark" src="/figures/guide-modals-about-dialog-dark.png" width="480" height="600" loading="lazy" alt="A window titled Notes behind an about dialog headed Notes, with a Details row, a group of Credits, Legal and Acknowledgements rows, and a Calendar row reading Plan your day with an external link icon." />
    <figcaption>Captured from the sample above. Libadwaita puts <code>links</code> under Details, gives each section array its own page, and lists <code>otherApps</code> at the bottom.</figcaption>
</figure>

Each array becomes fixed when its first nonempty value is applied; equivalent arrays on later renders are accepted, and a different one throws.

## Popovers

A `GtkPopover` rendered as a child of a widget is anchored to that widget. Open it with `visible`, or with `defaultVisible` when it only starts open. A `GtkMenuButton` opens its popover with `active` or `defaultActive`:

```tsx
<GtkButton label="Details" onClicked={() => setOpen(true)}>
    <GtkPopover visible={open} onClosed={() => setOpen(false)}>
        <GtkLabel>Button details</GtkLabel>
    </GtkPopover>
</GtkButton>
```

GTKX applies these props once the window has painted a frame, so a popover can be open from the first render. A direct call to `popup()` or `setVisible(true)` on the popover does not wait. GTK blocks until the compositor answers a popup, and some compositors, sway among them, never answer one for a window they have not shown yet: the popup does not appear, timers stop firing and the window stops repainting. Call `popup()` only from something that happens once the window is on screen, such as a click.

## Closing

The app decides what is open by what it renders. A close button, Escape, a gesture or the window manager only asks to close, and the app answers by rendering something else. Until it answers, GTKX keeps the native state matching React as far as the toolkit allows:

| Element                                                | Answered by                                                                                                                    | When nothing answers                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Adwaita dialogs                                        | `onClosed` or `onCloseAttempt`; `onResponse` on `AdwAlertDialog`                                                               | The dialog stays open.                                                                                                            |
| `AdwTabPage` in a JSX `AdwTabView`                     | A `close-page` handler on the view: `onClosePage` or one connected with [`useSignal`](/guide/native-state#connecting-a-signal) | The tab stays.                                                                                                                    |
| Subpages of `AdwPreferencesDialog`                     | `onPopped`                                                                                                                     | The page closes. To show it again, stop rendering it first.                                                                       |
| `AdwBottomSheet` given `open`                          | `onNotifyOpen` or `onCloseAttempt`                                                                                             | The sheet stays open.                                                                                                             |
| Open-state props                                       | Rendering the new value, usually from the matching `onNotify…` handler                                                         | GTKX restores the rendered value before the next frame.                                                                           |
| Windows                                                | `onCloseRequest`                                                                                                               | The window closes, so the user can always close it. Under `future.v3ControlledRestore`, a window given `visible` stays open.      |
| `visible` on `GtkPopover`, `active` on `GtkMenuButton` | `onClosed` or `onNotifyVisible`, `onNotifyActive`                                                                              | The popover closes. Under `future.v3ControlledRestore`, GTKX opens it again before the next frame, unless GTK has no room for it. |

The open-state props are `showSidebar` on `AdwOverlaySplitView`, `showContent` on `AdwNavigationSplitView`, `open` on `AdwBottomSheet` and `AdwTabOverview`, and `searchModeEnabled` on `GtkSearchBar`. Like [`selectedIndex` on `GtkListBox`](/guide/components#gtklistbox), each one is controlled when given; omitting it leaves it to the widget.

[Controlled Props](/guide/controlled-props#windows-popovers-and-menus) describes how the `v3ControlledRestore` future flag treats `visible` on windows and popovers and `active` on `GtkMenuButton`.

In development, GTKX warns once per element type when nothing answers, naming the handler to add. It also warns when a window other than the last one, a dialog, a subpage or a popover closed while the app still renders it open, as when an `onClosed` handler only logs.

## createPortal

`createPortal` from `@gtkx/react` renders into a native object whose child-placement rules accept the content. Capture that target with a state callback ref:

```tsx
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { createPortal } from "@gtkx/react";
import { useState } from "react";

const StatusArea = () => {
    const [tray, setTray] = useState<Gtk.Box | null>(null);
    return (
        <>
            <GtkBox ref={setTray} />
            {tray && createPortal(<GtkLabel>Synced</GtkLabel>, tray)}
        </>
    );
};
```

Pass `rootElement` from `@gtkx/react` as the target when the object needs React ownership without a native parent. The [async operations example](/guide/calling-native-apis#awaiting-async-operations) uses this for a file dialog.

See the [`createPortal` reference](/reference/@gtkx/react/index/functions/createPortal) for GTKX's arguments, and React's [portal documentation](https://react.dev/reference/react-dom/createPortal) for context and component lifetime.

## Moving a mounted subtree

Elements that render under another parent mount again, so an editor loses its cursor and undo history when a split view opens around it. Render it into a node with `InPortal`, and render an `OutPortal` with that node wherever the layout shows it:

```tsx
import { GtkPaned, GtkTextView } from "@gtkx/jsx/gtk";
import { InPortal, OutPortal, usePortalNode } from "@gtkx/react";

const Editors = ({ split }: { split: boolean }) => {
    const first = usePortalNode();
    const second = usePortalNode();

    return (
        <>
            <InPortal node={first}>
                <GtkTextView hexpand vexpand />
            </InPortal>
            <InPortal node={second}>
                <GtkTextView hexpand vexpand />
            </InPortal>
            {split ? (
                <GtkPaned
                    startChild={<OutPortal node={first} />}
                    endChild={<OutPortal node={second} />}
                />
            ) : (
                <OutPortal node={first} />
            )}
        </>
    );
};
```

Both editors keep their widgets and state for as long as their `InPortal` is mounted, the second one also while the layout does not show it.

See the [`InPortal`](/reference/@gtkx/react/index/functions/InPortal) and [`OutPortal`](/reference/@gtkx/react/index/functions/OutPortal) references for contexts, focus, and several `OutPortal`s with one node.

## Synchronous native callbacks

Some native signals need an object returned before their handler finishes. For example, `AdwTabOverview.onCreateTab` returns the new `Adw.TabPage`, and `AdwTabView.onCreateWindow` returns the destination `Adw.TabView`.

When a handler sets state, React commits it only after the handler has returned, so JSX rendered in response to the signal is not ready in time. Create the native object in the handler, keep it in state, and render into it with `createPortal` once React commits. For a new tab, append an `Adw.Bin` to the view and return its page; for a new window, construct the `Adw.TabView` and mount the window around it. The [tab view navigator](/guide/tab-view-navigator) packages this pattern for tabs, and the list components use it for their cells.

To return an object that React renders, commit the state with [`flushSync`](/reference/@gtkx/react/index/functions/flushSync) and read the element's ref. A `WebKitWebView` asks for the view of a new window this way, and that view takes no children to render into:

<<< @/figures/guide/modals-popup-view.tsx [src/browser.tsx]

[`createRoot`](/reference/@gtkx/react/index/functions/createRoot) describes independent roots, which keep a tab's widget and state when libadwaita transfers the tab to another window.

The exported API is in the [@gtkx/react reference](/reference/@gtkx/react/).
