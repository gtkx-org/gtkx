import * as Gtk from "@gtkx/gi/gtk";
import { callParent, quit, registerClass } from "@gtkx/runtime";

Gtk.init();

class PanelBase extends Gtk.Box {
    label = new Gtk.Label();

    protected vfuncDispose(): void {
        process.stdout.write(`disposed as parent: ${this.label.getParent() === this}\n`);
        this.remove(this.label);
        callParent(PanelBase, "vfuncDispose", this);
    }
}

const Panel = registerClass(PanelBase, { typeName: "E2eQuitPanel" });
const box = new Gtk.Box();
const panel = new Panel();
panel.append(panel.label);
box.append(panel);
quit();
