---
title: "React Renderer"
description: "How GTKX reconciles React trees into native GObjects, routes children and props, handles signals, and manages application presentation."
---

# React Renderer

`@gtkx/react` is a custom React renderer for native GObjects. It translates React's host operations into object construction, property updates, signal connections, and container-specific child placement. Generated JSX provides typed components, and generated GI provides the native classes and methods they use.

The reconciler is configured in [`reconciler/host-config.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/host-config.ts). It uses mutation mode with concurrent roots, Node timers, and microtasks. Persistence and hydration are disabled. GTK performs layout and painting after the renderer changes the native tree.

## Generated components and host elements

A generated component creates a host element named for its GType, such as `GtkButton`. Its reference to the generated GI class retains that class's registration and metadata in a bundled application.

[`components/element.tsx`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/components/element.tsx) builds that host element. It examines props containing React elements and routes them through internal `gtkx:prop` elements. This turns a named prop containing JSX into a reconcilable subtree associated with a slot name, while ordinary `children` remain in the default slot. The component that `createElementComponent` returns renders the host element itself, so React DevTools shows each element as one component named after its JSX name. Lazy elements render through `LazyElement`, which assigns their ref once the parent adopts the object.

The renderer defines its node kinds in [`reconciler/node.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/node.ts):

| Kind    | Meaning                                                                               |
| ------- | ------------------------------------------------------------------------------------- |
| Element | A native GObject, its current props, handlers, child placements, and style resources. |
| Prop    | A named slot and the children routed into it; it has no native object.                |
| Lazy    | A declaration for an object created by its parent, adopted after placement.           |
| Text    | Text content associated with a supported text host.                                   |

Function components and React context providers are reconciled by React itself. They do not add GObjects. The widget tree visible in an inspector therefore omits these React-only nodes.

## Metadata and element behaviors

The renderer combines native type ancestry with generated property and signal metadata. [`reconciler/metadata.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/metadata.ts) resolves property flags, construction requirements, defaults, signal names, configured user-event signals, and behaviors inherited from classes and interfaces. Custom classes use the same metadata registry; changes invalidate cached type information.

Element configuration and runtime behavior are defined separately:

- [`builtin-elements.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/config/src/builtin-elements.ts) describes each element's generated surface: additional props, omitted native props, component wrappers, accepted child types, and parent-created instances. It can be imported during generation without loading native bindings.
- [`element-behaviors.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/element-behaviors.ts) registers native construction, specialized prop updates, and child placement operations.

Shared builders in [`reconciler/behaviors.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/behaviors.ts) implement recurring attachment patterns such as a single child setter, ordered box children, and indexed collections. The registry combines these operations through type ancestry.

## Construction and prop updates

When React creates an instance, [`reconciler/instance.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/instance.ts) resolves its metadata, selects construction props, and either invokes the registered class constructor or an element-specific creation behavior. Lazy elements defer native object creation to their parent instead. A prop whose entry in [`controlled-props.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/config/src/controlled-props.ts) sets `namesChild`, such as `visiblePageName` on `AdwPreferencesDialog`, names a child the new element does not hold yet, so construction leaves it out and the commit writes it once the children the element is created with are placed.

