import * as Gdk from "@gtkx/gi/gdk";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, registerClass } from "@gtkx/runtime";
import { getSharedClass } from "@gtkx/runtime/internal";
import type { TextViewOverlayPosition } from "../prop-types.js";

const OVERLAY_CHILD_TYPE = "GtkxTextViewOverlayChild";
const layers: WeakMap<Gtk.TextView, Gtk.Box> = new WeakMap();

const overlayChildren = (layer: Gtk.Widget): { widget: Gtk.Widget; placement: OverlayChild }[] => {
    const manager = layer.getLayoutManager();
    const children = [];

    for (let widget = layer.getFirstChild(); widget !== null; widget = widget.getNextSibling()) {
        const placement = manager?.getLayoutChild(widget);

        if (placement instanceof OverlayChildClass && widget.shouldLayout()) {
            children.push({ widget, placement });
        }
    }

    return children;
};

const createLayer = (view: Gtk.TextView): Gtk.Box => {
    const layer = new OverlayLayerClass({ layoutManager: new OverlayLayoutClass() });
    let clock: Gdk.FrameClock | null = null;

    const moveChildren = (): void => {
        const parent = layer.getAncestor(getClassType(Gtk.TextView));

        if (!(parent instanceof Gtk.TextView)) {
            return;
        }

        let hasMoved = false;

        for (const { placement } of overlayChildren(layer)) {
            hasMoved = placement.move(parent) || hasMoved;
        }

        if (hasMoved) {
            layer.queueAllocate();
        }
    };

    const moveAfterLayout = (): void => {
        clock?.off("layout", moveChildren).once("layout", moveChildren, true).requestPhase(Gdk.FrameClockPhase.LAYOUT);
    };

    layer.on("map", () => {
        clock = layer.getFrameClock();
        clock?.on("before-paint", moveAfterLayout);
        moveAfterLayout();
    });

    layer.on("unmap", () => {
        clock?.off("before-paint", moveAfterLayout).off("layout", moveChildren);
        clock = null;
    });

    view.addOverlay(layer, 0, 0);

    return layer;
};

const overlayLayer = (view: Gtk.TextView): Gtk.Box => layers.getOrInsertComputed(view, createLayer);

class OverlayChild extends Gtk.LayoutChild {
    position: ((view: Gtk.TextView) => TextViewOverlayPosition) | null = null;
    x = 0;
    y = 0;

    move(view: Gtk.TextView): boolean {
        const { x, y } = this.position?.(view) ?? { x: 0, y: 0 };
        const hasMoved = !Object.is(x, this.x) || !Object.is(y, this.y);
        this.x = x;
        this.y = y;

        return hasMoved;
    }
}

class OverlayLayer extends Gtk.Box {
    protected override vfuncContains(): boolean {
        return false;
    }
}

class OverlayLayout extends Gtk.LayoutManager {
    protected override vfuncCreateLayoutChild(_layer: Gtk.Widget, childWidget: Gtk.Widget): Gtk.LayoutChild {
        return new OverlayChildClass({ layoutManager: this, childWidget });
    }

    protected override vfuncMeasure(layer: Gtk.Widget, orientation: Gtk.Orientation): [number, number, number, number] {
        const sizes = overlayChildren(layer).map(({ widget }) => widget.measure(orientation, -1)[0]);
        const size = Math.max(0, ...sizes);

        return [size, size, -1, -1];
    }

    protected override vfuncAllocate(layer: Gtk.Widget): void {
        for (const { widget, placement } of overlayChildren(layer)) {
            const [{ width, height }] = widget.getPreferredSize();
            const origin = new Graphene.Point({ x: placement.x, y: placement.y });
            widget.allocate(width, height, -1, new Gsk.Transform().translate(origin));
        }
    }
}

const OverlayChildClass = getSharedClass(Symbol.for("gtkx.react.text-view-overlay-child"), OverlayChild, () =>
    registerClass(OverlayChild, { typeName: OVERLAY_CHILD_TYPE }),
);

const OverlayLayerClass = getSharedClass(Symbol.for("gtkx.react.text-view-overlay-layer"), OverlayLayer, () =>
    registerClass(OverlayLayer, { typeName: "GtkxTextViewOverlayLayer" }),
);

const OverlayLayoutClass = getSharedClass(Symbol.for("gtkx.react.text-view-overlay-layout"), OverlayLayout, () =>
    registerClass(OverlayLayout, { typeName: "GtkxTextViewOverlayLayout" }),
);

export { OVERLAY_CHILD_TYPE, type OverlayChild, overlayLayer };
