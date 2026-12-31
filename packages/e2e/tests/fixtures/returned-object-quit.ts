import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { quit, registerClass } from "@gtkx/runtime";

const actions = new Gio.ListStore({ itemType: GObject.TYPE_OBJECT });
const holders = new Set<GObject.Object>();
actions.append(new Gio.SimpleAction({ name: "save" }));

class HolderBase extends GObject.Object {
    protected vfuncDispose(): void {
        const action = actions.getItem(0);
        actions.removeAll();
        holders.delete(this);

        if (action instanceof Gio.SimpleAction) {
            process.stdout.write(`removed ${action.getName()}`);
        }
    }
}

const Holder = registerClass(HolderBase, { typeName: "E2eQuitReader" });
holders.add(new Holder());
quit();
