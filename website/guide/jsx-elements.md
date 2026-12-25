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
- Signals use handler props, such as `onClicked`. GTKX passes the emitting object after the signal arguments. A handler prop can run before the signal's default handler; [Connecting a signal](/guide/native-state#connecting-a-signal) says when, and how to run code after it.
- Property notifications use `onNotifyX`, receiving the new value and the emitting object.
- Object properties that accept elements can be expressed as JSX, with GTKX managing their lifetime. This includes construct-only ones, such as `userContentManager={<WebKitUserContentManager onScriptMessageReceived={...} />}` on a `WebKitWebView`: GTKX builds the prop's element first and passes its object when it constructs the parent, so the element must stay the same while the parent is mounted.
- Changing a construct-only prop throws, because GTK accepts it only while it builds the object. Give the element a `key` that changes with the prop, and React builds a new one. An element with no property that can change after construction, such as `GdkCursor`, `GFileIcon` or `GtkStringList`, does this itself, so `cursor={<GdkCursor name={busy ? "wait" : "default"} />}` follows state, and so does a `GEmblemedIcon` whose `gicon` is such an element.
- A prop counts as changed only when its content changes. GTKX compares an object with its type's `equal` method where it has one, as `Gio.File`, `GLib.DateTime` and `Gio.Icon` do, and by identity otherwise. A `GtkCalendar` rendered with an equal `date` therefore stays on the month the user moved to, unless [`v3ControlledRestore`](/guide/controlled-props) restores its date, and `<GFileIcon file={Gio.File.newForPath(path)} />` builds a new icon only when `path` changes.
- Removing a prop gives its property the default the property declares, `null` included, so an image loses its `paintable` and a widget its `name`. A class that sets another value than it declares gets the declared one back: an `AdwActionRow` whose `focusable` is removed is no longer focusable. GTKX also turns off the property that GTK turned on with it, such as `hexpandSet` for `hexpand`, so the widget expands with its children again. A property keeps its last value instead of a `null` default when its setter refuses null, such as an alert dialog's `defaultResponse`, or when its class fills it with an object of its own, such as a scale's `adjustment`, a text view's `buffer` or a box's `layoutManager`. Some props keep theirs because the library cannot unset them, such as a combo box's `idColumn`, a window's `startupId`, a string filter's `expression` or a `VteTerminal`'s `pty`. Setting one of these to `null` keeps the last value too, and the reference of each says so.

Handlers don't report what GTKX writes for you. Writing a prop doesn't call that property's `onNotifyX` handler, and signal handlers such as `onChanged`, `onRowSelected` or `onClosePage` stay quiet while a commit changes props or children.

Properties the widget changes in reaction still notify. When adding or removing children changes a property, such as the selected page after the selected tab is removed, its `onNotifyX` handler runs once the commit and its layout effects have finished, with the value at that point. It doesn't run when the property ends at the value the commit wrote, the value its prop asks for, or the value it had before the children changed.

A widget that a commit adds to a shown window gets its `onRealize` and `onMap`, like any signal that adding it makes it emit, at that point too, so its refs and layout effects are ready, as on the window's first render. A handler that returns a value to GTK, such as `onCreateContext`, still runs at once, and so do the handlers of other objects, such as a list item factory's `onSetup` and `onBind`.

When React removes a widget, its `onUnmap` and `onUnrealize` run while GTK takes it out of its parent, and a window that React removes runs its own while it closes. The widgets in an Adwaita dialog stay in it while it fades out, so they run theirs once it has closed, and no other handler until then. Release what `onRealize` created in `onUnrealize`, not in `onDestroy`: GTK emits `destroy` only when the object is disposed, which happens once JavaScript no longer holds it.

### Updates that a handler must commit

When a handler sets state, React commits it only after the handler has returned. That is too late when the code that emitted the signal needs the result. WebKit, for example, asks where to save a download soon after it announces the download, and a component that answers must be mounted by then. [`flushSync`](/reference/@gtkx/react/index/functions/flushSync) commits the update before it returns:

