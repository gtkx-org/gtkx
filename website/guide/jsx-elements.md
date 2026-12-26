---
title: "JSX Elements"
description: "How GTKX JSX elements map props, signals, notifications, child slots and refs to the native API."
---

# JSX Elements

Codegen generates a JSX element for each GObject class in the configured libraries, named after its GLib type, such as `<GtkButton>` or `<AdwHeaderBar>`. [Components](/guide/components) covers the higher-level components built on them.

## Props, signals and notifications

<span id="the-jsx-prop-model"></span>Generated elements follow the native API with GTKX naming conventions. This header bar toggles a search entry:

```tsx
import type * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar, AdwToolbarView } from "@gtkx/jsx/adw";
import { GtkButton, GtkSearchEntry, GtkToggleButton } from "@gtkx/jsx/gtk";
import { useRef, useState } from "react";

export const SearchPane = () => {
    const [searching, setSearching] = useState(false);
    const entry = useRef<Gtk.SearchEntry>(null);

    return (
        <AdwToolbarView
            top={
                <AdwHeaderBar
                    start={
                        <GtkToggleButton
                            iconName="system-search-symbolic"
                            tooltipText="Search"
                            active={searching}
                            onNotifyActive={setSearching}
                        />
                    }
                    end={
                        <GtkButton
                            label="Focus"
                            onClicked={() => entry.current?.grabFocus()}
                        />
                    }
                />
            }
        >
            <GtkSearchEntry
                ref={entry}
                sensitive={searching}
                onSearchChanged={(self) => console.log(self.getText())}
            />
        </AdwToolbarView>
    );
};
```

- Properties use camelCase, such as `showTitleButtons`.
- Signals use handler props, such as `onClicked`. GTKX passes the emitting object after the signal arguments.
- Property notifications use `onNotifyX`, receiving the new value and the emitting object.
- Object properties that accept elements can be expressed as JSX, with GTKX managing their lifetime.
- Removing a prop gives its property the default the property declares, unless the prop's reference says that it keeps its last value. With the `v3ControlledRestore` future flag, a [controlled prop](/guide/controlled-props) keeps the widget's value instead.

Handlers don't report what GTKX writes for you. Writing a prop doesn't call that property's `onNotifyX` handler, and signal handlers such as `onChanged`, `onRowSelected` or `onClosePage` don't run while a commit changes props or children. The exception is `onSearchChanged`: GTK emits it after a delay, so it also runs for text that your app writes, unless that text is empty.

<span id="editable-text-and-default-values"></span>The user changes some properties too, such as the text of an entry. [Controlled Props](/guide/controlled-props) shows how your app keeps such a value or gives it a start.

