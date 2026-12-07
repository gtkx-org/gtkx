import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { quit } from "@gtkx/runtime";

const mode = process.argv[2];

switch (mode) {
    case "settled": {
        const child = Gio.Subprocess.new(["sleep", "0.2"], Gio.SubprocessFlags.NONE);
        process.stdout.write((await child.waitAsync(null)) ? "WAITED\n" : "FAILED\n");
        break;
    }
    case "cancelled": {
        const child = Gio.Subprocess.new(["sleep", "5"], Gio.SubprocessFlags.NONE);
        const cancellable = new Gio.Cancellable();
        GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, 50, () => {
            cancellable.cancel();
            return GLib.SOURCE_REMOVE;
        });
        process.stdout.write(
            await child.waitAsync(cancellable).then(
                () => "WAITED\n",
                () => "CANCELLED\n",
            ),
        );
        child.forceExit();
        break;
    }
    case "quit":
        void Gio.Subprocess.new(["sleep", "0.2"], Gio.SubprocessFlags.NONE).waitAsync(null);
        quit();
        process.stdout.write("QUIT\n");
        break;
    default:
        throw new Error(`Unknown pending-promise fixture mode ${String(mode)}`);
}