[`reconciler/apply-props.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/apply-props.ts) then applies element behaviors, writes remaining values, connects handlers, and marks work that must finish at commit time. Props handled by an element behavior are excluded from generic property assignment. React's `children`, `ref`, and `key` are reserved for their respective React and renderer roles.

On an update, unchanged values are skipped. Removing a prop can restore its recorded default. A construct-only native property cannot be changed on an existing instance; the renderer rejects that update, so an application must change the element's key when it needs a newly constructed object.

After tree mutations, the host configuration's `resetAfterCommit` writes back props that a slot or object-prop write reset, flushes text, accessibility and styles, notifies listeners of adopted objects, warns when a single-child slot received more than one visible widget, and schedules the property notifications that placement queued. Adopted refs are available to parent layout effects. The element component handles accessibility reapplication on map through [`useAccessibleMap`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/hooks/use-accessible-map.ts), whose callback ref owns the signal connection and cleanup.

## Child placement and parent-created objects

GObject containers expose different APIs. A box has ordered children, an application owns windows, a menu owns items, and a named widget prop may hold exactly one child. GIR describes native types and methods, but the renderer's element behaviors supply the React attachment semantics.

[`child-routing.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/child-routing.ts) routes changes according to the parent node kind and named slot. [`placement.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/placement.ts) resolves the matching behavior, tracks actual placements, and performs attachment, removal, or reordering. Reordering may use a native reorder operation or a detach-and-attach path depending on the container. Writing a native object into a slot or an object prop, such as a model or an adjustment, can reset other properties of the parent; after the commit, the renderer writes back each declared prop that the write changed and leaves the ones it did not change, so a value the user set natively, such as a moved `GtkPaned` divider, survives.

Lazy nodes represent native objects a parent creates as a consequence of adding a child. Examples include stack pages, notebook pages, and layout-child objects. The node initially records props and children without constructing that object. Placement obtains the object from the parent, adopts it, and applies the lazy node's props and handlers to it. Changing the leaf child can require removing the old placement and adopting a different parent-created object.

An element passed to a read-only property, such as `styleManager` on `AdwApplication`, configures an object the parent already owns. The element component routes that prop through a `gtkx:parent-owned-prop` element, whose host context makes the reconciler create its element as a lazy node. Placement records the object the property holds after checking its class, and `commitMount` applies the node's props and handlers to it, so a render React abandons leaves the shared object untouched. Removal disconnects the node's handlers and detaches the objects its routed props placed, without writing the property itself. Codegen types such a prop as an element only when the property's getter returns a non-widget object that is never null and that the parent keeps.

When adding container support, check both generated prop configuration and runtime child-placement behavior.

## Text, styles, and accessibility

Text nodes are accepted by specific content hosts, including labels and text buffers. They are not automatically turned into labels wherever a string appears. [`reconciler/text.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/text.ts) tracks text content and supports text tags and child anchors, with targeted text updates where possible and a deferred flush when rebuilding a host's content is needed. Replacing an editable's text moves GTK's cursor to the start, and replacing a text buffer's moves it to the end, so every write of their `text` reads the cursor and selection bound first and selects the same range afterwards, clamped to the new length. An entry buffer has no cursor of its own: replacing its text moves the cursor of each entry showing it to the start. Placement records the editable whose `buffer` prop holds an entry buffer element, and a write of that element's `text` keeps the editable's range the same way. Another entry given the buffer's object, such as through a ref, is not recorded and still moves its cursor.

Styles and accessibility are also native operations. [`reconciler/style.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/style.ts) manages renderer style resources, and [`utils/accessible-props.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/utils/accessible-props.ts) maps accessibility props to GTK's accessible API. A visible style or accessibility failure may arise after placement, so checking only initial prop assignment can miss the relevant path.

## Signals and controlled state

Handler props map to GObject signals using generated metadata or registered custom signal information. Property-specific notification handlers, such as `onNotifyText`, receive the current property value and the native object. Other signal handlers receive the signal arguments followed by the native object; the general `onNotify` handler therefore receives the parameter specification.