<span id="updates-that-a-handler-must-commit"></span>[Advanced Elements](/guide/advanced-elements#when-props-and-handlers-run-around-a-commit) describes when handlers run around a commit, and how to commit an update before a handler returns.

## Child slots

<span id="content-that-scrolls"></span>Child slots that no property backs are props named after their GtkBuilder child type in camelCase, such as `start` and `end` on a header bar, `top` and `bottom` on a toolbar view, or `actionStart` for a notebook's `action-start` child.

## Layout

Containers place widgets, and the props of each widget say how it uses the space it gets. `GtkBox` puts its children in a row, or in a column with a vertical `orientation`:

<<< @/figures/guide/jsx-elements-layout.tsx [src/invite-panel.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-jsx-elements-layout-light.png" width="360" height="260" loading="lazy" alt="A window titled Team with an Invite someone heading, a wide Email address entry beside an Add button, and a Send Invites button in the bottom right corner." />
    <img class="result-dark" src="/figures/guide-jsx-elements-layout-dark.png" width="360" height="260" loading="lazy" alt="A window titled Team with an Invite someone heading, a wide Email address entry beside an Add button, and a Send Invites button in the bottom right corner." />
    <figcaption>Captured from the <a href="#layout">layout sample</a> above.</figcaption>
</figure>

- `spacing` sets the gap between the children of a box, and the `margin…` props the space around one widget.
- `hexpand` and `vexpand` give a widget the space that is left over.
- `halign` and `valign` place a widget in its space. By default it fills the space.

GTK's [widget gallery](https://docs.gtk.org/gtk4/visual_index.html#containers) shows the other containers. [Adaptive Layouts](/guide/adaptive-layouts) changes a layout with the size of the window.

## Names for screen readers

A screen reader announces a widget by its text, and a button that shows only an icon by its `tooltipText`. Give a widget with neither, such as a slider or an entry, an `accessibleLabel`:

```tsx
import { GtkAdjustment, GtkBox, GtkButton, GtkScale } from "@gtkx/jsx/gtk";

export const VolumeControl = () => (
    <GtkBox spacing={6}>
        <GtkButton
            iconName="audio-volume-muted-symbolic"
            tooltipText="Mute"
        />
        <GtkScale
            hexpand
            accessibleLabel="Volume"
            adjustment={
                <GtkAdjustment
                    upper={100}
                    stepIncrement={1}
                    pageIncrement={10}
                />
            }
        />
    </GtkBox>
);
```

Every widget takes the other [`accessible…` props](/reference/@gtkx/react/index/type-aliases/AccessibleProps) too, such as `accessibleDescription` for a longer explanation. [Tests](/guide/testing#finding-widgets) find widgets by the same names.

## Event controllers

A widget handles input that none of its signals reports, such as a click, a drag or a scroll on a `GtkDrawingArea`, through event controller elements in its `controllers` prop. This canvas adds a dot where it is clicked and zooms when it is scrolled:

<<< @/figures/guide/jsx-elements-canvas.tsx [src/canvas.tsx]

[`Gtk.EventController`](https://docs.gtk.org/gtk4/class.EventController.html) lists the controllers, and GTK's [input handling](https://docs.gtk.org/gtk4/input-handling.html) overview describes how an event travels through the widget tree. <span id="handling-another-component-s-keys"></span><span id="resizing-and-moving-by-drag"></span><span id="drag-and-drop"></span>[Input and Drag and Drop](/guide/input) covers keys that another component handles, resizing by drag, and drag and drop.

## Refs

Refs expose the corresponding GI instance for imperative APIs. Create objects and place children with JSX rather than through refs, so GTKX manages their lifetime.

Some values have no prop, because the widget takes them only through a method, such as the document that a `WebKitWebView` shows through `loadHtml`. Keep the instance in state with a [callback ref](https://react.dev/reference/react-dom/components/common#ref-callback), and call the method in an effect that depends on it:

```tsx
import type * as WebKit from "@gtkx/gi/webkit";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { useEffect, useState } from "react";

export const MessageBody = ({ html }: { html: string }) => {
    const [view, setView] = useState<WebKit.WebView | null>(null);

    useEffect(() => {
        view?.loadHtml(html, "about:blank");
    }, [view, html]);

    return <WebKitWebView ref={setView} vexpand />;
};
```

The effect then runs again when React replaces the view, for example after its `key` changes. With a ref object it would not, and the new view would stay blank.

## Child objects

Some containers keep an object for each child, which holds the child's position or its page properties. Wrap the child in that object's element.

<span id="text-views-and-editors"></span><span id="text-tags"></span><span id="widgets-over-text"></span>A text buffer takes text and styled ranges as children, which [Text Editing](/guide/text-editing) covers.

### Grid cells

Wrap each child of the grid in `GtkGridLayoutChild` and give it the cell's `column` and `row`, plus `columnSpan` or `rowSpan` to cover several cells:

<<< @/figures/guide/components-grid.tsx [src/name-grid.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-grid-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <img class="result-dark" src="/figures/guide-components-grid-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <figcaption>Captured from the <a href="#grid-cells">grid sample</a> above.</figcaption>
</figure>

Other layout managers' child objects work the same way, such as `GtkFixedLayoutChild` for a widget's `transform` inside a `GtkFixed`, which [Animations](/guide/animations#moving-widgets) animates.

### Stack pages

`GtkStack`, `AdwViewStack` and `GtkNotebook` keep a page object for each child, which holds the child's name, title and icon, or its tab label. Wrap each child in the matching page element, `GtkStackPage`, `AdwViewStackPage` or `GtkNotebookPage`, and set those properties on it:

<<< @/figures/guide/components-stack.tsx [src/editor.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-stack-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <img class="result-dark" src="/figures/guide-components-stack-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <figcaption>Captured from the sample above. The switcher takes its buttons from the page titles.</figcaption>
</figure>

To switch pages from state instead, set `visibleChildName` to a page's `name`, as the tutorial's [Markdown preview](/tutorial/the-markdown-preview#switch-between-editor-and-preview) does. For a few peer sections with a view switcher in the header bar, the [tab navigator](/guide/navigation#tab-navigator) renders the `AdwViewStack` for you.

## Element reference

<span id="generating-element-reference-docs"></span><span id="unknown-props"></span><span id="required-props"></span><span id="member-names"></span>The generated element reference shows the exact props, slots, and signals for each configured library. [`gtkx docs`](/guide/cli#gtkx-docs) writes it for the libraries and elements of your project.

<span id="objects-a-parent-owns"></span><span id="custom-props"></span><span id="advanced-customizing-elements"></span><span id="props-that-take-an-element"></span><span id="behaviors-from-a-component-library"></span><span id="layer-shell-windows"></span>[Advanced Elements](/guide/advanced-elements) covers objects that a parent creates itself and props of your own.
