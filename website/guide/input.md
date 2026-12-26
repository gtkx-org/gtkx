---
title: "Input and Drag and Drop"
description: "Handle keys and pointer gestures with event controllers, and move content by drag and drop."
---

# Input and Drag and Drop

A widget takes event controllers in its `controllers` prop, as [JSX Elements](/guide/jsx-elements#event-controllers) shows. This page covers keys that belong to another component, dragging a widget, and drag and drop.

## Keys

### Handle another component's keys

The `controllers` prop belongs to the component that renders the widget. Another component can still handle the widget's keys and keep its own state. Pass that component in `controllers`, and let it return the controller together with a [portal](/guide/modals-and-portals#createportal) for the widgets it shows. These completions take Down and Tab before the entry does:

<<< @/figures/guide/jsx-elements-completions.tsx [src/tag-entry.tsx]

If the component that renders the widget takes no `controllers`, portal the controller to `rootElement`. Add it in an effect with the widget's `addController`, and remove it in the cleanup with `removeController`.

### Keys that work over a dialog

A window receives none of the keys pressed in an Adwaita dialog that is open over it, so its accelerators and shortcut controllers do not run. For a key that must work at any time, such as one that locks the app, give the window a shortcut controller whose `propagationLimit` is `NONE`:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkNamedAction,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";

const LockShortcut = () => (
    <GtkShortcutController
        propagationLimit={Gtk.PropagationLimit.NONE}
        shortcuts={
            <GtkShortcut
                trigger={<GtkShortcutTrigger accelerator="<Control>l" />}
                action={<GtkNamedAction actionName="win.lock" />}
            />
        }
    />
);
```

Add it as `controllers={<LockShortcut />}` on the window that declares `win.lock`. Keep the default `LOCAL` scope, because a `GLOBAL` shortcut does not run while the dialog is open even with this limit.

The window's other event controllers need the same `propagationLimit`, such as a `GtkEventControllerKey` that restarts an idle timer.

## Dragging

A `GtkGestureDrag` measures its offset inside its own widget. When that widget moves with the drag, the offset leaves out the distance it has already moved. Add the offset to the size or position that GTK last gave the widget, not to the one at the start of the drag, or the widget lags behind the pointer and shakes. This handle resizes a column, by dragging it or with the arrow keys:

<<< @/figures/guide/jsx-elements-resize.tsx [src/resizable-column.tsx]

The handle is a `GtkImage` because Tab skips a `GtkBox` and an `AdwBin`, even with `focusable` set.

To move a widget inside a `GtkFixed`, add the offset to the position that the widget's `computeBounds` returns for the `GtkFixed`.

## Drag and drop

A `GtkDragSource` in a widget's `controllers` makes the widget draggable, and its `onPrepare` handler returns the content to drag. A `GtkDropTarget` accepts the types it lists, and its `onDrop` handler receives the dropped value and the drop position. Without the [`v3SignalHandlerArguments`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3signalhandlerarguments) future flag, which a new project turns on, it receives a `GObject.Value` instead, whose `getObject()` returns the object and whose `getBoxed()` returns a `Gdk.FileList`. Each row of this list is both, so the user can reorder the rows. The drag passes an object of a [registered class](/guide/subclassing#register-a-class) that holds the task's ID:

<<< @/figures/guide/jsx-elements-drag-and-drop.tsx [src/sortable-tasks.tsx]

Drag a type of your own for anything that is not text. GTK gives a drop to the innermost widget that accepts its type, and every text field accepts strings. If the rows dragged the ID as a string, a drop on a text field inside a row would insert the ID there, and the row's `onDrop` would never run.

[Passing a GValue](/guide/calling-native-apis#passing-a-gvalue) covers dragging content whose type GTKX cannot infer.

An `onMotion` handler must return the action that the target accepts at that position, such as `Gdk.DragAction.MOVE`. A handler that returns nothing refuses the drop, so `onDrop` never runs. To highlight a target under a drag, give it a [`style`](/guide/css) for `&:drop(active)` instead.

GTK's [drag-and-drop overview](https://docs.gtk.org/gtk4/drag-and-drop.html) covers drag icons and actions, and [Testing](/guide/testing#pointer) covers `dragAndDrop`.

### Open files dropped from the file manager

A file manager drags a `Gdk.FileList`, which holds the dropped files as `Gio.File` objects:

<<< @/figures/guide/input-file-drop.tsx [src/drop-area.tsx]

A test drops files with [`userEvent.drop`](/guide/testing#pointer).

### Drag a widget inside a draggable one

When a draggable widget sits inside another one, such as a card in a draggable column, the system's GTK starts both drags from one press, and dragging the card moves its column. [Glitter](/guide/configuration-and-codegen#gtk-from-glitter) starts only the inner drag. Without it, the inner source must claim the press:

```tsx
<GtkDragSource
    onPrepare={(_x, _y, source) => {
        source.setState(Gtk.EventSequenceState.CLAIMED);
        return Gdk.ContentProvider.newForValue(card);
    }}
/>
```

Without Glitter, a header bar also moves the window when a drag source inside it is dragged. Claim the press of such a source in `onUpdate` instead, once the widget's `dragCheckThreshold` says that the pointer has moved far enough to drag. It takes whole numbers, so round the start from `onBegin` and the current position.
