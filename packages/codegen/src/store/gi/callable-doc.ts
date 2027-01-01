import { toCamelIdentifier } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { GirCallable, GirParameter } from "../../gir/parameter.js";
import type { ModuleContext } from "../../writer/context.js";
import type { JsDocSpec } from "../../writer/doc.js";
import { shouldOmitPrimaryReturn } from "../../analysis/descriptor-render.js";
import { nulTerminatedByteParams } from "../../analysis/nul-terminated-bytes.js";
import { documentedParameters, parameterIdentifier, renamesWithInstance } from "../../analysis/param-structure.js";
import { renderJsDoc } from "../../writer/doc.js";
import { promiseDoc } from "../../writer/promise-doc.js";
import { externalFinishOwner, keptReadyCallback } from "./async.js";
import { annotationSpec, returnsDoc, THROWS_TEXT } from "./doc-spec.js";
import {
    isCallbackParameter,
    isCancellable,
    requiresTextArguments,
    returnedOutParameters,
    shouldTrimFinishBoolean,
} from "./method.js";

type CallableDocOptions = {
    excludedParameters?: ReadonlySet<GirParameter>;
    finishFn?: GirFunction | undefined;
    renames?: Map<string, string> | undefined;
    paramDocs?: Map<string, string> | undefined;
};

const PERMANENT_CALLBACK_NOTE =
    "The callback stays installed, because no call can remove it. When your listeners come and go, install one " +
    "callback that forwards to them.";

const UNTYPED_CALLBACK_NOTE =
    "GTKX calls a `GObject.Callback` with no arguments and discards its result, because the library does not declare " +
    "its signature.";

const TEXT_CONVERSION_NOTE =
    "JavaScript calls it without arguments to turn the object into text, such as in a template literal, and then gets " +
    "`[object Object]`.";

const OWN_MAIN_LOOP_NOTE =
    "GLib's main loop runs until then: GTK still draws and calls signal handlers, but Node's event loop stands still, " +
    "so timers, network requests and promises wait, and so do React updates outside `flushSync`.";

const ABORTABLE_DOC =
    "a `Gio.Cancellable`, or an `AbortSignal`, that cancels the operation; the promise then rejects with the " +
    "library's own error, such as `Gio.IOErrorEnum.CANCELLED`, or with the `reason` of the signal";

const SEARCH_CANCELLATION_NOTE =
    "Another search of the same context, a new search text or an edit of the buffer cancels the search. Without a " +
    "cancellable, the promise then never settles, so pass an `AbortSignal` to have it reject. Under " +
    "`future.v3CancelledSearchErrors`, it always rejects, with `Gio.IOErrorEnum.CANCELLED`.";

const OPERATION_CALLBACK_NOTE =
    "The function must end the operation with `returnSuccess()` or `returnError()`, also when it is an `async` " +
    "function. Under `future.v3AsyncSerializers`, it returns a promise that ends the operation, and calls neither.";

