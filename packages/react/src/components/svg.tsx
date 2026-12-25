import type * as Gtk from "@gtkx/gi/gtk";
import { Fragment, type ReactNode, type Ref, useCallback, useLayoutEffect, useRef } from "react";
import type { GtkSvgElementProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { useLatestRef } from "../hooks/use-latest-ref.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { loadSvg, playOnScreen } from "../utils/svg-playback.js";
import { useBuildKey } from "./element.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

type SvgProps = GtkSvgElementProps & {
    features?: Gtk.SvgFeatures | null | undefined;
    state?: number | null | undefined;
    ref?: Ref<Gtk.Svg> | undefined;
};

/**
 * Loads each SVG into an object of its own, once React has connected the handlers, so `onError` hears of its errors.
 *
 * TODO: GTK 4.22 never starts the animations of an SVG loaded into an object that has drawn another. Load into the
 * object the element has once a GTK release starts them and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/3170
 */
const createSvgComponent = (Component: NamedComponent<Props>): NamedComponent<SvgProps> => {
    const Svg = ({ playing, ref, ...source }: SvgProps): ReactNode => {
        const { bytes, resource, ...props } = source;
        const key = useBuildKey([bytes, resource, props.features]);
        const latest = useLatestRef(source);
        const loaded = useRef<Gtk.Svg | null>(null);
        const load = useCallback(
            (svg: Gtk.Svg | null) => {
                if (svg !== null && svg !== loaded.current) {
                    loaded.current = svg;
                    loadSvg(svg, latest.current);
                }
            },
            [latest],
        );
        const mergedRef = useMergedRef(load, ref);

        useLayoutEffect(
            () => (playing === true && loaded.current !== null ? playOnScreen(loaded.current) : undefined),
            [key, playing],
        );

        return <Fragment key={key}>{Component({ ...props, ref: mergedRef })}</Fragment>;
    };

    return nameComponent(Svg, Component.displayName);
};

export { createSvgComponent };
