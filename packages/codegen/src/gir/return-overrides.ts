import type { GirCallback } from "./callback.js";
import type { GirEnum } from "./enum.js";
import type { GirFunction } from "./function.js";
import type { GirNamespace } from "./namespace.js";
import type { GirParameter } from "./parameter.js";

type PassedValue = Pick<GirParameter, "type" | "transferOwnership">;

const FALLBACK_RETURN_OVERRIDES: Map<string, string> = new Map([
    ["GstPadProbeReturn", "GST_PAD_PROBE_PASS"],
    ["GstBusSyncReply", "GST_BUS_PASS"],
]);

const FALLBACK_FUNCTIONS: Map<string, string> = new Map([
    ["Gst.PadEventFunction", "gst_pad_event_default"],
    ["Gst.PadQueryFunction", "gst_pad_query_default"],
    ["Gst.PadIterIntLinkFunction", "gst_pad_iterate_internal_links_default"],
    ["GLib.LogFunc", "g_log_default_handler"],
]);

const FALLBACK_ARGUMENTS: Map<string, string> = new Map([["Gio.DBusMessageFilterFunction", "message"]]);
const EMISSION_HOOKS: Map<string, string> = new Map([["GObject.SignalEmissionHook", "param_values"]]);
const USER_DATA_IGNORED: Set<string> = new Set(["g_log_default_handler"]);

const ERROR_RETURN_OVERRIDES: Map<string, string> = new Map([
    ["CamelAuthenticationResult", "CAMEL_AUTHENTICATION_ERROR"],
    ["CamelJunkStatus", "CAMEL_JUNK_STATUS_ERROR"],
    ["ESourceAuthenticationResult", "E_SOURCE_AUTHENTICATION_ERROR"],
    ["GConverterResult", "G_CONVERTER_ERROR"],
    ["GESAssetLoadingReturn", "GES_ASSET_LOADING_ERROR"],
    ["GPollableReturn", "G_POLLABLE_RETURN_FAILED"],
    ["GTlsInteractionResult", "G_TLS_INTERACTION_FAILED"],
    ["GTlsCertificateFlags", "G_TLS_CERTIFICATE_GENERIC_ERROR"],
]);

const overriddenValue = (overrides: Map<string, string>, { glibTypeName, members }: GirEnum): string | undefined => {
    if (glibTypeName === undefined) {
        return undefined;
    }

    const identifier = overrides.get(glibTypeName);

    return identifier === undefined ? undefined : members.find((member) => member.cIdentifier === identifier)?.value;
};

const fallbackReturnValue = (enumeration: GirEnum): string | undefined =>
    overriddenValue(FALLBACK_RETURN_OVERRIDES, enumeration);

const errorReturnValue = (enumeration: GirEnum): string | undefined =>
    overriddenValue(ERROR_RETURN_OVERRIDES, enumeration);

const fallbackFunctionFor = (name: string): string | undefined => FALLBACK_FUNCTIONS.get(name);
const fallbackArgumentFor = (name: string): string | undefined => FALLBACK_ARGUMENTS.get(name);
const emissionValuesFor = (name: string): string | undefined => EMISSION_HOOKS.get(name);

const passesSameValue = (value: PassedValue, expected: PassedValue): boolean =>
    value.type?.nsId === expected.type?.nsId &&
    value.type?.id === expected.type?.id &&
    value.transferOwnership === expected.transferOwnership;

const takesSameArgument = (
    parameter: GirParameter,
    expected: GirParameter | undefined,
    isUserDataIgnored: boolean,
): boolean =>
    expected !== undefined &&
    (expected.closureIndex === undefined || isUserDataIgnored) &&
    parameter.direction === expected.direction &&
    (parameter.nullable || !expected.nullable) &&
    passesSameValue(parameter, expected);

const canStandInFor = (fallback: GirFunction, callback: GirCallback): boolean => {
    const parameters =
        fallback.instance === undefined ? fallback.parameters : [fallback.instance, ...fallback.parameters];

    const isUserDataIgnored = USER_DATA_IGNORED.has(fallback.cIdentifier ?? "");

    return (
        parameters.length === callback.parameters.length &&
        parameters.every((parameter, index) =>
            takesSameArgument(parameter, callback.parameters[index], isUserDataIgnored),
        ) &&
        passesSameValue(fallback.returnValue, callback.returnValue)
    );
};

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

        if (callback === undefined || fallback === undefined || !canStandInFor(fallback, callback)) {
            throw new Error(
                `${name} has no fallback function ${cIdentifier} that takes its arguments and returns its result`,
            );
        }
    }
};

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