<<< @/figures/guide/jsx-elements-downloads.tsx [src/downloads.tsx]

With a plain `setDownloads`, WebKit usually finds no `decide-destination` handler and saves the file to the Downloads folder without asking. GTK reads the `icon` of a drag source just as early, as soon as `onDragBegin` returns. [Synchronous native callbacks](/guide/modals-and-portals#synchronous-native-callbacks) shows a handler that returns an object React rendered.

## Child slots

- Elements that show one child, such as `GtkScrolledWindow`, `AdwClamp`, window content, `AdwToolbarView` content or a [page or layout child element](#child-objects), show the last one passed, or nothing when that one is hidden. Development builds warn when such an element holds a visible child before the last one; wrap them in a `GtkBox`.
- A child takes the place of a prop that shows something else there: a button shows its child instead of its `label` or `iconName`, and a `GtkMenuButton` opens a `GtkPopover` child instead of its `menuModel`. The prop's value returns when the child leaves.
- Child slots that no property backs are props named after their GtkBuilder child type in camelCase, such as `start` and `end` on a header bar, `top` and `bottom` on a toolbar view, or `actionStart` for a notebook's `action-start` child.
- Some slots show their children in the reverse of the JSX order, because GTK and libadwaita place each child before the ones added earlier: the `end` of a header or action bar, a navigator's `headerEnd`, the `prefix` of an `AdwActionRow` or `AdwEntryRow`, and the `suffix` of an `AdwExpanderRow`. The first child you write there is the last one shown.
- A child that no slot of its parent takes throws an error that suggests the props showing a widget of its type, such as `startChild` and `endChild` on a `GtkPaned`. Props that only refer to a widget shown elsewhere, such as `mnemonicWidget` or `focusWidget`, are never suggested.
- A `GtkFlowBoxChild` works only as the child of a `GtkFlowBox`, and its element throws anywhere else.
- Windows and Adwaita dialogs are never children of another widget. Their components present them wherever you render them, and a window's or dialog's type name given to `createElement` inside a widget throws.
- A `GtkShortcutsWindow` takes only `GtkShortcutsSection` children, a section places its `GtkShortcutsGroup` children in its pages, and a group places its `GtkShortcutsShortcut` children under its title. GTK can only add each of these after the others, so removing or moving one, or adding one before another, throws; give the window a key that changes with its content instead.

### Content that scrolls

A `GtkScrolledWindow` puts a child that cannot scroll by itself, such as a `GtkBox`, in a `GtkViewport`. Once the content is taller than the window, that viewport gives the content its minimum height. A `GtkPicture` has none, so the pictures of a long page disappear. Render the viewport yourself, with the policy that gives the content its natural height:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { GtkScrolledWindow, GtkViewport } from "@gtkx/jsx/gtk";
import type { ReactNode } from "react";

export const Page = ({ children }: { children: ReactNode }) => (
    <GtkScrolledWindow>
        <GtkViewport vscrollPolicy={Gtk.ScrollablePolicy.NATURAL}>
            {children}
        </GtkViewport>
    </GtkScrolledWindow>
);
```

## Event controllers

A widget handles input that none of its signals reports, such as a click, a drag or a scroll on a `GtkDrawingArea`, through event controller elements in its `controllers` prop. This canvas adds a dot where it is clicked and zooms when it is scrolled:

<<< @/figures/guide/jsx-elements-canvas.tsx [src/canvas.tsx]

GTK's [input handling](https://docs.gtk.org/gtk4/input-handling.html) overview lists the controllers and describes how an event travels through the widget tree. The documentation of the `controllers` prop, shown by your editor, says which of a widget's controllers handles an event first.

### Handling another component's keys

The `controllers` prop belongs to the component that renders the widget. Another component can still handle the widget's keys and keep its own state: pass it in `controllers`, and let it return the controller together with a [portal](/guide/modals-and-portals#createportal) for the widgets it shows. These completions take Down and Tab before the entry does:

<<< @/figures/guide/jsx-elements-completions.tsx [src/tag-entry.tsx]

If the component that renders the widget takes no `controllers`, portal the controller to `rootElement`, add it in an effect with the widget's `addController`, and remove it in the cleanup with `removeController`. For an action group, do the same with `insertActionGroup`.

### Resizing and moving by drag

A `GtkGestureDrag` measures its offset inside its own widget. When that widget moves with the drag, the offset leaves out the distance it has already moved. Add the offset to the size or position that GTK last gave the widget, not to the one at the start of the drag, or the widget lags behind the pointer and shakes. This handle resizes a column, by dragging it or with the arrow keys:

<<< @/figures/guide/jsx-elements-resize.tsx [src/resizable-column.tsx]

To move a widget inside a `GtkFixed`, add the offset to the position that the widget's `computeBounds` returns for the `GtkFixed`.

The handle is a `GtkImage` because Tab skips a `GtkBox` and an `AdwBin`, even with `focusable` set: both pass the keyboard focus only to their children. Build a control that takes the focus itself on another widget, such as a `GtkDrawingArea`, or a `GtkOverlay` around its content.

### Drag and drop

A `GtkDragSource` in a widget's `controllers` makes the widget draggable, and its `onPrepare` handler returns the content to drag. A `GtkDropTarget` accepts the types it lists, and its `onDrop` handler reads the dropped value and the drop position. Each row of this list is both, so the user can reorder the rows. The drag carries an object of a [registered class](/guide/subclassing#register-a-class) that holds the task's ID:

<<< @/figures/guide/jsx-elements-drag-and-drop.tsx [src/sortable-tasks.tsx]

Drag a type of your own for anything that is not text. GTK gives a drop to the innermost widget that accepts its type, and every text field accepts strings. If the rows dragged the ID as a string, a drop on a text field inside a row would insert the ID there, and the row's `onDrop` would never run. Under [`v3SignalHandlerArguments`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3signalhandlerarguments), `onDrop` receives the object itself instead of a value that holds it.

An `onMotion` handler must return the action that the target accepts at that position, such as `Gdk.DragAction.MOVE`. A handler that returns nothing refuses the drop, so `onDrop` never runs. To highlight a target under a drag, give it a [`style`](/guide/css) for `&:drop(active)` instead.

When a draggable widget sits inside another one, such as a card in a draggable column, the system's GTK starts both drags from one press. The target receives the content of the outer one, so dragging the card moves its column. [Glitter](/guide/configuration-and-codegen#gtk-from-glitter) starts only the inner drag. Without it, the inner source must claim the press:

```tsx
<GtkDragSource
    onPrepare={(_x, _y, source) => {
        source.setState(Gtk.EventSequenceState.CLAIMED);
        return Gdk.ContentProvider.newForValue(card);
    }}
/>
```

A header bar moves the window when it is dragged, and there `onPrepare` is too late for a quick drag, with Glitter too. Claim the press in `onUpdate` instead, once the widget's `dragCheckThreshold` says that the pointer has moved far enough to drag.

A target for files dragged from a file manager lists `Gdk.FileList`. [Passing a GValue](/guide/calling-native-apis#passing-a-gvalue) covers dragging content whose type GTKX cannot infer, [Testing](/guide/testing#sliders-and-drag-and-drop) covers `dragAndDrop`, and GTK's [drag-and-drop overview](https://docs.gtk.org/gtk4/drag-and-drop.html) covers drag icons and actions.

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

GTKX does not support a ref on a [`<Fragment>`](https://react.dev/reference/react/Fragment), and throws when React attaches one. Put the ref on an element inside the Fragment, or on one around it.

## Editable text and default values

A `text` prop on an editable widget, such as `GtkEntry`, on an entry buffer or on a text buffer is written when its rendered value changes, unless the widget already holds that text. The editable, the entry whose `buffer` prop holds the entry buffer, or the text buffer keeps its cursor and selection on the characters around them across that write, so a handler can uppercase or format what the user types: a cursor after the text the write changes moves with the text that follows it. Cursor handlers such as `onNotifyCursorPosition` run only when the write moves the cursor, with where it ends. In a text buffer, one undo takes back an edit together with the text a handler rendered for it, and text rendered for any other reason, such as another document, clears the undo history. A cursor where a write inserts text stays before that text; to put it after the text, call `selectRegion` on the editable or `placeCursor` on the buffer in a layout effect. Cursor positions count characters, not the units that index a JavaScript string: see [Text offsets and string lengths](/guide/calling-native-apis#text-offsets-and-string-lengths).

A handler that refuses what the user typed, such as a letter in a field for digits, renders the same value as before, so GTKX writes nothing and the letter stays. In a text buffer, an undo can also bring it back later. To filter text, turn on the `v3ControlledRestore` flag, which keeps these props at their rendered value, as [Controlled Props](/guide/controlled-props) describes. Undoing a refused letter in a text buffer then changes nothing on screen.

Each of those props has a `default*` counterpart, such as `defaultText` or `defaultActive`, for a starting value the user then changes freely, as `defaultValue` and `defaultChecked` work in React DOM.

```tsx
<GtkEntry defaultText="Untitled" onActivate={(entry) => rename(entry.getText())} />
```

### Text views and editors

A `GtkTextView` shows the text of a `GtkTextBuffer`. Choose how to give the buffer its text by who changes it:

| Text                                                  | Owned by         | Use it for                                                                          |
| ----------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `text` on `<GtkTextBuffer>`                           | Your app's state | A short text that a handler formats or checks, or that your app also replaces       |
| [Children](#text-tags) of `<GtkTextBuffer>`           | Your app's state | Text to display with styles, images or widgets, or a short field with styled ranges |
| `defaultText` on `<GtkTextBuffer>`                    | The buffer       | An editor whose text only the user changes                                          |
| The view's `buffer`, set to a buffer your app creates | The buffer       | An editor whose text your code also changes, or a buffer that several views show    |

With `text` or children, an editable view copies the whole text into state on each keystroke, and React renders all of it again. Start an editor from a buffer your app creates instead, and change its text with the buffer's methods:

<<< @/figures/guide/jsx-elements-editor.tsx [src/components/editor.tsx]

- `beginUserAction` and `endUserAction` make the changes between them one undo step.
- `useProperty` follows the buffer's properties, such as `hasSelection` or `canUndo`. To run code after each edit, such as an autosave, connect to the buffer's `changed` signal with [`useSignal`](/guide/native-state#connecting-a-signal), or with `onChanged` on a buffer element.
- `setText` replaces the whole text, as when the user opens another document, and clears the undo history. With `defaultText`, give the buffer element a new `key` instead.
- GTK's undo history leaves out images and child anchors, so GTKX clears it when you render one. Insert one yourself between `beginIrreversibleAction` and `endIrreversibleAction`, which clear it too. Otherwise, a later undo can delete the wrong characters.

For a `GtkSourceView`, create a `GtkSource.Buffer` in the same way.

## Unknown props

A prop the element does not have, such as a typo, a C-style name like `margin_top`, a prop from another toolkit or a handler for a signal or property it lacks, throws an error that names the element and, where it can, the closest prop it does have. A value that React renders nothing for, such as `null`, `false` or an empty array, is ignored instead.

An element also throws for a prop its library does not support, such as `titlebar` or `child` on `AdwWindow` and `AdwApplicationWindow`, where libadwaita aborts the process, or `child` on `GtkComboBox`, where GTK logs criticals; their props types leave these out. Pass an Adwaita window's content as `content` or as its children. A widget that builds its own content, such as `GtkEmojiChooser` or `GtkPopoverMenu`, takes no children, and its props type leaves `children` out as well.

## Required props

The props type of an element requires each prop its object must be constructed with, such as `swipeable` on `AdwSwipeTracker`, `baseStream` on `GDataInputStream` or `target` on an `AdwTimedAnimation`. Where any one of several props will do, such as `name` or `names` on `GThemedIcon`, the types keep each optional and the element throws when all are missing.

An object that only its library creates, such as `GtkDragIcon` or `GtkStyleContext`, has no JSX element. Rendering its type name anyway throws, with an error that says where the object comes from.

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

The element's ref receives the parent's instance, and its children are placed in that instance as in any other element. Removing the element, or unmounting the parent, disconnects its handlers and leaves the object to the parent with the values the element set, as a GtkBuilder `internal-child` does. Objects that JSX created for the element's props and children belong to React rather than to the parent, so they go with their elements: the property that held one is cleared, as when the element stops passing that prop, and a child is removed from the instance.

The object already exists, so passing a construct-only prop throws, and so does an element of a class the property does not hold. The [element reference](#element-reference) describes which props take a parent-owned object.

A read-only property that a constructor fills, such as the `play` of a `GstPlaySignalAdapter`, holds an object the caller passes rather than one the parent creates, so the element has no prop for it. Declare the prop and construct the object with it in a `create` [element behavior](#custom-props), which receives the instance or the object of the element passed to the prop.

## Child objects

Some containers keep an object for each child, which holds the child's position, its page properties or its text style. Wrap the child in that object's element.

### Grid cells

Wrap each child of the grid in `GtkGridLayoutChild` and give it the cell's `column` and `row`, plus `columnSpan` or `rowSpan` to cover several cells:

<<< @/figures/guide/components-grid.tsx [src/name-grid.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-grid-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <img class="result-dark" src="/figures/guide-components-grid-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <figcaption>Captured from the <a href="#grid-cells">grid sample</a> above.</figcaption>
</figure>

Other layout managers' child objects work the same way, such as `GtkFixedLayoutChild` for a widget's `transform` inside a `GtkFixed`, which [Animations](/guide/animations#moving-widgets) animates, or `GtkOverlayLayoutChild`, whose `position` places a widget of a `GtkOverlay` from both of their sizes. The element configures the object that the layout manager of the child's parent creates for it, so it works in any widget with that layout manager, such as a `GtkBox` given `layoutManager={<GtkGridLayout />}`, and for a layout child class registered with `registerClass`.

### Stack pages

`GtkStack`, `AdwViewStack` and `GtkNotebook` keep a page object for each child, which holds the child's name, title and icon, or its tab label. Wrap each child in the matching page element, `GtkStackPage`, `AdwViewStackPage` or `GtkNotebookPage`, and set those properties on it:

<<< @/figures/guide/components-stack.tsx [src/editor.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-stack-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <img class="result-dark" src="/figures/guide-components-stack-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <figcaption>Captured from the sample above. The switcher takes its buttons from the page titles.</figcaption>
</figure>

To switch pages from state instead, set `visibleChildName` to a page's `name`, as the tutorial's [Markdown preview](/tutorial/the-markdown-preview#switch-between-editor-and-preview) does. For a few peer sections with a view switcher in the header bar, the [tab navigator](/guide/navigation#tab-navigator) renders the `AdwViewStack` for you.

A page keeps its tab while a hidden [`<Activity>`](https://react.dev/reference/react/Activity) or a suspended [`<Suspense>`](https://react.dev/reference/react/Suspense) hides its content. Either can go around the page element or inside it.

### Text tags

A `GtkTextBuffer` takes its text as children. Wrap a range of that text in a `GtkTextTag` element to style the range with the tag's properties:

<<< @/figures/guide/jsx-elements-text-tags.tsx [src/shopping-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-jsx-elements-text-tags-light.png" width="360" height="200" loading="lazy" alt="A window titled GtkTextView with three lines: Call Ada in plain text, Buy brushes struck through, and Buy paint in bold." />
    <img class="result-dark" src="/figures/guide-jsx-elements-text-tags-dark.png" width="360" height="200" loading="lazy" alt="A window titled GtkTextView with three lines: Call Ada in plain text, Buy brushes struck through, and Buy paint in bold." />
    <figcaption>Captured from the <a href="#text-tags">text tag sample</a> above.</figcaption>
</figure>

When a text has many ranges of a few styles, as highlighted code does, give each style's elements the same `name`. Elements with the same name in a buffer share one native tag, which has the props of the last of them, so a new color for a style changes one tag:

```tsx
<GtkTextBuffer>
    {tokens.map(({ start, kind, text }) => (
        <GtkTextTag key={start} name={kind} foreground={colors[kind]}>
            {text}
        </GtkTextTag>
    ))}
</GtkTextBuffer>
```

GTK ranks a tag once for the whole buffer. GTKX ranks a tag inside another above it, so its style wins there.

In a short editable field, keep the text in state from the buffer's `onChanged` handler and render it split around each styled range, so the tags follow what the user types. A handler can also format the text: the buffer keeps its cursor and selection, as it does for a `text` prop, but the first text you give an empty buffer leaves the cursor after it. Pass `true` to `getText` so that it also returns text that an `invisible` tag hides, as this buffer does from `foldStart` on. Otherwise, the next keystroke deletes that text:

```tsx
<GtkTextBuffer onChanged={(buffer) => setText(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true))}>
    {text.slice(0, foldStart)}
    <GtkTextTag invisible>{text.slice(foldStart)}</GtkTextTag>
</GtkTextBuffer>
```

In an [editor](#text-views-and-editors), add the tags to the buffer's tag table and style ranges with its `applyTag` method instead.

### Widgets over text

A `GtkTextChildAnchor` element holds a widget between two characters of a buffer, and adds a character to its text. To show widgets over the text and leave the buffer as it is, pass them as the `overlay` of the `GtkTextView`. Wrap each one in a `GtkTextViewOverlayChild`, whose `position` returns its place in buffer coordinates:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { GtkCheckButton, GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";
import { GtkTextViewOverlayChild } from "@gtkx/react";

const startOfLine = (view: Gtk.TextView, line: number) =>
    view.getIterLocation(view.getBuffer().getIterAtLine(line)[1]);

const Note = ({ text, tasks }: { text: string; tasks: { line: number; title: string }[] }) => (
    <GtkTextView
        leftMargin={30}
        overlay={tasks.map(({ line, title }) => (
            <GtkTextViewOverlayChild key={title} position={(view) => ({ x: 0, y: startOfLine(view, line).y })}>
                <GtkCheckButton accessibleLabel={title} />
            </GtkTextViewOverlayChild>
        ))}
    >
        <GtkTextBuffer>{text}</GtkTextBuffer>
    </GtkTextView>
);
```

The widgets scroll with the text. GTKX calls `position` for each frame, so they also follow their line when text above it changes.

## Member names

Native methods keep their generated camelCase names, even when a name overlaps a GTKX signal or property helper. For example, `Gio.Socket.connect` connects the socket; use `GObject.signalConnect` to connect one of its signals. When a method has the same name as a property, read and write the property with `GObject.getProperty` and `GObject.setProperty` from `@gtkx/gi/gobject`. A property that a class inherits keeps its name instead, and the class's own method of that name is not available: `signalsLocation` on a `ModemManager.ModemLocation` is the property. When a class inherits a method with the same name as a method of an interface it implements, the inherited method keeps the name: call the interface's method through the interface's prototype, as in `Gio.ActionGroup.prototype.activateAction.call(applicationWindow, "save", null)`. [`future.v3InterfaceMethodPrecedence`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3interfacemethodprecedence) gives the name to the interface's method instead.

## Element reference

<span id="generating-element-reference-docs"></span>The generated element reference shows the exact props, slots, and signals for each configured library. [`gtkx docs`](/guide/cli#gtkx-docs) writes reference pages for the project's generated elements to `docs/reference`:

```bash
gtkx docs
```

The pages describe the project's configured libraries and element props, including props imported through `elements.config`. Rerun the command after changing those inputs.

## Custom props

<span id="advanced-customizing-elements"></span>Use element behaviors when a native API needs custom prop handling or child placement. Export a `defineElements` map from a module, keyed by GLib type name, and register it through `elements.behaviors`:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    elements: { behaviors: "./src/elements.ts" },
});
```

Wrap each behavior with `defineBehavior` from `@gtkx/react/config`, supplying its GI class and the element's props as type arguments. The [ElementBehavior reference](/reference/@gtkx/react/config/type-aliases/ElementBehavior) describes the hooks. Apply props in `update`; work that needs the whole commit in place, such as committing a GES timeline once its clips have moved, belongs in `committed`.

To add a prop, declare it on the props interface of the namespace module that owns the type. This module adds `cursorName` to every widget:

```ts [src/elements.ts]
import type * as Gtk from "@gtkx/gi/gtk";
import type { GtkWidgetProps } from "@gtkx/jsx/gtk";
import { defineBehavior, defineElements } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkWidgetProps {
        cursorName?: string;
    }
}

