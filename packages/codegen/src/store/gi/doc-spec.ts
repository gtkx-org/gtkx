import { SETUP_PROPS, UNRESETTABLE_PROPS } from "@gtkx/config/elements";
import { toCamelIdentifier } from "@gtkx/utils";
import type { GirAnnotations } from "../../gir/annotations.js";
import type { GirClass } from "../../gir/class.js";
import type { Library } from "../../gir/library.js";
import type { GirCallable, GirParameter, GirReturnValue } from "../../gir/parameter.js";
import type { GirProperty } from "../../gir/property.js";
import type { JsDocSpec } from "../../writer/doc.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import { isVoidPrimaryReturn } from "../../analysis/descriptor-render.js";
import {
    documentedHandlerParameters,
    handlerOutputParameters,
    type HandlerOutputOptions,
    handlerRenames,
    type InputParameter,
    parameterIdentifier,
    signalHandlerCallable,
} from "../../analysis/param-structure.js";
import { renderJsDoc } from "../../writer/doc.js";

type DocumentedNode = { doc: string | undefined; annotations: GirAnnotations };

const WHITESPACE_RUN_PATTERN = /\s+/g;
const SELF_PARAM_DOC = "The instance the signal was emitted on.";
const THROWS_TEXT = "A `GLib.Error` with the failing operation's domain, code, and message.";

const UNREADABLE_NOTIFY_DEPRECATION = {
    since: "2.5",
    doc: "GObject never emits `notify` for this property, because it cannot be read. It will be removed in 3.0.",
};

const KEPT_VALUE_NOTE = "The property keeps its last value when the prop is removed or set to `null`.";
const REMOVED_PROP_NOTE = "The property keeps its last value when the prop is removed.";

const KEPT_CURSOR_NOTE =
    "Writing the prop keeps the cursor and the selection on the characters around them, so a handler can format what the " +
    "user types. A cursor where the write inserts text stays before that text.";

const OPEN_STATE_NOTE =
    "When given, the prop is controlled: GTKX restores its value before the next frame until the app renders another " +
    "one, usually from the matching `onNotify…` handler. Leaving it out leaves the state to the widget.";

const MAIN_THREAD_DECODE_NOTE =
    "GTK decodes the file on the main thread as soon as the prop is written, so the window cannot draw until a large " +
    "image is decoded. To avoid that, load the image into a `Gdk.Texture` with a library that decodes it elsewhere, " +
    "and pass the texture as `paintable`.";

const MARKUP_TEXT_NOTE =
    "The text is Pango markup, so a `&` or a `<` in it can leave the label blank. Pass text that can contain one, such as " +
    "a name the user entered, through `markupEscapeText(text, -1)` from `@gtkx/gi/glib`.";

const ACCEPT_HANDLER_NOTE =
    "A handler replaces GTK's check that the drop offers one of the target's types and actions, so it must make the " +
    "check that the target needs, such as `drop.getFormats()?.containGtype(Gdk.FileList) === true`.";

const SETUP_NOTES: Record<string, string> = {
    GApplication:
        "A running application keeps the value it has when the prop changes or is removed, until the application is " +
        "restarted.",
    GtkGLArea:
        "A realized area keeps the value it has when the prop changes or is removed. To use another one, give the " +
        "element a `key` that changes with the prop.",
};

const PROP_NOTES: Map<string, string> = new Map([
    ["AdwBottomSheet:open", OPEN_STATE_NOTE],
    ["AdwNavigationSplitView:show-content", OPEN_STATE_NOTE],
    ["AdwOverlaySplitView:show-sidebar", OPEN_STATE_NOTE],
    ["AdwPreferencesGroup:description", MARKUP_TEXT_NOTE],
    ["AdwPreferencesGroup:title", MARKUP_TEXT_NOTE],
    ["AdwPreferencesPage:description", MARKUP_TEXT_NOTE],
    ["AdwTabOverview:open", OPEN_STATE_NOTE],
    ["GtkSearchBar:search-mode-enabled", OPEN_STATE_NOTE],
    ["GtkImage:file", MAIN_THREAD_DECODE_NOTE],
    ["GtkPicture:file", MAIN_THREAD_DECODE_NOTE],
    [
        "GtkSearchEntry:key-capture-widget",
        [
            "An entry that unmounts keeps capturing the widget's keys until JavaScript collects it. When the entry can",
            "unmount before the widget, leave this prop out and let the entry's `ref` set the widget and clear it again:",
            "",
            "```tsx",
            "const window = useParentWindow();",
            "",
            "<GtkSearchEntry",
            "    ref={(entry) => {",
            "        entry?.setKeyCaptureWidget(window);",
            "        return () => entry?.setKeyCaptureWidget(null);",
            "    }}",
            "/>",
            "```",
        ].join("\n"),
    ],
    [
        "GtkEditable:text",
        `${KEPT_CURSOR_NOTE} To put it after the text, call \`selectRegion\` in a layout effect. ${REMOVED_PROP_NOTE}`,
    ],
    [
        "GtkTextBuffer:text",
        `${KEPT_CURSOR_NOTE} To put it after the text, call \`placeCursor\` in a layout effect. One undo takes back an ` +
            "edit together with the text a handler rendered for it. Text rendered for any other reason clears the undo " +
            "history.",
    ],
    [
        "GtkCalendar:date",
        [
            "For a day stored as ISO 8601 text, such as `2026-12-24`, convert it in both directions:",
            "",
            "```tsx",
            "<GtkCalendar",
            "    date={GLib.DateTime.newFromIso8601(`${day}T00:00:00Z`, null) ?? undefined}",
            '    onNotifyDate={(date) => setDay(date?.format("%F") ?? day)}',
            "/>",
            "```",
            "",
            REMOVED_PROP_NOTE,
        ].join("\n"),
    ],
    [
        "GtkSourceSearchContext:highlight",
        "The matches stay highlighted after the element unmounts, until JavaScript collects the search context. To clear " +
            "them at once, keep the element mounted and turn this prop off, such as with `highlight={isFinding}`.",
    ],
    ["GtkFileChooser:filter", "A `GtkFileChooserNative` keeps its last filter when it is removed or set to `null`."],
    [
        "GtkWidget:layout-manager",
        "When a layout manager element is removed, the widget gets its own one back. A `GtkPopover` supports " +
            "none: Glitter refuses it, and the system's GTK then makes no room for its arrow and shadow and ends the " +
            "app when a small one opens. Set the prop on a widget inside the popover instead.",
    ],
    [
        "GtkWindow:title",
        "An `AdwAboutWindow` and an `AdwPreferencesWindow` keep their last title when it is removed or set to `null`.",
    ],
]);

