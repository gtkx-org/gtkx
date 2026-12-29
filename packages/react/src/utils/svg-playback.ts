import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkSvgElementProps } from "../prop-types.js";
import { childMatcher } from "../reconciler/behaviors.js";
import { applyMutation } from "../reconciler/signals.js";

type SvgSource = Pick<GtkSvgElementProps, "bytes" | "resource"> & { state?: number | null | undefined };

const isSvg = childMatcher(Gtk.Svg);
const svgWidgets: WeakMap<Gtk.Svg, WeakRef<Gtk.Widget>> = new WeakMap();
const pausedStates: WeakMap<Gtk.Svg, number> = new WeakMap();

const recordSvgWidget = (parent: GObject.Object, child: GObject.Object): void => {
    if (parent instanceof Gtk.Widget && isSvg(child)) {
        svgWidgets.set(child, new WeakRef(parent));
    }
};

const loadSvg = (svg: Gtk.Svg, { bytes, resource, state }: SvgSource): void => {
    applyMutation(() => {
        if (bytes != null) {
            svg.loadFromBytes(bytes);
        } else if (resource != null) {
            svg.loadFromResource(resource);
        }

        pausedStates.set(svg, svg.getState());

        if (state != null) {
            svg.snapshot(new Gtk.Snapshot(), 1, 1);
            svg.setState(state);
        }
    });
};

const playSvg = (svg: Gtk.Svg): void => {
    applyMutation(() => {
        const state = svg.getState();
        svg.setState(pausedStates.get(svg) ?? state);
        svg.play();
        svg.setState(state);
    });
};

const pauseSvg = (svg: Gtk.Svg): void => {
    applyMutation(() => {
        svg.pause();
    });

    pausedStates.set(svg, svg.getState());
};

const playOnScreen = (svg: Gtk.Svg): (() => void) => {
    const widget = svgWidgets.get(svg)?.deref();

    const play = (): void => {
        const clock = widget?.getFrameClock() ?? null;

        if (clock !== null) {
            svg.setFrameClock(clock);
        }

        playSvg(svg);
    };

    const pause = (): void => {
        pauseSvg(svg);
    };

    if (widget?.getMapped() !== false) {
        play();
    }

    widget?.on("map", play).on("unmap", pause);

    return () => {
        widget?.off("map", play).off("unmap", pause);
        pause();
    };
};

export { loadSvg, playOnScreen, recordSvgWidget };
