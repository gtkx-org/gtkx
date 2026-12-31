import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { quit, registerClass } from "@gtkx/runtime";

const Group = registerClass(class extends Gio.SimpleActionGroup {}, { typeName: "E2eQuitGroup" });

const holders = new Set<GObject.Object>();

class HolderBase extends GObject.Object {
    action: Gio.SimpleAction | null = null;
    group: Gio.SimpleActionGroup | null = null;
    peer: HolderBase | null = null;

    protected vfuncDispose(): void {
        holders.delete(this);
        process.stdout.write(`${this.action?.getName() ?? ""} of ${this.group?.listActions().length ?? 0}\n`);
    }
}

const Holder = registerClass(HolderBase, { typeName: "E2eQuitHolder" });
const group = new Group();

const addHolder = (name: string): HolderBase => {
    const holder = new Holder();
    holder.action = new Gio.SimpleAction({ name });
    holder.group = group;
    group.addAction(holder.action);
    holders.add(holder);

    return holder;
};

addHolder("alone");
const first = addHolder("first-peer");
const second = addHolder("second-peer");
first.peer = second;
second.peer = first;
quit();
