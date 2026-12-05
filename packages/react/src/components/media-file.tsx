import type * as Gtk from "@gtkx/gi/gtk";
import { createElement, type ElementType, type ReactNode, type Ref, useCallback, useRef } from "react";
import type { GtkMediaFileElementProps } from "../prop-types.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";

type MediaFileProps = GtkMediaFileElementProps & { ref?: Ref<Gtk.MediaFile> | undefined };

const createMediaFileComponent =
    (Component: ElementType) =>
    ({ ref, ...props }: MediaFileProps): ReactNode => {
        const shown = useRef<Gtk.MediaFile | null>(null);
        const closeReplaced = useCallback((media: Gtk.MediaFile | null) => {
            if (media !== null && media !== shown.current) {
                shown.current?.clear();
                shown.current = media;
            }
        }, []);
        const mergedRef = useMergedRef(ref, closeReplaced);

        return createElement(Component, { ...props, ref: mergedRef, key: props.file?.getUri() });
    };

export { createMediaFileComponent };
