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
- Object properties that accept elements can be expressed as JSX, with GTKX managing their lifetime. This includes construct-only ones, such as `userContentManager={<WebKitUserContentManager onScriptMessageReceived={...} />}` on a `WebKitWebView`: GTKX builds the prop's element first and passes its object when it constructs the parent, so the element must stay the same while the parent is mounted.

Handlers don't report what GTKX writes for you. Writing a prop doesn't call that property's `onNotifyX` handler, and signal handlers such as `onChanged`, `onRowSelected` or `onClosePage` stay quiet while a commit changes props or children.

Properties the widget changes in reaction still notify. When adding or removing children changes a property, such as the selected page after the selected tab is removed, its `onNotifyX` handler runs once the commit and its layout effects have finished, with the value at that point. The handler doesn't run when the commit writes that property itself, as a controlled `visibleChildName` does, when the property ends at the value its prop asks for, as a `GtkDropDown`'s `selected={0}` does once its model is placed, or when it ends at the value it had before the children changed.

## Child slots

- Elements that show one child, such as `GtkScrolledWindow`, `AdwClamp`, window content or `AdwToolbarView` content, show the last one passed. Development builds warn when such an element holds more than one visible child; wrap them in a `GtkBox`.
- Child slots that no property backs are props named after their GtkBuilder child type in camelCase, such as `start` and `end` on a header bar, `top` and `bottom` on a toolbar view, or `actionStart` for a notebook's `action-start` child.
- `GtkHeaderBar`, `AdwHeaderBar` and `GtkActionBar` pack their `children` at the start, and `AdwActionRow` and `AdwEntryRow` add theirs as suffixes, as GtkBuilder does with an untyped `<child>`. Pass widgets whose order matters through only one of `children` and `start` or `suffix`.

## Refs

Refs expose the corresponding GI instance for imperative APIs. Create objects and place children with JSX rather than through refs, so GTKX manages their lifetime.

## Editable text and default values

A `text` prop on an editable widget, such as `GtkEntry`, on an entry buffer or on a text buffer is written only when it differs from the widget's current text. The editable, the entry whose `buffer` prop holds the entry buffer, or the text buffer keeps its cursor and selection across that write, moved back within the new text when it is shorter, so a handler can uppercase or filter what the user types. [Controlled Props](/guide/controlled-props) describes the future flag that keeps these props at their rendered value.

Each of those props has a `default*` counterpart, such as `defaultText` or `defaultActive`, for a starting value the user then changes freely, as `defaultValue` and `defaultChecked` work in React DOM. GTKX writes it when it creates the element, once its children and object props are in place, and ignores later changes to it; give the element a new `key` to start over with another value. It works with or without the flag. Pass either the prop or its default: when both are given, the prop wins and development builds warn.

```tsx
<GtkEntry defaultText="Untitled" onActivate={(entry) => rename(entry.getText())} />
```

## Unknown props

A prop the element does not have, such as a typo, a C-style name like `margin_top` or a prop from another toolkit, throws an error that names the element and, where it can, the closest prop it does have.

## Objects a parent owns

Some parents create an object themselves and keep it for their whole lifetime, such as an application's style manager or a source view's completion. The read-only property that holds it accepts an element of its class. GTKX adopts the parent's instance instead of constructing one, applies the element's props and handlers to it once React commits the element, and updates them on each render:

```tsx
import * as Adw from "@gtkx/gi/adw";
import { AdwApplication, AdwApplicationWindow, AdwStyleManager } from "@gtkx/jsx/adw";

export const App = ({ dark }: { dark: boolean }) => (
    <AdwApplication
        styleManager={
            <AdwStyleManager
                colorScheme={dark ? Adw.ColorScheme.FORCE_DARK : Adw.ColorScheme.DEFAULT}
            />
        }
    >
        <AdwApplicationWindow title="Notes" />
    </AdwApplication>
);
```

The element's ref receives the parent's instance. Removing the element, or unmounting the parent, disconnects its handlers and leaves the object to the parent with the values the element set, as a GtkBuilder `internal-child` does. Objects that JSX created for the element's props belong to React rather than to the parent, so they go with their elements: the property that held one is cleared, as when the element stops passing that prop.

