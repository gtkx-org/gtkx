import * as GObject from "@gtkx/gi/gobject";
import { quit, registerClass } from "@gtkx/runtime";

const instances = new Set<GObject.Object>();

class FailingBase extends GObject.Object {
    protected vfuncDispose(): void {
        instances.delete(this);
        process.stdout.write("disposed\n");
        throw new Error("the override failed");
    }
}

const Failing = registerClass(FailingBase, { typeName: "GtkxRuntimeQuitFailing" });
instances.add(new Failing());
instances.add(new Failing());

if (process.argv[2] === "uncaught") {
    throw new Error("the application failed");
}

try {
    quit();
} catch {
    process.stdout.write("quit threw\n");
}
