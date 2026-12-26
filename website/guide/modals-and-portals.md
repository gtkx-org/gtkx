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

A window that should keep its state while hidden can stay mounted: pass `visible`, and set it to `false` from `onCloseRequest`. Without `future.v3ControlledRestore`, add `hideOnClose`.

### Ask before closing

A window with unsaved changes should ask what to do with them before it closes. Return `true` from `onCloseRequest` to keep the window open, and render an [alert dialog](#alert-dialogs) in it. The app closes the window once the user has answered, but keeps it open when `onSave` resolves to `false` because the file could not be saved. Its content cannot be edited while `onSave` runs, so no change is lost:

<<< @/figures/guide/modals-unsaved-changes.tsx [src/editor-window.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-unsaved-changes-light.png" width="480" height="360" loading="lazy" alt="A window titled Shopping, dimmed behind an alert dialog with the heading Save Changes?, the body Changes that are not saved will be lost, and Cancel, Discard and Save buttons." />
    <img class="result-dark" src="/figures/guide-modals-unsaved-changes-dark.png" width="480" height="360" loading="lazy" alt="A window titled Shopping, dimmed behind an alert dialog with the heading Save Changes?, the body Changes that are not saved will be lost, and Cancel, Discard and Save buttons." />
    <figcaption>Captured from the sample above after clicking the close button.</figcaption>
</figure>

In the main window, pass [`quit`](/reference/@gtkx/react/index/functions/quit) as `onClose`. `quit` itself does not ask, so a Quit action should call the window's `close()`, which runs `onCloseRequest`.

## Dialogs

Adwaita dialog elements present on mount over their nearest window and close on unmount. Handle `onClosed` by clearing the state that rendered the dialog:

```tsx
import { AdwDialog, AdwHeaderBar, AdwToolbarView } from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";

const Notice = ({ onClose }: { onClose: () => void }) => (
    <AdwDialog onClosed={onClose} title="Notice">
        <AdwToolbarView top={<AdwHeaderBar />}>
            <GtkLabel>Nothing to report.</GtkLabel>
        </AdwToolbarView>
    </AdwDialog>
);
```

To confirm before closing, for example when there are unsaved changes, set `canClose={false}` and handle `onCloseAttempt`, then stop rendering the dialog once the user confirms.

<span id="preferences-subpages"></span>To open a subpage in an `AdwPreferencesDialog`, render an `AdwNavigationPage` as its child.

<span id="about-dialog-metadata"></span>An `AdwAboutDialog` takes extra [links](/reference/@gtkx/react/index/type-aliases/AboutDialogLink), [credits, acknowledgements](/reference/@gtkx/react/index/type-aliases/AboutDialogSection), [licenses](/reference/@gtkx/react/index/type-aliases/AboutDialogLegalSection) and [related apps](/reference/@gtkx/react/index/type-aliases/AboutDialogOtherApp) as array props.

<span id="shortcuts-while-a-dialog-is-open"></span>A window receives none of the keys pressed in a dialog over it. Put the dialog's shortcuts in its `controllers`. To handle keys at any time, see [Keys that work over a dialog](/guide/input#keys-that-work-over-a-dialog).

### Alert dialogs

`AdwAlertDialog` takes plain-text `heading` and `body` values and a `responses` array. A widget that it renders as a child, such as an entry, appears below the body:

<<< @/figures/guide/modals-rename-dialog.tsx [src/dialogs/rename-dialog.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-rename-dialog-light.png" width="480" height="360" loading="lazy" alt="A window titled Lists, dimmed behind an alert dialog with the heading Rename, the body Pick a new name for this list., an empty List name entry, and Cancel and Rename buttons, Rename in a faded blue." />
    <img class="result-dark" src="/figures/guide-modals-rename-dialog-dark.png" width="480" height="360" loading="lazy" alt="A window titled Lists, dimmed behind an alert dialog with the heading Rename, the body Pick a new name for this list., an empty List name entry, and Cancel and Rename buttons, Rename in a faded blue." />
    <figcaption>Captured from the sample above. <code>SUGGESTED</code> colors the Rename response, which is disabled until the user types a name.</figcaption>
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

## Closing

The app decides what is open by what it renders. A close button, Escape, a gesture or the window manager only asks to close, and the app answers by rendering something else. Until it answers, GTKX keeps the native state matching React as far as the toolkit allows:

| Element                                                | Answered by                                                            | When nothing answers                                                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Adwaita dialogs                                        | `onClosed` or `onCloseAttempt`; `onResponse` on `AdwAlertDialog`       | Without `onClosed` or `onResponse`, the dialog stays open. With one, it closes even if the app still renders it. |
| `AdwBottomSheet` given `open`                          | `onNotifyOpen` or `onCloseAttempt`                                     | The sheet stays open.                                                                                            |
| Open-state props, such as `showSidebar` and `open`     | Rendering the new value, usually from the matching `onNotify…` handler | GTKX restores the rendered value before the next frame.                                                          |
| Tab pages of `AdwTabView`                              | `onClosePage`                                                          | The tab stays open.                                                                                              |
| Windows                                                | `onCloseRequest`                                                       | The window closes, so the user can always close it.                                                              |
| `visible` on `GtkPopover`, `active` on `GtkMenuButton` | `onClosed` or `onNotifyVisible`, `onNotifyActive`                      | The popover stays open.                                                                                          |

A window given `visible` stays open too. Without [`future.v3ControlledRestore`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3controlledrestore), which a new project turns on, that window and the popovers close.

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
