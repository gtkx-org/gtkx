import { DeviceMonitor, version } from "../gst.js";

const methods: { start: DeviceMonitor["start"]; stop: DeviceMonitor["stop"] } = DeviceMonitor.prototype;
const { start, stop } = methods;
const [, minor, micro] = version();
const started = new WeakSet<DeviceMonitor>();

/* TODO: Wait until the providers of a monitor have started before stopping it. `getDevices()` waits for them since
 * GStreamer 1.28.3, and would probe the devices of a monitor that was never started. Remove once every GStreamer release
 * that GTKX supports stops a monitor at any time.
 * https://github.com/gtkx-org/gtkx/issues/2776
 */
if (minor > 28 || (minor === 28 && micro >= 3)) {
    methods.start = function (this: DeviceMonitor): boolean {
        started.add(this);

        return start.call(this);
    };

    methods.stop = function (this: DeviceMonitor): void {
        if (started.delete(this)) {
            this.getDevices();
        }

        stop.call(this);
    };
}
