import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { getInstanceType, keepAlive, quit, registerClass } from "@gtkx/runtime";

keepAlive(true);
const witnesses = Gio.ListStore.new(GObject.Object);
const action = Gio.SimpleAction.new("released", null);
const uses: Record<string, () => unknown> = {
    "a method call": () => action.getName(),
    "a property read": () => action.enabled,
    "a property write": () => {
        action.enabled = false;
    },
    "a signal connection": () => action.connect("activate", () => undefined),
    "a signal emission": () => action.emit("activate", null),
    "an argument": () => Gio.ListStore.new(GObject.Object).append(action),
    "a type query": () => getInstanceType(action),
};
const returned: Record<string, string[]> = {};

const usesThatReturn = (): string[] =>
    Object.entries(uses).flatMap(([name, use]) => {
        try {
            use();
            return [name];
        } catch {
            return [];
        }
    });

class TeardownWitnessBase extends GObject.Object {
    vfuncDispose(): void {
        returned["during quit"] = usesThatReturn();
    }
}

const TeardownWitness = registerClass(TeardownWitnessBase, { typeName: "GtkxRuntimeReleasedObjectWitness" });

witnesses.append(new TeardownWitness());
quit();
returned["after quit"] = usesThatReturn();
process.stdout.write(JSON.stringify(returned));
