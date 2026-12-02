---
title: "JSX Elements"
description: "How GTKX JSX elements map props, signals, notifications, child slots and refs to the native API."
---

# JSX Elements

Codegen generates a JSX element for each GObject class in the configured libraries, named after its GLib type, such as `<GtkButton>` or `<AdwHeaderBar>`. This page describes how element props map to the native API. [Components](/guide/components) covers the higher-level components built on them.

## The JSX prop model

Generated elements follow the native API with GTKX naming conventions. This header bar toggles a search entry:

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
                            onNotifyActive={(active) => setSearching(active)}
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
- Elements that show one child, such as `GtkScrolledWindow`, `AdwClamp`, window content or `AdwToolbarView` content, show the last one passed. Development builds warn when such an element holds more than one visible child; wrap them in a `GtkBox`.
- Child slots that no property backs are props named after their GtkBuilder child type in camelCase, such as `start` and `end` on a header bar, `top` and `bottom` on a toolbar view, or `actionStart` for a notebook's `action-start` child.
- `GtkHeaderBar`, `AdwHeaderBar` and `GtkActionBar` pack their `children` at the start, and `AdwActionRow` and `AdwEntryRow` add theirs as suffixes, as GtkBuilder does with an untyped `<child>`. Their `children` fill the same box as `start` or `suffix`: each prop keeps its own order, but the order of one prop's widgets relative to the other's is not defined, so pass widgets whose order matters through only one of them.
- Refs expose the corresponding GI instance for imperative APIs.

A `text` prop on an editable widget, such as `GtkEntry`, on an entry buffer or on a text buffer is written only when it differs from the widget's current text. The editable, the entry whose `buffer` prop holds the entry buffer, or the text buffer keeps its cursor and selection across that write, moved back within the new text when it is shorter, so a handler can uppercase or filter what the user types. Under [`future.v3ControlledRestore`](/guide/configuration-and-codegen#future-flags), the props listed there, such as `text` on an editable widget or `active` on a check button, return to their rendered value after each change the user makes unless a handler renders the new value. Development builds warn when such a prop has no handler that reports the user's change, or switches between given and left out while the element is mounted.

Each of those props has a `default*` counterpart, such as `defaultText` or `defaultActive`, for a starting value the user then changes freely, as `defaultValue` and `defaultChecked` work in React DOM. GTKX writes it when it creates the element, once its children and object props are in place, and ignores later changes to it; give the element a new `key` to start over with another value. It works with or without the flag. Pass either the prop or its default: when both are given, the prop wins and development builds warn.

```tsx
<GtkEntry defaultText="Untitled" onActivate={(entry) => rename(entry.getText())} />
```

Handlers don't report what GTKX writes for you. Writing a prop doesn't call that property's `onNotifyX` handler, and signal handlers such as `onChanged`, `onRowSelected` or `onClosePage` stay quiet while a commit changes props or children.

Properties the widget changes in reaction still notify. When adding or removing children changes a property, such as the selected page after the selected tab is removed, its `onNotifyX` handler runs once the commit and its layout effects have finished, with the value at that point. The handler doesn't run when:

- The commit writes that property itself, as a controlled `visibleChildName` does.
- The property ends at the value its prop asks for, as a `GtkDropDown`'s `selected={0}` does once its model is placed.
- The property ends at the value it had before the children changed.

A prop the element does not have, such as a typo, a C-style name like `margin_top` or a prop from another toolkit, throws an error that names the element and, where it can, the closest prop it does have.

Create objects and place children with JSX rather than through refs, so GTKX manages their lifetime. The [generated element reference](/guide/configuration-and-codegen#generating-element-reference-docs) shows the exact props, slots, and signals for each configured library.

### Objects a parent owns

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

The element's ref receives the parent's instance. Removing a prop from the element restores that property's default, as on any element. Removing the element, or unmounting the parent, disconnects its handlers and leaves the object to the parent with the values the element set, as a GtkBuilder `internal-child` does. Objects that JSX created for the element's props belong to React rather than to the parent, so they go with their elements: the property that held one is cleared, as when the element stops passing that prop.

The object already exists, so passing a construct-only prop throws, and so does an element of a class the property does not hold. The element reference describes which props take a parent-owned object.

### Member names

Native methods keep their generated camelCase names, even when a name overlaps a GTKX signal or property helper. For example, `Gio.Socket.connect` connects the socket; use `GObject.signalConnect` to connect one of its signals. When a method has the same name as a property, read and write the property with `GObject.getProperty` and `GObject.setProperty` from `@gtkx/gi/gobject`. Both take the camelCase property name and type the value from the object's properties.
