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

/** The value of the member a callback returning `enumeration` returns when GTKX cannot run it, if not zero. */
const fallbackReturnValue = ({ glibTypeName, members }: GirEnum): string | undefined => {
    if (glibTypeName === undefined) {
        return undefined;
    }
    const identifier = FALLBACK_RETURN_OVERRIDES.get(glibTypeName);

    return identifier === undefined ? undefined : members.find((member) => member.cIdentifier === identifier)?.value;
};

export { fallbackReturnValue };