const cursor = defineBehavior<Gtk.Widget, GtkWidgetProps>({
    update: (widget, prev, next) => {
        if (next.cursorName !== prev.cursorName) {
            widget.setCursorFromName(next.cursorName ?? null);
        }
        return ["cursorName"];
    },
});

export default defineElements({
    GtkWidget: { behaviors: [cursor] },
});
```

Any element of a `GtkWidget` subclass then accepts it, as in `<GtkButton label="Open" cursorName="pointer" />`. The `declare module` block must sit in a file with a top-level `import` or `export`; without one, it replaces `@gtkx/jsx/gtk` instead of extending it. Keep application effects and higher-level behavior in React components.

### Props that take an element

An element passed to a custom prop goes to the `attach` hook of a behavior, with the name of the prop as `info.slot`, and never to `update`. Return anything other than `undefined` to claim it, and take it out again in `detach`. This behavior shows a `footer` below the text of a text view:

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
        if (slot !== "footer" || !(child instanceof Gtk.Widget)) return undefined;
        view.setGutter(Gtk.TextWindowType.BOTTOM, child);
        return true;
    },
    detach: (view) => view.setGutter(Gtk.TextWindowType.BOTTOM, null),
});

export default defineElements({ GtkTextView: { behaviors: [footer] } });
```

