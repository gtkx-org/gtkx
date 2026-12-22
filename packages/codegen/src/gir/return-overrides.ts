import type { GirEnum } from "./enum.js";
import type { GirNamespace } from "./namespace.js";
import type { GirParameter } from "./parameter.js";

/* GIR records no enumeration member that means "carry on". A callback that GTKX cannot run, such as one
 * skipped on another thread while the main thread is blocked, returns zero, except for these
 * enumerations, whose zero member destroys data and which return the listed member instead.
 */
const FALLBACK_RETURN_OVERRIDES: Map<string, string> = new Map([
    /* GST_PAD_PROBE_DROP discards the buffer, event or query. PASS lets the item through without blocking
     * the pad and keeps the probe for the next item.
     */
    ["GstPadProbeReturn", "GST_PAD_PROBE_PASS"],
    /* GST_BUS_DROP discards the message, end-of-stream included. PASS queues it for bus watches. */
    ["GstBusSyncReply", "GST_BUS_PASS"],
]);

/* GIR records no C function that stands in for a callback. A callback of these types that GTKX cannot run calls the
 * listed function in its place instead of returning its fallback, as a skipped virtual method runs its parent: the
 * function a C object that sets no callback of the type gets. It takes the callback's arguments with the same
 * ownership and returns its result.
 */
const FALLBACK_FUNCTIONS: Map<string, string> = new Map([
    /* gst_pad_init installs these as the event, query and internal links functions of every pad, and they forward
     * to the pads the parent element links internally.
     */
    ["Gst.PadEventFunction", "gst_pad_event_default"],
    ["Gst.PadQueryFunction", "gst_pad_query_default"],
    ["Gst.PadIterIntLinkFunction", "gst_pad_iterate_internal_links_default"],
    /* GLib calls a log handler from inside its logging, and prints with this function the messages no handler
     * takes.
     */
    ["GLib.LogFunc", "g_log_default_handler"],
]);

/* GIR records no parameter that a callback returns to mean "carry on". A callback of these types that GTKX cannot run
 * returns the listed parameter, with the ownership it was passed with, instead of null.
 */
const FALLBACK_ARGUMENTS: Map<string, string> = new Map([
    /* GDBus drops a message whose filter returns null, and carries on with the message a filter returns. */
    ["Gio.DBusMessageFilterFunction", "message"],
]);

/* GIR does not record that a callback is called for the emissions of a signal. A callback of these types takes the
 * values of the emission in the listed parameter, and GLib keeps it installed for as long as it returns TRUE.
 */
const EMISSION_HOOKS: Map<string, string> = new Map([["GObject.SignalEmissionHook", "param_values"]]);

/* Fallback functions that never read their user data argument, so the state GTKX passes in place of a callback's
 * user data cannot reach them. g_log_default_handler names it unused_data.
 */
const USER_DATA_IGNORED: Set<string> = new Set(["g_log_default_handler"]);

/* GIR records no enumeration member that reports failure. A callback that can throw returns zero when its
 * JavaScript throws, except for these enumerations, whose zero member reports success and which return the
 * member their C functions report failure with instead.
 */
const ERROR_RETURN_OVERRIDES: Map<string, string> = new Map([
    /* G_TLS_INTERACTION_UNHANDLED lets the TLS operation carry on as if no interaction were implemented. */
    ["GTlsInteractionResult", "G_TLS_INTERACTION_FAILED"],
    /* No flag at all means the certificate chain was found valid. */
    ["GTlsCertificateFlags", "G_TLS_CERTIFICATE_GENERIC_ERROR"],
]);

const overriddenValue = (overrides: Map<string, string>, { glibTypeName, members }: GirEnum): string | undefined => {
    if (glibTypeName === undefined) {
        return undefined;
    }
    const identifier = overrides.get(glibTypeName);

    return identifier === undefined ? undefined : members.find((member) => member.cIdentifier === identifier)?.value;
};

/** The value of the member a callback returning `enumeration` returns when GTKX cannot run it, if not zero. */
const fallbackReturnValue = (enumeration: GirEnum): string | undefined =>
    overriddenValue(FALLBACK_RETURN_OVERRIDES, enumeration);

