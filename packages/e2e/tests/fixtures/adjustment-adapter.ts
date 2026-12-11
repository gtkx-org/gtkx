import type { ReactElement } from "react";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { defineBehavior } from "@gtkx/react/config";
import { registerClass } from "@gtkx/runtime";

class AdjustmentAdapterBase extends GObject.Object {
    #adjustment: Gtk.Adjustment | null = null;

    get adjustment(): Gtk.Adjustment | null {
        return this.#adjustment;
    }

    adapt(adjustment: Gtk.Adjustment): void {
        this.#adjustment = adjustment;
    }
}

const AdjustmentAdapter = registerClass(AdjustmentAdapterBase, {
    typeName: "GtkxE2eAdjustmentAdapter",
    properties: {
        adjustment: GObject.paramSpecObject("adjustment", null, null, Gtk.Adjustment, GObject.ParamFlags.READABLE),
    },
});

type AdjustmentAdapter = InstanceType<typeof AdjustmentAdapter>;

type AdjustmentAdapterProps = { adjustment?: Gtk.Adjustment | ReactElement };

const adaptAdjustment = defineBehavior<AdjustmentAdapter, AdjustmentAdapterProps>({
    create: ({ adjustment }) => {
        const adapter = new AdjustmentAdapter();

        if (adjustment instanceof Gtk.Adjustment) {
            adapter.adapt(adjustment);
        }

        return adapter;
    },
    constructOnly: ["adjustment"],
});

export { AdjustmentAdapter, type AdjustmentAdapterProps, adaptAdjustment };
