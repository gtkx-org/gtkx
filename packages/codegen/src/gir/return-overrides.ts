import type { GirEnum } from "./enum.js";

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

export { errorReturnValue, fallbackReturnValue };
