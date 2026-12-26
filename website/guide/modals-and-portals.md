---
title: "Modals and Portals"
description: "Render windows, Adwaita dialogs, and objects outside their surrounding container."
---

# Modals and Portals

Windows and Adwaita dialogs are JSX elements: rendering one opens it, and the app closes it by no longer rendering it. GTKX places them natively, outside the widget tree they are declared in. Use `createPortal` for other objects that belong outside their surrounding container.

## Windows

<span id="finding-the-parent-window"></span>Window elements present themselves on mount and destroy the native window on unmount. Render a secondary window conditionally, and handle `onCloseRequest` by clearing the state that rendered it:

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

A window that should keep its state while hidden can stay mounted and pass `visible`, set to `false` from `onCloseRequest`, with `hideOnClose`.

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

To confirm before closing, for example when there are unsaved changes, set `canClose={false}` and handle `onCloseAttempt`, then stop rendering the dialog once the user confirms.

<span id="shortcuts-while-a-dialog-is-open"></span>A window receives none of the keys pressed in a dialog over it. Put the dialog's shortcuts in its `controllers`. To handle keys at any time, see [Keys that work over a dialog](/guide/input#keys-that-work-over-a-dialog).

### Alert dialogs

`AdwAlertDialog` takes plain-text `heading` and `body` values and a `responses` array:

<<< @/figures/guide/modals-rename-dialog.tsx [src/dialogs/rename-dialog.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-rename-dialog-light.png" width="480" height="360" loading="lazy" alt="A window titled Lists, dimmed behind an alert dialog with the heading Rename, the body Pick a new name for this list., an empty List name entry, and Cancel and Rename buttons, Rename highlighted." />
    <img class="result-dark" src="/figures/guide-modals-rename-dialog-dark.png" width="480" height="360" loading="lazy" alt="A window titled Lists, dimmed behind an alert dialog with the heading Rename, the body Pick a new name for this list., an empty List name entry, and Cancel and Rename buttons, Rename highlighted." />
    <figcaption>Captured from the sample above. <code>SUGGESTED</code> colors the Rename response.</figcaption>
</figure>

A response closes the dialog, even while the app still renders it. To ask again, such as after a wrong password, stop rendering the dialog from `onResponse` and render it again.

### Preferences subpages

Render an `AdwNavigationPage` as a child of `AdwPreferencesDialog` to open a subpage, and stop rendering it from `onPopped`, which runs when the user goes back:

```tsx
{member !== null && (
    <AdwNavigationPage title={member} onPopped={() => setMember(null)}>
        <AdwToolbarView top={<AdwHeaderBar />}>
            <MemberDetails name={member} />
        </AdwToolbarView>
    </AdwNavigationPage>
)}
```

### About dialog metadata

`AdwAboutDialog` takes its metadata as arrays:

<<< @/figures/guide/modals-about-dialog.tsx [src/dialogs/about.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-about-dialog-light.png" width="480" height="600" loading="lazy" alt="A window titled Notes behind an about dialog headed Notes, with a Details row, a group of Credits, Legal and Acknowledgements rows, and a Calendar row reading Plan your day with an external link icon." />
    <img class="result-dark" src="/figures/guide-modals-about-dialog-dark.png" width="480" height="600" loading="lazy" alt="A window titled Notes behind an about dialog headed Notes, with a Details row, a group of Credits, Legal and Acknowledgements rows, and a Calendar row reading Plan your day with an external link icon." />
    <figcaption>Captured from the sample above. Libadwaita puts <code>links</code> under Details, gives each section array its own page, and lists <code>otherApps</code> at the bottom.</figcaption>
</figure>

## Popovers

A `GtkPopover` rendered as a child of a widget is anchored to that widget. Open it with `visible`, or with `defaultVisible` when it only starts open. A `GtkMenuButton` opens its popover with `active` or `defaultActive`:

```tsx
<GtkButton label="Details" onClicked={() => setOpen(true)}>
    <GtkPopover visible={open} onClosed={() => setOpen(false)}>
        <GtkLabel>Button details</GtkLabel>
    </GtkPopover>
</GtkButton>
```

A popover can be open from the first render. Call its `popup()` method only once the window is on screen, or [the app can freeze](/guide/troubleshooting#the-app-freezes-when-it-opens-a-popover-at-startup).

## Closing

The app decides what is open by what it renders. A close button, Escape, a gesture or the window manager only asks to close, and the app answers by rendering something else. Until it answers, GTKX keeps the native state matching React as far as the toolkit allows:

| Element                                                | Answered by                                                            | When nothing answers                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------- |
| Adwaita dialogs                                        | `onClosed` or `onCloseAttempt`; `onResponse` on `AdwAlertDialog`       | The dialog stays open.                                  |
| `AdwBottomSheet` given `open`                          | `onNotifyOpen` or `onCloseAttempt`                                     | The sheet stays open.                                   |
| Open-state props, such as `showSidebar` and `open`     | Rendering the new value, usually from the matching `onNotify…` handler | GTKX restores the rendered value before the next frame. |
| Windows                                                | `onCloseRequest`                                                       | The window closes, so the user can always close it.     |
| `visible` on `GtkPopover`, `active` on `GtkMenuButton` | `onClosed` or `onNotifyVisible`, `onNotifyActive`                      | The popover closes.                                     |

Under [`future.v3ControlledRestore`](/guide/controlled-props#windows-popovers-and-menus), a window given `visible`, a popover given `visible` and a menu button given `active` stay open too.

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

<span id="moving-a-mounted-subtree"></span><span id="synchronous-native-callbacks"></span><span id="tooltips-that-show-widgets"></span>Advanced Elements covers [moving a mounted subtree](/guide/advanced-elements#moving-a-mounted-subtree) to another parent, [updates that a native callback needs at once](/guide/advanced-elements#updates-that-a-native-callback-needs-at-once), and [tooltips that show widgets](/guide/advanced-elements#tooltips-that-show-widgets).
