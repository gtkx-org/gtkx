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
- Removing a prop gives its property the default the property declares.

Handlers don't report what GTKX writes for you. Writing a prop doesn't call that property's `onNotifyX` handler, and signal handlers such as `onChanged`, `onRowSelected` or `onClosePage` stay quiet while a commit changes props or children.

<span id="editable-text-and-default-values"></span>The user changes some properties too, such as the text of an entry. [Controlled Props](/guide/controlled-props) shows how your app keeps such a value or gives it a start.

<span id="updates-that-a-handler-must-commit"></span>[Advanced Elements](/guide/advanced-elements#when-props-and-handlers-run-around-a-commit) describes when handlers run around a commit, and how to commit an update before a handler returns.

## Child slots

- An element that shows one child, such as `GtkScrolledWindow`, takes one: wrap several in a `GtkBox`.
- Child slots that no property backs are props named after their GtkBuilder child type in camelCase, such as `start` and `end` on a header bar, `top` and `bottom` on a toolbar view, or `actionStart` for a notebook's `action-start` child.

<span id="content-that-scrolls"></span>If pictures disappear from a page that scrolls, see [Troubleshooting](/guide/troubleshooting#a-picture-in-a-list-or-a-scrolled-page-has-no-height).

## Event controllers

A widget handles input that none of its signals reports, such as a click, a drag or a scroll on a `GtkDrawingArea`, through event controller elements in its `controllers` prop. This canvas adds a dot where it is clicked and zooms when it is scrolled:

<<< @/figures/guide/jsx-elements-canvas.tsx [src/canvas.tsx]

GTK's [input handling](https://docs.gtk.org/gtk4/input-handling.html) overview lists the controllers and describes how an event travels through the widget tree. <span id="handling-another-component-s-keys"></span><span id="resizing-and-moving-by-drag"></span><span id="drag-and-drop"></span>[Input and Drag and Drop](/guide/input) covers keys that another component handles, resizing by drag, and drag and drop.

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

<span id="generating-element-reference-docs"></span><span id="unknown-props"></span><span id="required-props"></span><span id="member-names"></span>The generated element reference shows the exact props, slots, and signals for each configured library. [`gtkx docs`](/guide/cli#gtkx-docs) writes reference pages for the project's generated elements to `docs/reference`:

```bash
gtkx docs
```

The pages describe the project's configured libraries and element props. Rerun the command after changing the libraries or `elements.config`.

<span id="objects-a-parent-owns"></span><span id="custom-props"></span><span id="advanced-customizing-elements"></span><span id="props-that-take-an-element"></span><span id="behaviors-from-a-component-library"></span><span id="layer-shell-windows"></span>[Advanced Elements](/guide/advanced-elements) covers objects that a parent creates itself and props of your own.