`<GtkTextView footer={isCounting && <GtkLabel label="12 words" />} />` then shows the label while `isCounting` is true. An element that no `attach` hook claims throws.

### Behaviors from a component library

A component library cannot register behaviors, because the apps that use it read only their own `elements.behaviors`. It exports the behaviors of the classes it registers beside its components, and each app includes them in its behaviors module with `mergeElementConfigs`:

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
    defineElements({ GtkWidget: { behaviors: [cursor] } }),
);
```

:::

Here `./plot.js` registers `Plot` as `ExamplePlot` and declares `PlotProps` with a `labels` prop, as [Rendering a registered class](/guide/subclassing#rendering-a-registered-class) shows, and the library's entry re-exports the map as `chartsElements`. The library's own tests load the same module when its `gtkx.config.ts` names it in `elements.behaviors`.

### Layer-shell windows

[gtk4-layer-shell](https://github.com/wmww/gtk4-layer-shell) turns a window into a panel, dock or overlay through functions such as `setLayer` and `setAnchor` rather than properties, so it adds no props to `GtkWindow`. An app that lists `Gtk4LayerShell-1.0` in `libraries` adds them with its own behavior. It initializes the window before GTK shows it, and sets all four anchors on every update, so that an edge a render leaves out is released:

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

A window rendered as `<GtkApplicationWindow layer={LayerShell.Layer.TOP} anchor={[TOP, LEFT, RIGHT]} exclusiveZone="auto">` then spans the top edge and reserves its height. gtk4-layer-shell must be loaded before GTK, which the bindings do for the libraries in [`libraries`](/reference/@gtkx/config/index/type-aliases/Config#libraries), in order: list `Gtk4LayerShell-1.0` before any other library that depends on GTK.
