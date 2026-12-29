import type * as Gtk from "@gtkx/gi/gtk";
import { Fragment, type ReactNode, type Ref, useCallback, useInsertionEffect, useRef } from "react";
import type { GtkMediaFileElementProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { applyMutation } from "../reconciler/signals.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

type MediaFileProps = GtkMediaFileElementProps & { ref?: Ref<Gtk.MediaFile> | undefined };

const createMediaFileComponent = (Component: NamedComponent<Props>): NamedComponent<MediaFileProps> => {
    const MediaFile = ({ ref, ...props }: MediaFileProps): ReactNode => {
        const shown = useRef<Gtk.MediaFile | null>(null);

        const closeReplaced = useCallback((media: Gtk.MediaFile | null) => {
            if (media !== null && media !== shown.current) {
                shown.current?.clear();
                shown.current = media;
            }
        }, []);

        const mergedRef = useMergedRef(ref, closeReplaced);

        useInsertionEffect(
            () => () => {
                applyMutation(() => shown.current?.pause());
            },
            [],
        );

        return <Fragment key={props.file?.getUri()}>{Component({ ...props, ref: mergedRef })}</Fragment>;
    };

    return nameComponent(MediaFile, Component.displayName);
};

export { createMediaFileComponent };
