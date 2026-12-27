import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { callParent, keepAlive, quit, registerClass } from "@gtkx/runtime";

keepAlive(true);
const finalized: Record<string, string> = {};

class RecorderBase extends GObject.Object {
    label = "";

    vfuncFinalize(): void {
        finalized[this.label] = GObject.typeNameFromInstance(this);
        callParent(Recorder, "vfuncFinalize", this);
    }
}

const Recorder = registerClass(RecorderBase, { typeName: "GtkxRuntimeFinalizeRecorder" });
const unowned = new Recorder();
unowned.label = "unowned";
const owned = new Recorder();
owned.label = "owned";
const owner = Gio.ListStore.new(GObject.Object);
owner.append(owned);
quit();
process.stdout.write(JSON.stringify(finalized));
