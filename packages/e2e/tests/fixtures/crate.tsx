import type { ReactElement } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkBoxProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { defineBehavior } from "@gtkx/react/config";
import { registerClass } from "@gtkx/runtime";

type LidProps = { lid?: Gtk.Widget | ReactElement };

class CrateBase extends Gtk.Box {
    builtWith: LidProps["lid"];
}

const Crate = registerClass(CrateBase, { typeName: "GtkxE2eCrate" });
type Crate = InstanceType<typeof Crate>;

const OpenCrate = registerClass(class extends CrateBase {}, { typeName: "GtkxE2eOpenCrate" });

type CrateProps = GtkBoxProps<Crate> & LidProps;

const CrateElement = createElementComponent<CrateProps>("GtkxE2eCrate", Crate);
const OpenCrateElement = createElementComponent<CrateProps>("GtkxE2eOpenCrate", OpenCrate);

const createdLids: LidProps["lid"][] = [];

const building = (cls: typeof Crate) =>
    defineBehavior<Crate, CrateProps>({
        create: ({ lid }) => {
            const crate = new cls();
            crate.builtWith = lid;
            createdLids.push(lid);

            return crate;
        },
        constructOnly: ["lid"],
    });

const crateLid = building(Crate);
const openCrateLid = building(OpenCrate);

const attachedLid = defineBehavior<Crate, CrateProps>({
    attach: (crate, child, { slot }) => {
        if (slot !== "lid" || !(child instanceof Gtk.Widget)) {
            return undefined;
        }

        crate.prepend(child);

        return true;
    },
    detach: (crate, child) => {
        if (child instanceof Gtk.Widget) {
            crate.remove(child);
        }
    },
});

export { attachedLid, Crate, CrateElement, crateLid, createdLids, OpenCrateElement, openCrateLid };
