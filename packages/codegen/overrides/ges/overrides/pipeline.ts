import { getObjectProperty, setObjectProperty } from "@gtkx/runtime/internal";
import { State, version } from "../../gst/gst.js";
import { Pipeline } from "../ges.js";

const methods: { setMode: Pipeline["setMode"]; setState: Pipeline["setState"] } = Pipeline.prototype;
const { setMode, setState } = methods;
const [, minor, micro] = version();

const withIdleSinks = <T>(pipeline: Pipeline, change: () => T): T => {
    const sinks = pipeline.getByName("internal-sinks");

    if (sinks === null) {
        return change();
    }

    const flags = getObjectProperty(sinks, "flags");
    setObjectProperty(sinks, "flags", 0);

    try {
        return change();
    } finally {
        setObjectProperty(sinks, "flags", flags);
    }
};

/* TODO: Keep the internal sinks of a pipeline idle, without flags, while it stops or changes its mode. Remove once GTKX
 * requires GStreamer 1.29.2.
 * https://github.com/gtkx-org/gtkx/issues/4051
 */
if (minor < 29 || (minor === 29 && micro < 2)) {
    methods.setState = function (this: Pipeline, state) {
        const change = () => setState.call(this, state);

        return state === State.NULL || state === State.READY ? withIdleSinks(this, change) : change();
    };

    methods.setMode = function (this: Pipeline, mode) {
        return withIdleSinks(this, () => setMode.call(this, mode));
    };

    Object.defineProperty(Pipeline.prototype, "mode", {
        set: function (this: Pipeline, mode: number): void {
            this.setMode(mode);
        },
    });
}