[`reconciler/signals.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/signals.ts) keeps a handler record for each connected prop. If the signal and target object remain the same, a rerender replaces the stored JavaScript handler while retaining the existing native connection. Removing a handler prop disconnects it.

The connected native handler dispatches to the JavaScript handler with React's discrete event priority. The renderer tracks its own property writes and tree mutations and suppresses the configured user-event signals they emit, matching property notifications to the property being written where possible, so prop updates don't trigger user-input handlers.

Notifications that a child attach or detach causes are queued instead and delivered after the commit's layout effects. A queued notification is dropped when a later write in the same commit, such as a controlled prop, writes that property, or when the property ends the commit with the value it had before or the value its prop asks for.

Signal behavior changes should be checked through an actual interaction and through a prop-driven update, since those paths can emit the same native signal for different reasons.

Controlled selection and visibility use [`components/controlled.tsx`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/components/controlled.tsx) and its shared hook. These observe native changes and restore the latest committed prop when needed. Menu descriptions likewise compose JSX menu elements above the host layer.

Under `future.v3ControlledRestore`, which `virtual:gtkx-config` exposes as `future`, the reconciler controls the props listed in [`controlled-props.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/config/src/controlled-props.ts) beside `builtin-elements.ts`. `apply-props.ts` consumes these props on every update, so removing one keeps the widget's value instead of restoring its default. While an element passes one, a handler record watches the prop's change signal, and host removal disconnects it. The write suppression above does not silence that record. After each commit that renders the element, places an object on it, or changes the prop through another write, such as a write to an entry's buffer element, the renderer writes the prop wherever the widget holds another value. Application handlers still stay quiet for those writes. After a user change, the host configuration waits for the event to finish, flushes React's pending discrete updates, and then restores every changed prop to its committed value, so a handler that renders the new value keeps it. Both write a widget's controlled props nearest type first, such as a spin button's `value` before its `text`, and then check the widgets those writes changed once more, so props that depend on each other settle while a value the widget refuses ends the check. A text buffer whose text the user changed since the last restore is written as one user action that deletes and inserts its text, so its undo history records the write; other buffer writes replace the text irreversibly and clear the history. An entry can also name the props that bound its value, as `GtkPaned` names `minPosition` and `maxPosition`, which GTK sets during allocation. The renderer writes the rendered value clamped to them and watches their notifications as well, so a position that allocation clamps settles instead of being restored on every frame, and returns once it comes into reach. A prop an element behavior consumes is applied by that behavior, as if it had changed from the widget's value, so `popoverVisibility` still decides when a popover can be shown. A prop whose write shows something anchored to the widget, such as a menu button's `active`, waits until the widget is on screen, with the same readiness `popoverVisibility` uses: the widget mapped, the compositor having configured its surface, then a frame painted on that surface. GTK blocks until the compositor configures a popup, which it never does on a surface it has not shown, so an earlier write would stop the application. The first write that has to wait checks the element again once the widget gets there. An entry can also name a signal to refuse, such as a window's `close-request`: its handler record connects after the default handler and returns `true`, so handlers connected before the default handler, such as `onCloseRequest`, run first and the window is never destroyed. That also stops the emission, so a handler connected after the default handler never sees a refused close. Such a prop is also kept out of the element's construction, so it is written only once the widget is on screen. While an `Activity` boundary hides an element, its controlled `visible` is held at `false`, and `popoverVisibility` shows no popover the boundary hides. The restore never runs inside the GTK emission that reported the change: React has not committed the handler's update at that point, and GTK may still be updating the widget.

Every prop in that table also has a `default*` counterpart, named by `defaultPropName` beside the table, with or without the flag. Codegen types and documents it beside its prop. `apply-props.ts` skips it on updates. `finalizeInitialChildren` asks React to call `commitMount` for an element that passes one, as it does for parent-owned objects, and `mountElementProps` writes the value there: once React commits the element, with its children and object props in place, so a drop-down's `defaultSelected` lands after its model and a render React abandons writes nothing. The value is written even when the widget already reports it, so `defaultPosition={0}` pins a paned that has no position set yet. A controlled prop those writes change elsewhere, such as the `value` of a spin button whose adjustment takes a `defaultValue`, is then restored through `flushControlledProps`. A default an element behavior consumes is applied by that behavior, so `popoverVisibility` opens a popover given `defaultVisible`, and a default of `true` for a prop that shows something anchored to the widget, such as `defaultActive` on a menu button, is written once the widget is on screen. Codegen also emits the counterpart of a table entry for a property the type inherits, such as `defaultVisible` on `GtkWindow`.

