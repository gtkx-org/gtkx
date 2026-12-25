import type { GirAnnotations } from "../../gir/annotations.js";
import type { Library } from "../../gir/library.js";
import type { GirCallable, GirParameter } from "../../gir/parameter.js";
import type { GirProperty } from "../../gir/property.js";
import type { JsDocSpec } from "../../writer/doc.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import { documentedHandlerParameters, handlerRenames, signalHandlerCallable } from "../../analysis/param-structure.js";
import { renderJsDoc } from "../../writer/doc.js";

type DocumentedNode = { doc: string | undefined; annotations: GirAnnotations };

const SELF_PARAM_DOC = "The instance the signal was emitted on.";
const THROWS_TEXT = "A `GLib.Error` carrying the failing operation's domain, code, and message.";
const UNREADABLE_NOTIFY_DEPRECATION = {
    since: "2.5",
    doc: "GObject never emits `notify` for this property, because it cannot be read. It will be removed in 3.0.",
};

/** What a library's documentation of a property leaves out about its JSX prop, keyed by `GtkType:property-name`. */
const PROP_NOTES: Map<string, string> = new Map([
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
]);

const propNoteFor = (glibName: string | undefined, property: GirProperty): string | undefined =>
    PROP_NOTES.get(`${glibName}:${property.name}`);

const annotationSpec = (links: DocLinks, annotations: GirAnnotations): JsDocSpec => ({
    links,
    deprecated: annotations.isDeprecated
        ? { since: annotations.deprecatedSince, doc: annotations.deprecationDoc }
        : undefined,
    since: annotations.since,
});

const getDoc = (links: DocLinks, node: DocumentedNode): string =>
    renderJsDoc(node.doc, undefined, annotationSpec(links, node.annotations));

/**
 * Documents a way to listen for `property`'s notification, such as its `onNotify…` prop, deprecated when the property
 * cannot be read, since GObject emits `notify` only for readable properties.
 */
const notifySpec = (links: DocLinks, property: GirProperty): JsDocSpec => {
    const spec = annotationSpec(links, property.annotations);

    return property.readable ? spec : { ...spec, deprecated: UNREADABLE_NOTIFY_DEPRECATION };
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
    returns: callable.returnValue.doc,
});

const signalHandlerSpec = (links: DocLinks, library: Library, signal: GirCallable): JsDocSpec =>
    handlerSpec(links, signal, signalHandlerCallable(library, signal).parameters, handlerRenames(signal.parameters));

const selfHandlerSpec = (links: DocLinks, library: Library, signal: GirCallable): JsDocSpec => {
    const spec = signalHandlerSpec(links, library, signal);

    return { ...spec, params: [...(spec.params ?? []), { name: "self", doc: SELF_PARAM_DOC }] };
};

export {
    annotationSpec,
    getDoc,
    handlerSpec,
    notifySpec,
    propNoteFor,
    selfHandlerSpec,
    signalHandlerSpec,
    THROWS_TEXT,
};
