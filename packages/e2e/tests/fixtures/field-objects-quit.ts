import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { quit, registerClass } from "@gtkx/runtime";

class ForwardingMonitorBase extends Gio.FileMonitor {
    label = "";
    inner: Gio.FileMonitor | null = null;
    others: Gio.FileMonitor[] = [];
    owner: Gio.ListStore | null = null;

    protected override vfuncCancel(): boolean {
        const results = [this.inner, ...this.others].flatMap((monitor) => monitor?.cancel() ?? []);
        process.stdout.write(`${[this.label, ...results].join(" ")}\n`);

        return true;
    }
}

const ForwardingMonitor = registerClass(ForwardingMonitorBase, { typeName: "E2eQuitForwardingMonitor" });
const monitors = new Gio.ListStore({ itemType: GObject.TYPE_OBJECT });

const watchTemporaryFolder = (): Gio.FileMonitor =>
    Gio.File.newForPath(GLib.getTmpDir()).monitorDirectory(Gio.FileMonitorFlags.NONE, null);

const addMonitor = (label: string): ForwardingMonitorBase => {
    const monitor = new ForwardingMonitor();
    monitor.label = label;
    monitors.append(monitor);

    return monitor;
};

const nested = new ForwardingMonitor();
nested.label = "nested";
nested.inner = watchTemporaryFolder();
addMonitor("direct").inner = watchTemporaryFolder();
addMonitor("array").others = [watchTemporaryFolder(), watchTemporaryFolder()];
addMonitor("registered").inner = nested;
addMonitor("cyclic").owner = monitors;
quit();
