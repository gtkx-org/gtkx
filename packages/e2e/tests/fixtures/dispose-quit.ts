import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { keepAlive, quit, registerClass } from "@gtkx/runtime";

const holders = new Set<GObject.Object>();

class HolderBase extends GObject.Object {
    items = Gio.ListStore.new(GObject.Object);
    itemsChanged = this.items.connect("items-changed", () => undefined);

    vfuncDispose(): void {
        holders.delete(this);
        this.items.disconnect(this.itemsChanged);
        process.stdout.write(`disposed with ${this.items.getNItems()} items`);
    }
}

const Holder = registerClass(HolderBase, { typeName: "QuitDisposeHolder" });

keepAlive(true);
holders.add(new Holder());
quit();