const FUNCTION_NOTES: Map<string, string> = new Map([
    ["atspi_device_listener_add_callback", PERMANENT_CALLBACK_NOTE],
    ["atspi_event_listener_register_from_callback", PERMANENT_CALLBACK_NOTE],
    [
        "g_idle_add_full",
        "Idle work gives way to Node's I/O and timers, so a long job split into idle steps slows down while Node is busy. " +
            "Move such work to a Node worker instead.",
    ],
    ["gdk_content_register_deserializer", OPERATION_CALLBACK_NOTE],
    ["gdk_content_register_serializer", OPERATION_CALLBACK_NOTE],
    [
        "g_main_loop_run",
        `The call returns when the loop quits. ${OWN_MAIN_LOOP_NOTE} GTKX already runs GLib's default main context ` +
            "from Node's event loop, so await a promise instead.",
    ],
    [
        "g_unix_signal_add_full",
        "For `SIGINT`, `SIGTERM` and `SIGHUP`, listen with Node's `process.on` instead. Removing the last source for a " +
            "signal resets the signal to its default action, which disables GTKX's exit handling and every " +
            "`process.on` listener for it.",
    ],
    [
        "gdk_content_register_serializer",
        "The serializer must close its output stream once it has written the data. The stream otherwise stays open " +
            "until JavaScript collects its object, and the app that reads the data waits until then.",
    ],
    [
        "gdk_event_get_event_sequence",
        "Every event of one touch returns the same object, so the sequence can be a key of a `Map`. GDK can use the " +
            "sequence again for a later touch, so remove its entry on `Gdk.EventType.TOUCH_END` and " +
            "`Gdk.EventType.TOUCH_CANCEL`.",
    ],
    [
        "gst_buffer_foreach_meta",
        "The callback can use the buffer it receives only until it returns. To keep the buffer, keep the copy that " +
            "`buffer.copyDeep()` returns.",
    ],
    ["gst_debug_add_log_function", PERMANENT_CALLBACK_NOTE],
    [
        "gst_pad_probe_info_get_buffer",
        [
            "The probe cannot write to this buffer, because GStreamer lets only the sole holder of a buffer write to",
            "it. To change the data, write to a copy from `buffer.copyDeep()` and pass the copy to `info.setBuffer`.",
        ].join("\n"),
    ],
    [
        "gst_pad_probe_info_get_query",
        "The probe can use the query only until it returns, so it must answer the query before then.",
    ],
    [
        "gst_pad_set_query_function_full",
        "The function can use the query it receives only until it returns, so it must answer the query before then.",
    ],
    [
        "gtk_print_operation_run",
        `Without \`allowAsync\`, the call returns when the dialog closes. ${OWN_MAIN_LOOP_NOTE} Set \`allowAsync\`, or ` +
            "use `Gtk.PrintDialog`.",
    ],
    ["gtk_source_search_context_backward_async", SEARCH_CANCELLATION_NOTE],
    ["gtk_source_search_context_forward_async", SEARCH_CANCELLATION_NOTE],
    ["gupnp_service_proxy_add_notify_full", PERMANENT_CALLBACK_NOTE],
    ["gupnp_service_proxy_add_raw_notify", PERMANENT_CALLBACK_NOTE],
    [
        "jsc_value_new_functionv",
        "The function can only tell the app that a script called it. Create it with `GObject.TYPE_NONE` and no " +
            "parameter types, because with a return type the script gets `0` or `null` without an error. To exchange " +
            "values with a web page, use a script message handler, such as one that " +
            "`WebKit.UserContentManager.registerScriptMessageHandlerWithReply` registers.",
    ],
    [
        "pango_cairo_create_layout",
        "The layout uses Pango's default font. To draw text in a widget's font, create the layout with the widget's " +
            "`createPangoLayout`.",
    ],
    [
        "webkit_print_operation_run_dialog",
        `The call returns when the dialog closes. ${OWN_MAIN_LOOP_NOTE} Ask for the settings with ` +
            "`Gtk.PrintDialog.setup`, and pass them to this operation before you call `print()`.",
    ],
]);

const untypedCallbackNote = (context: ModuleContext, callable: GirFunction): string | undefined => {
    const isUntyped = callable.parameters.some(({ type }) => {
        const name = type === undefined ? undefined : context.library.nameFor(type);

        return name?.namespaceName === "GObject" && name.typeName === "Callback";
    });

    return isUntyped ? UNTYPED_CALLBACK_NOTE : undefined;
};

const callbackFinishNote = (
    context: ModuleContext,
    callable: GirFunction,
    finishFn: GirFunction | undefined,
): string | undefined => {
    if (finishFn !== undefined) {
        return undefined;
    }

    const owner = externalFinishOwner(context.library, callable);

    if (owner === undefined) {
        return undefined;
    }

    const declared = `${owner.namespaceName}.${owner.typeName}.${toCamelIdentifier(owner.member.name)}`;

    return (
        `Callback-based: the GIR declares \`${declared}\` as its finish function, on another class, ` +
        "and no finish method of this class pairs with it. Call it only on the instance that owns the result " +
        "(`Gio.Task.isValid(result, owner)`); an unrelated instance is not a valid receiver."
    );
};

const readyCallbackNote = (
    context: ModuleContext,
    callable: GirFunction,
    finishFn: GirFunction | undefined,
): string | undefined => {
    if (finishFn === undefined) {
        return undefined;
    }

    const ready = keptReadyCallback(context.library, callable, finishFn);

    if (ready === undefined) {
        return undefined;
    }

    const name = parameterIdentifier(ready.parameter, ready.index);

    return (
        `Passing \`${name}\` as the last argument is deprecated since ${ready.deprecatedSince} and will stop working in ` +
        `3.0. The call then returns nothing and calls \`${name}\` when the operation finishes, with the result to pass ` +
        `to \`${toCamelIdentifier(finishFn.name)}\`.`
    );
};

