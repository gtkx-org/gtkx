import * as Gio from "@gtkx/gi/gio";
import { registerClass } from "@gtkx/runtime";
import { expect, test } from "vitest";

test("a file monitor reports a created file, which has no second file", () => {
    const Monitor = registerClass(
        class Monitor extends Gio.FileMonitor {
            protected override vfuncCancel(): boolean {
                return true;
            }
        },
        { typeName: "GtkxFileMonitor" },
    );

    const created = Gio.File.newForPath("/tmp/created.txt");
    const changes: [string | null, Gio.File | null, Gio.FileMonitorEvent][] = [];
    const monitor = new Monitor();

    monitor.connect("changed", (file, otherFile, event) => {
        changes.push([file.getPath(), otherFile, event]);
    });

    monitor.emitEvent(created, null, Gio.FileMonitorEvent.CREATED);
    expect(changes).toEqual([["/tmp/created.txt", null, Gio.FileMonitorEvent.CREATED]]);
});
