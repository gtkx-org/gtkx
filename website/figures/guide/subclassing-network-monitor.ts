import * as Gio from "@gtkx/gi/gio";
import { Object } from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";

class OfflineMonitorBase
    extends Object
    implements Gio.InitableImpl, Gio.NetworkMonitorImpl
{
    declare __signals__?: Gio.NetworkMonitorSignals;
    declare __signalEmit__?: Gio.NetworkMonitorSignalEmit;

    vfuncInit(): boolean {
        return true;
    }

    vfuncCanReach(): boolean {
        return false;
    }

    disconnectNetwork(): void {
        this.emit("network-changed", false);
    }
}

export const OfflineMonitor = registerClass(OfflineMonitorBase, {
    typeName: "ExampleOfflineMonitor",
    implements: [Gio.Initable, Gio.NetworkMonitor],
});
