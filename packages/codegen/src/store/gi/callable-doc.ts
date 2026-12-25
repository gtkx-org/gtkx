import { toCamelIdentifier } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { GirCallable, GirParameter } from "../../gir/parameter.js";
import type { ModuleContext } from "../../writer/context.js";
import type { JsDocSpec } from "../../writer/doc.js";
import { shouldOmitPrimaryReturn } from "../../analysis/descriptor-render.js";
import { nulTerminatedByteParams } from "../../analysis/nul-terminated-bytes.js";
import {
    documentedParameters,
    type InputParameter,
    parameterIdentifier,
    renamesWithInstance,
} from "../../analysis/param-structure.js";
import { renderJsDoc } from "../../writer/doc.js";
import { externalFinishOwner, keptReadyCallback } from "./async.js";
import { annotationSpec, THROWS_TEXT } from "./doc-spec.js";
import { isCallbackParameter, returnedOutParameters, shouldTrimFinishBoolean } from "./method.js";

type CallableDocOptions = {
    excludedParameters?: ReadonlySet<GirParameter>;
    finishFn?: GirFunction | undefined;
    renames?: Map<string, string> | undefined;
    paramDocs?: Map<string, string> | undefined;
};

const WHITESPACE_RUN_PATTERN = /\s+/g;

const PERMANENT_CALLBACK_NOTE =
    "The callback stays installed, because no call can remove it. When your listeners come and go, install one " +
    "callback that forwards to them.";

const UNTYPED_CALLBACK_NOTE =
    "GTKX calls a `GObject.Callback` with no arguments and discards its result, because the library does not declare " +
    "its signature.";

const FUNCTION_NOTES: Map<string, string> = new Map([
    ["atspi_device_listener_add_callback", PERMANENT_CALLBACK_NOTE],
    ["atspi_event_listener_register_from_callback", PERMANENT_CALLBACK_NOTE],
    ["gst_debug_add_log_function", PERMANENT_CALLBACK_NOTE],
    [
        "gst_pad_probe_info_get_buffer",
        [
            "The probe cannot write to this buffer, because GStreamer lets only the sole holder of a buffer write to",
            "it. To change the data, write to a copy from `buffer.copyDeep()` and pass the copy to `info.setBuffer`.",
        ].join("\n"),
    ],
    ["gupnp_service_proxy_add_notify_full", PERMANENT_CALLBACK_NOTE],
    ["gupnp_service_proxy_add_raw_notify", PERMANENT_CALLBACK_NOTE],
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
    const ready = keptReadyCallback(context.library, callable);

    if (finishFn === undefined || ready === undefined) {
        return undefined;
    }

    const name = parameterIdentifier(ready.parameter, ready.index);

    return (
        `Passing \`${name}\` as the last argument is deprecated since 2.3 and will stop working in 3.0. The call ` +
        `then returns nothing and calls \`${name}\` when the operation finishes, with the result to pass to ` +
        `\`${toCamelIdentifier(finishFn.name)}\`.`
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

const tupleBullet = (name: string, doc: string | undefined): string | undefined => {
    const text = (doc ?? "").replaceAll(WHITESPACE_RUN_PATTERN, " ").trim();

    return text.length === 0 ? undefined : `- \`${name}\`: ${text}`;
};

const tupleReturnsText = (primary: string | undefined, outs: InputParameter[]): string | undefined => {
    const bullets = [
        tupleBullet("result", primary),
        ...outs.map(({ parameter, index }) => tupleBullet(parameterIdentifier(parameter, index), parameter.doc)),
    ].filter((bullet) => bullet !== undefined);

    return bullets.length === 0 ? undefined : `Tuple of:\n\n${bullets.join("\n")}`;
};

const returnsText = (
    context: ModuleContext,
    fn: GirFunction,
    isPrimaryTrimmed: boolean,
    excludedParameters: ReadonlySet<GirParameter> | undefined,
): string | undefined => {
    const outs = returnedOutParameters(context, fn, excludedParameters);
    const isPrimaryOmitted = isPrimaryTrimmed || shouldOmitPrimaryReturn(context.library, fn.returnValue);
    const primary = isPrimaryOmitted ? undefined : fn.returnValue.doc;

    if (outs.length === 0) {
        return primary;
    }

    if (isPrimaryOmitted && outs.length === 1) {
        return outs[0]?.parameter.doc;
    }

    return tupleReturnsText(primary, outs);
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

const callableSpec = (context: ModuleContext, callable: GirFunction, options: CallableDocOptions): JsDocSpec => ({
    ...annotationSpec(context.docLinks, callable.annotations),
    identifiers: docIdentifiers(callable, options.renames),
    params: documentedParameters(
        context.library,
        callable,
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
        callable.doc,
        callableNote(context, callable, options.finishFn),
        callableSpec(context, callable, options),
    );

export { callableDoc, callableNote, callableSpec, docIdentifiers };