const callableNote = (
    context: ModuleContext,
    callable: GirFunction,
    finishFn: GirFunction | undefined,
): string | undefined => {
    const notes = [
        FUNCTION_NOTES.get(callable.cIdentifier ?? ""),
        nulTerminatedNote(context, callable),
        untypedCallbackNote(context, callable),
        callbackFinishNote(context, callable, finishFn),
        readyCallbackNote(context, callable, finishFn),
        requiresTextArguments(context, callable) ? TEXT_CONVERSION_NOTE : undefined,
    ].filter((note): note is string => note !== undefined);

    return notes.length === 0 ? undefined : notes.join("\n\n");
};

const nulTerminatedNote = (context: ModuleContext, callable: GirCallable): string | undefined => {
    const parameters = nulTerminatedByteParams(context.library, callable);

    if (parameters.length === 0) {
        return undefined;
    }

    const names = parameters.map((parameter) => `\`${parameter.name}\``).join(", ");

    return [
        `The C function reads ${names} as a NUL-terminated string, so it stops at the`,
        "first zero byte and drops every byte after it without reporting an error.",
        "Pass binary data through a `GLib.Bytes` route such as `GLib.Variant.newFromBytes`",
        "instead.",
    ].join("\n");
};

const returnsText = (
    context: ModuleContext,
    fn: GirFunction,
    isPrimaryTrimmed: boolean,
    excludedParameters: ReadonlySet<GirParameter> | undefined,
): string | undefined => {
    const outs = returnedOutParameters(context, fn, excludedParameters);
    const isPrimaryOmitted = isPrimaryTrimmed || shouldOmitPrimaryReturn(context.library, fn.returnValue);

    return returnsDoc(isPrimaryOmitted ? undefined : fn.returnValue, outs);
};

const docIdentifiers = (callable: GirFunction, renames?: Map<string, string>): Map<string, string> => {
    const identifiers = renamesWithInstance(callable.parameters, callable.instance);
    const overrides = renames ?? new Map<string, string>();

    for (const [girName, declaredName] of overrides) {
        identifiers.set(girName, declaredName);
    }

    return identifiers;
};

const canCallableThrow = (callable: GirFunction, finishFn: GirFunction | undefined): boolean =>
    callable.throws || finishFn?.throws === true;

const callableDescription = (callable: GirFunction, finishFn: GirFunction | undefined): string | undefined =>
    finishFn === undefined || callable.doc === undefined ? callable.doc : promiseDoc(callable.doc);

const withAbortableDoc = (context: ModuleContext, callable: GirFunction): GirFunction => ({
    ...callable,
    parameters: callable.parameters.map((parameter) =>
        isCancellable(context, parameter) ? { ...parameter, doc: ABORTABLE_DOC } : parameter,
    ),
});

const callableSpec = (context: ModuleContext, callable: GirFunction, options: CallableDocOptions): JsDocSpec => ({
    ...annotationSpec(context.docLinks, callable.annotations),
    identifiers: docIdentifiers(callable, options.renames),
    params: documentedParameters(
        context.library,
        options.finishFn === undefined ? callable : withAbortableDoc(context, callable),
        (parameter) =>
            options.excludedParameters?.has(parameter) === true ||
            (options.finishFn !== undefined && isCallbackParameter(context, parameter)),
        options.renames,
    ).map((param) => ({ ...param, doc: options.paramDocs?.get(param.name) ?? param.doc })),
    returns: returnsText(
        context,
        options.finishFn ?? callable,
        options.finishFn !== undefined && shouldTrimFinishBoolean(context, options.finishFn),
        options.excludedParameters,
    ),
    throws: canCallableThrow(callable, options.finishFn) ? THROWS_TEXT : undefined,
});

const callableDoc = (context: ModuleContext, callable: GirFunction, options: CallableDocOptions = {}): string =>
    renderJsDoc(
        callableDescription(callable, options.finishFn),
        callableNote(context, callable, options.finishFn),
        callableSpec(context, callable, options),
    );

export { callableDescription, callableDoc, callableNote, callableSpec, docIdentifiers };