const SIGNAL_NOTES: Map<string, string> = new Map([
    ["GtkDropTarget:accept", ACCEPT_HANDLER_NOTE],
    ["GtkDropTargetAsync:accept", ACCEPT_HANDLER_NOTE],
]);

const signalNoteFor = (klass: GirClass, signal: GirCallable): string | undefined =>
    SIGNAL_NOTES.get(`${String(klass.glibTypeName)}:${signal.name}`);

const propNoteFor = (glibName: string | undefined, property: GirProperty, isKept: boolean): string | undefined => {
    if (glibName === undefined) {
        return undefined;
    }

    const name = toCamelIdentifier(property.name);

    if (SETUP_PROPS[glibName]?.includes(name)) {
        return SETUP_NOTES[glibName];
    }

    return UNRESETTABLE_PROPS[glibName]?.includes(name)
        ? KEPT_VALUE_NOTE
        : (PROP_NOTES.get(`${glibName}:${property.name}`) ?? (isKept ? REMOVED_PROP_NOTE : undefined));
};

const annotationSpec = (links: DocLinks, annotations: GirAnnotations): JsDocSpec => ({
    links,
    deprecated: annotations.isDeprecated
        ? { since: annotations.deprecatedSince, doc: annotations.deprecationDoc }
        : undefined,
    since: annotations.since,
});

const getDoc = (links: DocLinks, node: DocumentedNode): string =>
    renderJsDoc(node.doc, undefined, annotationSpec(links, node.annotations));

const notifySpec = (links: DocLinks, property: GirProperty): JsDocSpec => {
    const spec = annotationSpec(links, property.annotations);

    return property.readable ? spec : { ...spec, deprecated: UNREADABLE_NOTIFY_DEPRECATION };
};

const tupleBullet = (name: string, doc: string | undefined): string | undefined => {
    const text = (doc ?? "").replaceAll(WHITESPACE_RUN_PATTERN, " ").trim();

    return text.length === 0 ? undefined : `- \`${name}\`: ${text}`;
};

const returnsDoc = (primary: GirReturnValue | undefined, outputs: InputParameter[]): string | undefined => {
    const [single, ...rest] = outputs;

    if (single === undefined) {
        return primary?.doc;
    }

    if (primary === undefined && rest.length === 0) {
        return single.parameter.doc;
    }

    const bullets = [
        tupleBullet("result", primary?.doc),
        ...outputs.map(({ parameter, index }) => tupleBullet(parameterIdentifier(parameter, index), parameter.doc)),
    ].filter((bullet) => bullet !== undefined);

    return bullets.length === 0 ? undefined : `Tuple of:\n\n${bullets.join("\n")}`;
};

const handlerReturnsDoc = (options: HandlerOutputOptions): string | undefined => {
    const { library, signal, isSuccessPrimary } = options;
    const outputs = handlerOutputParameters(options).map((parameter, index) => ({ parameter, index }));

    const isPrimaryOmitted =
        isVoidPrimaryReturn(library, signal.returnValue) || (isSuccessPrimary === true && outputs.length > 0);

    return returnsDoc(isPrimaryOmitted ? undefined : signal.returnValue, outputs);
};

const handlerSpec = (
    links: DocLinks,
    callable: GirCallable,
    parameters: GirParameter[],
    identifiers?: Map<string, string>,
): JsDocSpec => ({
    ...annotationSpec(links, callable.annotations),
    identifiers: identifiers ?? handlerRenames(parameters),
    params: documentedHandlerParameters(parameters),
});

const signalHandlerSpec = (links: DocLinks, library: Library, signal: GirCallable): JsDocSpec => {
    const handler = signalHandlerCallable(library, signal);

    return {
        ...handlerSpec(links, signal, handler.parameters, handlerRenames(signal.parameters)),
        returns: handlerReturnsDoc({ library, signal: handler, shouldIncludeCallerAllocated: false }),
    };
};

const selfHandlerSpec = (links: DocLinks, library: Library, signal: GirCallable): JsDocSpec => {
    const spec = signalHandlerSpec(links, library, signal);

    return { ...spec, params: [...(spec.params ?? []), { name: "self", doc: SELF_PARAM_DOC }] };
};

export {
    annotationSpec,
    getDoc,
    handlerReturnsDoc,
    handlerSpec,
    notifySpec,
    propNoteFor,
    returnsDoc,
    selfHandlerSpec,
    signalHandlerSpec,
    signalNoteFor,
    THROWS_TEXT,
};