/** The value of the member a callback returning `enumeration` reports failure with when it throws, if not zero. */
const errorReturnValue = (enumeration: GirEnum): string | undefined =>
    overriddenValue(ERROR_RETURN_OVERRIDES, enumeration);

/** The C function a call of the callback type `name`, such as `Gst.PadEventFunction`, runs when GTKX cannot run it. */
const fallbackFunctionFor = (name: string): string | undefined => FALLBACK_FUNCTIONS.get(name);

/** The parameter a call of the callback type `name` returns when GTKX cannot run it, if any. */
const fallbackArgumentFor = (name: string): string | undefined => FALLBACK_ARGUMENTS.get(name);

/** The parameter that holds the emission's values when the callback type `name` is an emission hook. */
const emissionValuesFor = (name: string): string | undefined => EMISSION_HOOKS.get(name);

type PassedValue = Pick<GirParameter, "type" | "transferOwnership">;

const passesSameValue = (value: PassedValue, expected: PassedValue): boolean =>
    value.type?.nsId === expected.type?.nsId &&
    value.type?.id === expected.type?.id &&
    value.transferOwnership === expected.transferOwnership;

const takesSameArgument = (
    parameter: GirParameter,
    expected: GirParameter | undefined,
    ignoresUserData: boolean,
): boolean =>
    expected !== undefined &&
    (expected.closureIndex === undefined || ignoresUserData) &&
    parameter.direction === expected.direction &&
    (parameter.nullable || !expected.nullable) &&
    passesSameValue(parameter, expected);

/**
 * Throws unless the fallback function of each callback type in `namespace` is a function of `namespace` that takes the
 * callback's arguments in the same direction and with the same ownership, accepts null wherever the callback passes
 * it, and returns its result with the same ownership. Only a function that ignores its user data may take the
 * callback's.
 */
const checkFallbackFunctions = (namespace: GirNamespace): void => {
    const functions = [
        ...namespace.functions,
        ...[...namespace.classes, ...namespace.interfaces, ...namespace.records].flatMap((owner) => owner.methods),
    ];

    for (const [name, cIdentifier] of FALLBACK_FUNCTIONS) {
        if (!name.startsWith(`${namespace.name}.`)) {
            continue;
        }
        const callback = namespace.callbacks.find((candidate) => `${namespace.name}.${candidate.name}` === name);
        const fallback = functions.find((candidate) => candidate.cIdentifier === cIdentifier);
        const parameters =
            fallback === undefined
                ? []
                : [...(fallback.instance === undefined ? [] : [fallback.instance]), ...fallback.parameters];

        if (
            callback === undefined ||
            fallback === undefined ||
            parameters.length !== callback.parameters.length ||
            !parameters.every((parameter, index) =>
                takesSameArgument(parameter, callback.parameters[index], USER_DATA_IGNORED.has(cIdentifier)),
            ) ||
            !passesSameValue(fallback.returnValue, callback.returnValue)
        ) {
            throw new Error(
                `${name} has no fallback function ${cIdentifier} that takes its arguments and returns its result`,
            );
        }
    }
};

/**
 * Throws unless the fallback argument of each callback type in `namespace` is a parameter of the callback with the type
 * and the ownership of its return value.
 */
const checkFallbackArguments = (namespace: GirNamespace): void => {
    for (const [name, argument] of FALLBACK_ARGUMENTS) {
        if (!name.startsWith(`${namespace.name}.`)) {
            continue;
        }
        const callback = namespace.callbacks.find((candidate) => `${namespace.name}.${candidate.name}` === name);
        const parameter = callback?.parameters.find((candidate) => candidate.name === argument);

        if (
            callback === undefined ||
            parameter === undefined ||
            parameter.direction !== "in" ||
            !passesSameValue(parameter, callback.returnValue)
        ) {
            throw new Error(`${name} has no parameter ${argument} that it can return as its result`);
        }
    }
};

export {
    checkFallbackArguments,
    checkFallbackFunctions,
    emissionValuesFor,
    errorReturnValue,
    fallbackArgumentFor,
    fallbackFunctionFor,
    fallbackReturnValue,
};