The object already exists, so passing a construct-only prop throws, and so does an element of a class the property does not hold. The [element reference](#element-reference) describes which props take a parent-owned object.

## Child objects

Some containers keep an object for each child, which holds the child's position or page properties. Wrap the child in that object's element.

### Grid cells

Wrap each child of the grid in `GtkGridLayoutChild` and give it the cell's `column` and `row`, plus `columnSpan` or `rowSpan` to cover several cells:

<<< @/figures/guide/components-grid.tsx [src/name-grid.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-grid-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <img class="result-dark" src="/figures/guide-components-grid-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <figcaption>Captured from the <a href="#grid-cells">grid sample</a> above.</figcaption>
</figure>

A child without the wrapper sits in the first cell. Other layout managers' child objects work the same way, such as `GtkFixedLayoutChild` for a widget's `transform` inside a `GtkFixed`, which [Animations](/guide/animations#moving-widgets) animates.

### Stack pages

`GtkStack`, `AdwViewStack` and `GtkNotebook` keep a page object for each child, which holds the child's name, title and icon, or its tab label. Wrap each child in the matching page element, `GtkStackPage`, `AdwViewStackPage` or `GtkNotebookPage`, and set those properties on it:

<<< @/figures/guide/components-stack.tsx [src/editor.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-stack-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <img class="result-dark" src="/figures/guide-components-stack-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <figcaption>Captured from the sample above. The switcher takes its buttons from the page titles.</figcaption>
</figure>

To switch pages from state instead, set `visibleChildName` to a page's `name`, as the tutorial's [Markdown preview](/tutorial/the-markdown-preview#switch-between-editor-and-preview) does. For a few peer sections with a view switcher in the header bar, the [tab navigator](/guide/navigation#tab-navigator) renders the `AdwViewStack` for you.

A notebook tab can show any widget, such as a label with a close button: pass it to the page's `tab` prop instead of setting `tabLabel`.

## Member names

Native methods keep their generated camelCase names, even when a name overlaps a GTKX signal or property helper. For example, `Gio.Socket.connect` connects the socket; use `GObject.signalConnect` to connect one of its signals. When a method has the same name as a property, read and write the property with `GObject.getProperty` and `GObject.setProperty` from `@gtkx/gi/gobject`. Both take the camelCase property name and type the value from the object's properties.

## Element reference

<span id="generating-element-reference-docs"></span>The generated element reference shows the exact props, slots, and signals for each configured library. `gtkx docs` writes reference pages for the project's generated elements to `docs/reference`:

```bash
gtkx docs
```

[`--out`](/guide/cli#gtkx-docs) chooses another directory and [`--base-path`](/guide/cli#gtkx-docs) the URL root of the links between pages. The pages describe the project's configured libraries and element props, including props imported through `elements.config`. Rerun the command after changing those inputs.

## Custom props

<span id="advanced-customizing-elements"></span>Use element behaviors when a native API needs custom prop handling or child placement. Export a `defineElements` map from a module, keyed by GLib type name, and register it through `elements.behaviors`:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    elements: { behaviors: "./src/elements.ts" },
});
```

Wrap each behavior with `defineBehavior` from `@gtkx/react/config`, supplying its GI class as the type argument. A behavior on a type also covers its subclasses, and it runs before the built-in behaviors. A behavior's `update` returns the names of the props it handles; any other prop must be a native property of the element. The [ElementBehavior reference](/reference/@gtkx/react/config/type-aliases/ElementBehavior) describes the hooks.

To add a prop, declare it on the props interface of the namespace module that owns the type. This module adds `cursorName` to every widget:

```ts [src/elements.ts]
import type * as Gtk from "@gtkx/gi/gtk";
import { defineBehavior, defineElements } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkWidgetProps {
        cursorName?: string;
    }
}

const cursor = defineBehavior<Gtk.Widget>({
    update: (widget, prev, next) => {
        const name = next.cursorName;
        if (name !== prev.cursorName) {
            widget.setCursorFromName(typeof name === "string" ? name : null);
        }
        return ["cursorName"];
    },
});

export default defineElements({
    GtkWidget: { behaviors: [cursor] },
});
```

Any element of a `GtkWidget` subclass then accepts it, as in `<GtkButton label="Open" cursorName="pointer" />`. The `declare module` block must sit in a file with a top-level `import` or `export`; without one, it replaces `@gtkx/jsx/gtk` instead of extending it. Keep application effects and higher-level behavior in React components.
