---
title: "Advanced Elements"
description: "When props and handlers run around a commit, objects a parent owns, and element behaviors of your own."
---

# Advanced Elements

[JSX Elements](/guide/jsx-elements) covers the props, slots and refs that most components need. This page is for a component that depends on when React commits, renders in more than one place, puts a widget in a menu, or needs a prop that GTKX does not have.

## When props and handlers run around a commit

GTKX writes a prop again only when its value has changed. It compares two native objects with their type's `equal` method where they have one, as `Gio.File` and `GLib.DateTime` do, and by identity otherwise. It compares arrays item by item, and lists of plain objects, such as a menu's `items`, by their contents. `<GFileIcon file={Gio.File.newForPath(path)} />` therefore builds a new icon only when `path` changes.

[Handlers don't report the props that a commit writes](/guide/jsx-elements#props-signals-and-notifications). Handlers for what follows from the write run at once, such as `onNotifySelectedItem` when the commit writes `selected`, or `onMap` when it shows a hidden widget.

When a commit adds, removes or reveals elements, these handlers wait until the commit and its layout effects have finished, so refs are set by then:

- `onNotifyX` runs when adding or removing children changed the property, such as the selected page after the selected tab is removed.
- Signals that an added element emits, such as `onRealize`, `onMap` or the `onEnter` of a `GtkEventControllerFocus`, run then too, and so does the `onMap` of content that an `Activity` or `Suspense` boundary reveals.

A handler that returns a value to GTK, such as `onCreateContext`, runs at once, and so do the handlers of a list item factory.

### When an element unmounts

When React removes a widget, `onUnmap` and `onUnrealize` run as GTK takes it out of its parent. GTKX then disconnects its handlers, so `onDestroy` never runs. Release in `onUnrealize` what `onRealize` created.

A removed widget lives until JavaScript collects its object, a few seconds later. Work that a widget ends only when it is disposed, such as the shell that a `VteTerminal` started, keeps running until then. End that work in the cleanup of the effect or ref that started it.

When the app quits, the cleanups inside the application element run while the application is still registered and its D-Bus connection is open. A cleanup above the application element can run after the application has shut down, so put work that needs the application inside the element. Settings, files and synchronous D-Bus calls work in both.

### Slide children into new places

When a commit moves a child, the child appears at once in its new place. To slide it there, [spring](/guide/animations#animated-styles) a CSS `transform` from the old place to the new one. A layout effect can compare the two, because it runs before GTK lays out the commit, when `computeBounds` still returns the place where GTK last painted the child:

<<< @/figures/guide/animations-reorder.tsx [src/task-list.tsx]

<figure class="result">
    <WindowClip name="guide-animations-reorder" :width="360" :height="240" alt="A window with a list of four tasks. The last one slides to the top while the others slide down, and then back." />
    <figcaption>Recorded from <a href="#slide-children-into-new-places">the sample</a> above while the order of <code>titles</code> changes, then changes back.</figcaption>
</figure>

GTK has not computed the new places yet, so the sample adds up the natural heights of the rows. Don't set `vexpand` on the rows, or they become taller than that. The rows use `useSpringValue` because [the `api` of a hook such as `useSpring` is not ready](/guide/troubleshooting#a-spring-started-from-a-layout-effect-does-not-move) in a layout effect.

## Updates that a native callback needs at once

When a handler sets state, React commits it only after the handler has returned. That is too late when the code that emitted the signal needs the result. [`flushSync`](/reference/@gtkx/react/index/functions/flushSync) commits the update before it returns.

WebKit, for example, asks where to save a download soon after it announces the download, and a component that answers must be mounted by then:

<<< @/figures/guide/jsx-elements-downloads.tsx [src/downloads.tsx]

With a plain `setDownloads`, WebKit can find no `decide-destination` handler, and then saves the file to the Downloads folder without asking.

`freePath` picks a name that no file in the folder and no earlier download has. When the destination exists, WebKit deletes that file and the download fails.

### Return an object that React renders

Some handlers must return an object, such as the view that a `WebKitWebView` opens a new window in. Commit the state with `flushSync`, then read the element's ref:

<<< @/figures/guide/modals-popup-view.tsx [src/browser.tsx]

When the object can hold children, the handler can also create it and leave the content to React. `AdwTabOverview` takes a new page from `onCreateTab`: append an `Adw.Bin` to the tab view, keep the bin in state, return its page, and render into the bin with [`createPortal`](/guide/modals-and-portals#createportal). The [tab view navigator](/guide/tab-view-navigator) does this for you.

### Tooltips that show widgets

`tooltipText` and `tooltipMarkup` take only text. To show widgets, set `hasTooltip`, commit them with `flushSync` in `onQueryTooltip`, and pass them to the tooltip's `setCustom`. GTK shows what the tooltip holds when the handler returns, so without `flushSync` it opens empty:

<<< @/figures/guide/modals-tooltip.tsx [src/components/member-avatar.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-modals-tooltip-light.png" width="360" height="200" loading="lazy" alt="A window titled Team with a round AL avatar, and a dark tooltip below it that shows the avatar again beside the name Ada Lovelace and the team Analytical Engines." />
    <img class="result-dark" src="/figures/guide-modals-tooltip-dark.png" width="360" height="200" loading="lazy" alt="A window titled Team with a round AL avatar, and a dark tooltip below it that shows the avatar again beside the name Ada Lovelace and the team Analytical Engines." />
    <figcaption>Captured from the sample above with the pointer on the avatar.</figcaption>
</figure>

`onUnmap` removes the card when the tooltip hides. `onLeave` removes it when the pointer only passed over the avatar: GTK asks for the tooltip then too, but never shows it.

### Draw in step with a scroll position

React commits a value from [`useProperty`](/guide/native-state#following-a-property) after the frame in which the property changed. A drawing that follows a scroll position therefore trails the content by a frame. To draw both in the same frame, commit in a handler that runs after the hook's own:

```tsx
const position = useProperty(adjustment, "value");
useSignal(adjustment, "notify::value", () => flushSync(() => undefined), {
    isAfter: true,
});
```

## Widgets in menus

A popover menu can show a widget in place of a menu item, as GNOME Text Editor does with its style selector. Give the item a `custom` ID and pass the widget under that ID in `customChildren` on the element that shows the menu:

<<< @/figures/guide/components-menu-widget.tsx [src/components/app-menu.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-menu-widget-light.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open: a row of linked System, Light and Dark buttons with System selected, a separator, and a Preferences item with Ctrl+,." />
    <img class="result-dark" src="/figures/guide-components-menu-widget-dark.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open: a row of linked System, Light and Dark buttons with System selected, a separator, and a Preferences item with Ctrl+,." />
    <figcaption>Captured from the sample above with the menu open, in a window that declares <code>win.preferences</code>.</figcaption>
</figure>

## A component that renders in two places

A component can return an object for a prop, such as an action group or an event controller, together with a [portal](/guide/modals-and-portals#createportal) for the widgets it shows. Its state then drives both.

The actions of an open document need this. A menu in the header bar is outside the document's widget, so it does not reach the actions there. Pass the component that renders the document to the window's `actionGroups` instead, and let it render the document's widgets through the portal:

<<< @/figures/guide/actions-open-document.tsx [src/components/document-window.tsx]

Because the group is on the window, `actionAccels` runs its actions too. [Handle another component's keys](/guide/input#handle-another-component-s-keys) does the same with an event controller.

## Moving a mounted subtree

Elements that render under another parent mount again, so an editor loses its cursor and undo history when a split view opens around it. Render it into a node with [`InPortal`](/reference/@gtkx/react/index/functions/InPortal), and render an [`OutPortal`](/reference/@gtkx/react/index/functions/OutPortal) with that node wherever the layout shows it:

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

## A widget that native code creates

Some libraries create a widget for the app, such as the settings page of a plugin or the view of a `WebKit.WebInspector`. JSX does not take it as a child. Put it in an `AdwBin` from a layout effect, and take it out again in the effect's cleanup:

```tsx [src/components/native-widget.tsx]
import type * as Adw from "@gtkx/gi/adw";
import type * as Gtk from "@gtkx/gi/gtk";
import { AdwBin } from "@gtkx/jsx/adw";
import { useLayoutEffect, useRef } from "react";

export const NativeWidget = ({ widget }: { widget: Gtk.Widget }) => {
    const ref = useRef<Adw.Bin>(null);

    useLayoutEffect(() => {
        const bin = ref.current;
        bin?.setChild(widget);
        return () => bin?.setChild(null);
    }, [widget]);

    return <AdwBin ref={ref} />;
};
```

GTK refuses a widget that still has a parent, so without the cleanup the widget would be missing after `NativeWidget` mounts in another place.

## Objects a parent owns

Some parents create an object themselves and keep it for their whole lifetime, such as an application's style manager or a source view's completion. The read-only property that holds it accepts an element of its class. GTKX applies the element's props and handlers to the parent's object instead of building one:

```tsx
import * as Adw from "@gtkx/gi/adw";
import {
    AdwApplication,
    AdwApplicationWindow,
    AdwStyleManager,
} from "@gtkx/jsx/adw";

export const App = ({ dark }: { dark: boolean }) => (
    <AdwApplication
        styleManager={
            <AdwStyleManager
                colorScheme={
                    dark
                        ? Adw.ColorScheme.FORCE_DARK
                        : Adw.ColorScheme.DEFAULT
                }
            />
        }
    >
        <AdwApplicationWindow title="Notes" />
    </AdwApplication>
);
```

The element's ref receives the parent's object, and its children are placed in that object as in any other element. Removing the element disconnects its handlers and leaves the object to the parent with the values the element set. The [element reference](/guide/jsx-elements#element-reference) of your project marks the props that work this way.

## Custom props

An element behavior adds a prop to an element, for a native API that is no property. Export a [`defineElements`](/reference/@gtkx/react/config/functions/defineElements) map from a module, keyed by GLib type name, and register it through `elements.behaviors`:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Panel",
    libraries: ["Gtk4LayerShell-1.0"],
    elements: { behaviors: "./src/elements.ts" },
});
```

This behavior is for [gtk4-layer-shell](https://github.com/wmww/gtk4-layer-shell), which turns a window into a panel, dock or overlay through functions such as `setLayer` and `setAnchor`. It adds a prop for each to `GtkWindow`. It initializes the window before GTK shows it, and sets all four anchors on every update, so that an edge a render leaves out is released:

```ts [src/elements.ts]
import type * as Gtk from "@gtkx/gi/gtk";
import * as LayerShell from "@gtkx/gi/gtk4layershell";
import type { GtkWindowProps } from "@gtkx/jsx/gtk";
import { defineBehavior, defineElements } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkWindowProps {
        layer?: LayerShell.Layer;
        anchor?: LayerShell.Edge[];
        exclusiveZone?: number | "auto";
    }
}

const { TOP, BOTTOM, LEFT, RIGHT } = LayerShell.Edge;

const layerShell = defineBehavior<Gtk.Window, GtkWindowProps>({
    update: (window, _prev, next) => {
        if (next.layer !== undefined) {
            if (!LayerShell.isLayerWindow(window)) {
                LayerShell.initForWindow(window);
            }
            LayerShell.setLayer(window, next.layer);
            for (const edge of [TOP, BOTTOM, LEFT, RIGHT]) {
                const isAnchored = next.anchor?.includes(edge) ?? false;
                LayerShell.setAnchor(window, edge, isAnchored);
            }
            if (next.exclusiveZone === "auto") {
                LayerShell.autoExclusiveZoneEnable(window);
            } else {
                LayerShell.setExclusiveZone(window, next.exclusiveZone ?? 0);
            }
        }
        return ["layer", "anchor", "exclusiveZone"];
    },
});

export default defineElements({ GtkWindow: { behaviors: [layerShell] } });
```

A window rendered as `<GtkApplicationWindow layer={LayerShell.Layer.TOP} anchor={[TOP, LEFT, RIGHT]} exclusiveZone="auto">` then spans the top edge and reserves its height. A link or a file dialog that such a window opens [ends the app](/guide/troubleshooting#a-layer-shell-window-ends-the-app) unless you open it without a parent.

Declare each prop on the props interface of the module that owns the type, as the `declare module` block does.

The [`ElementBehavior` reference](/reference/@gtkx/react/config/type-aliases/ElementBehavior) describes the other hooks. To have a prop of another library's widget work as a [controlled prop](/guide/controlled-props), declare it in [`controlledProps`](/reference/@gtkx/config/index/type-aliases/ElementConfigOptions#controlledprops) instead.

### Props that take an element

An element passed to a custom prop goes to the `attach` hook, with the name of the prop as `info.slot`. This behavior shows a `footer` below the text of a text view:

```ts [src/elements.ts]
import * as Gtk from "@gtkx/gi/gtk";
import { defineBehavior, defineElements } from "@gtkx/react/config";
import type { ReactElement } from "react";

declare module "@gtkx/jsx/gtk" {
    interface GtkTextViewProps {
        footer?: ReactElement | false;
    }
}

const footer = defineBehavior<Gtk.TextView>({
    attach: (view, child, { slot }) => {
        if (slot !== "footer" || !(child instanceof Gtk.Widget)) {
            return undefined;
        }
        view.setGutter(Gtk.TextWindowType.BOTTOM, child);
        return true;
    },
    detach: (view) => view.setGutter(Gtk.TextWindowType.BOTTOM, null),
});

export default defineElements({ GtkTextView: { behaviors: [footer] } });
```

`<GtkTextView footer={isCounting && <GtkLabel label="12 words" />} />` then shows the label while `isCounting` is true.

### Behaviors from a component library

A component library exports the behaviors of the classes it registers beside its components. Each app includes them in its behaviors module with [`mergeElementConfigs`](/reference/@gtkx/react/config/functions/mergeElementConfigs):

::: code-group

```ts [@example/charts: src/elements.ts]
import { defineBehavior, defineElements } from "@gtkx/react/config";
import type { Plot, PlotProps } from "./plot.js";

const labels = defineBehavior<Plot, PlotProps>({
    update: (plot, prev, next) => {
        if (next.labels !== prev.labels) {
            plot.labels = next.labels ?? [];
            plot.queueDraw();
        }
        return ["labels"];
    },
});

export default defineElements({ ExamplePlot: { behaviors: [labels] } });
```

```ts [App: src/elements.ts]
import { chartsElements } from "@example/charts";
import { defineElements, mergeElementConfigs } from "@gtkx/react/config";

export default mergeElementConfigs(
    chartsElements,
    defineElements({ GtkWindow: { behaviors: [layerShell] } }),
);
```

:::

Here `./plot.js` registers `Plot` as `ExamplePlot` and declares `PlotProps` with a `labels` prop, as [Rendering a registered class](/guide/subclassing#rendering-a-registered-class) shows, and the library's entry re-exports the map as `chartsElements`. For the library's own tests, name the same module in `elements.behaviors` of its `gtkx.config.ts`.
