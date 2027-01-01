import { t } from "@gtkx/runtime/internal";
import { Snapshot } from "../gtk.js";

type AppendMethod = (this: Snapshot, ...args: never[]) => void;

const GRADIENT_METHODS = [
    ["appendConicGradient", "gtk_snapshot_append_conic_gradient"],
    ["appendLinearGradient", "gtk_snapshot_append_linear_gradient"],
    ["appendRadialGradient", "gtk_snapshot_append_radial_gradient"],
    ["appendRepeatingLinearGradient", "gtk_snapshot_append_repeating_linear_gradient"],
    ["appendRepeatingRadialGradient", "gtk_snapshot_append_repeating_radial_gradient"],
] as const;

const snapshotPrototype: Record<(typeof GRADIENT_METHODS)[number][0], AppendMethod> = Snapshot.prototype;

const logFailedCheck = t.fn("libglib-2.0.so.0", "g_return_if_fail_warning", () => ({
    args: [{ type: t.string("borrowed") }, { type: t.string("borrowed") }, { type: t.string("borrowed") }],
    returns: t.void,
}));

/* TODO: Log a critical and draw nothing for a gradient without color stops, as Glitter does. Remove once every GTK
 * release that GTKX supports does so, or GTKX requires Glitter.
 * https://github.com/gtkx-org/gtkx/issues/4282
 */
for (const [name, functionName] of GRADIENT_METHODS) {
    const append = snapshotPrototype[name];

    snapshotPrototype[name] = function (this: Snapshot, ...args: never[]): void {
        const stops: unknown = args.at(-1);

        if (Array.isArray(stops) && stops.length === 0) {
            logFailedCheck("Gtk", functionName, "n_stops > 0");
        } else {
            append.apply(this, args);
        }
    };
}