Development builds check how elements use these props, behind `process.env.NODE_ENV !== "production"` so production bundles drop the checks and their messages. `apply-props.ts` warns when an update switches a controlled prop between given and left out, once per element type. Through the same `commitMount` path, `mountElementProps` warns when an element is committed with both a prop and its `default*` counterpart, and about each controlled prop it passes without a handler for the prop's change signal, its notification (`onNotify` included), or another signal its table entry lists in `reportedBy` or `refusedSignal`, such as a notebook's `switch-page` or a window's `close-request`. That check skips widgets, and text views showing a buffer, that are insensitive or have the prop the entry names in `enabledBy` set to false, such as `editable`, and objects that no known widget edits, such as an adjustment, whose widget reports its changes.

## Collection models

The collection components render their selection model, `Gtk.FlattenListModel`, and collection root through JSX. [`use-collection.tsx`](https://github.com/gtkx-org/gtkx/blob/main/packages/components/src/internal/use-collection.tsx) binds their committed references to a JavaScript controller, then updates the collection index and native model together before applying controlled selection and expansion. Unmounting detaches the model graph and clears its groups.

The root implements `Gio.ListModel`. Its synchronous `get_item` callback supplies each section's model when GTK requests it, creating the level store and optional `Gtk.TreeListModel` at that point. Tree child models and row objects are likewise created only when native callbacks require an immediate return value. These synchronous callbacks create native return values directly; JSX owns the rest of the model graph.

## Roots, portals, and presentation

[`reconciler/root.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/react/src/reconciler/root.ts) creates roots, submits updates, tracks mounted roots, and exposes portals. The default root container is a marker with no native object. A root can also target an existing GObject, which the renderer adopts as a container. Portals let React children target another container while retaining their React ancestry.

Application, window, and dialog component wrappers add lifecycle above those host operations:

- The application component creates and starts an application, provides it through React context, and mounts its children after activation.
- Application windows associate with the current application and use presentation behavior appropriate to windows.
- Window and dialog wrappers manage presentation, parent-window relationships, close behavior, and their cleanup.

These wrappers live under [`packages/react/src/components`](https://github.com/gtkx-org/gtkx/tree/main/packages/react/src/components), supported by hooks such as `use-presented-instance` and `use-parent-window`. Read [Native Runtime](/contributing/native-runtime) for application registration and loop ownership, and [Modals and Portals](/guide/modals-and-portals) for public composition patterns.

## Teardown and verification

React removal routes detachment through the placement system and removes subtree attachments before GTK unroots their widgets. This includes controllers, action groups, slots, and constraints. Deleted instances disconnect renderer handlers and release style resources; adopted instances disconnect their handlers too. A deleted window is destroyed once the commit has removed its content, since GTK keeps a window until it is destroyed; an `Activity` boundary that hides a window only hides it, so revealing the boundary shows the same window. Hiding and revealing are renderer writes of `visible`, so the handlers of the user's changes stay quiet; while the boundary hides the element, writes that would show it are skipped, and revealing it applies the `visible` it renders, or the visibility it had before when it renders none, through the element behavior that consumes the prop where there is one. The runtime still governs wrapper and native allocation lifetime, so unmounting and native finalization are separate events.

Renderer tests live in [`packages/e2e/tests/react`](https://github.com/gtkx-org/gtkx/tree/main/packages/e2e/tests/react) and render through `@gtkx/testing`; [Testing](/contributing/testing#native-ui-integration) describes the harness. The running development app also exposes its tree, interactions, and screenshots through the [GTKX MCP tools](/guide/mcp). Confirm the behavior a change affects: mounting, subsequent updates, removal, relevant edge cases, and invalid input where applicable.
