import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkSvgElementProps } from "../prop-types.js";
import { childMatcher } from "../reconciler/behaviors.js";
import { applyMutation } from "../reconciler/signals.js";

type SvgSource = Pick<GtkSvgElementProps, "bytes" | "resource"> & { state?: number | null | undefined };

const isSvg = childMatcher(Gtk.Svg);
const svgWidgets: WeakMap<Gtk.Svg, WeakRef<Gtk.Widget>> = new WeakMap();
const pausedStates: WeakMap<Gtk.Svg, number> = new WeakMap();

/** Records `parent` for {@link playOnScreen} when it is a widget that takes an SVG, `child`, as a prop. */
const recordSvgWidget = (parent: GObject.Object, child: GObject.Object): void => {
    if (parent instanceof Gtk.Widget && isSvg(child)) {
        svgWidgets.set(child, new WeakRef(parent));
    }
};

/**
 * Loads an SVG into `svg` and shows it in `state`, or in the state it starts in.
 *
 * TODO: GTK 4.22 draws nothing in a state set before the SVG was first drawn, so this draws it first. Set only the
 * state once a GTK release draws it and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/3171
 */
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

/**
 * Plays `svg` on from the state it was paused in to the one it has.
 *
 * TODO: GTK 4.22 draws nothing once an SVG plays in a state set while it was paused. Only play it once a GTK release
 * draws that state and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/3172
 */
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

/**
 * Plays the animations of `svg` on the frame clock of the widget that takes it as a prop, whenever that widget is on
 * screen. Without such a widget, `svg` plays once it is given a frame clock. Returns a function that pauses it for good.
 */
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
