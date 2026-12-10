import type { GirAnnotations } from "../../gir/annotations.js";
import type { Library } from "../../gir/library.js";
import type { GirCallable, GirParameter } from "../../gir/parameter.js";
import type { JsDocSpec } from "../../writer/doc.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import { documentedHandlerParameters, handlerRenames, signalHandlerCallable } from "../../analysis/param-structure.js";
import { renderJsDoc } from "../../writer/doc.js";

type DocumentedNode = { doc: string | undefined; annotations: GirAnnotations };

const SELF_PARAM_DOC = "The instance the signal was emitted on.";
const THROWS_TEXT = "A `GLib.Error` carrying the failing operation's domain, code, and message.";

const annotationSpec = (links: DocLinks, annotations: GirAnnotations): JsDocSpec => ({
    links,
    deprecated: annotations.isDeprecated
        ? { since: annotations.deprecatedSince, doc: annotations.deprecationDoc }
        : undefined,
    since: annotations.since,
});

const getDoc = (links: DocLinks, node: DocumentedNode): string =>
    renderJsDoc(node.doc, undefined, annotationSpec(links, node.annotations));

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

export { annotationSpec, getDoc, handlerSpec, selfHandlerSpec, signalHandlerSpec, THROWS_TEXT };
