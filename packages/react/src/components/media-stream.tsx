import type * as Gtk from "@gtkx/gi/gtk";
import { Fragment, type ReactNode, type Ref, useCallback, useInsertionEffect, useRef } from "react";
import type { GtkMediaFileElementProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { applyMutation } from "../reconciler/signals.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

type MediaStreamProps = Props & { ref?: Ref<Gtk.MediaStream> | undefined };
type MediaFileProps = GtkMediaFileElementProps & { ref?: Ref<Gtk.MediaFile> | undefined };

const pauseStream = (stream: Gtk.MediaStream): void => {
    applyMutation(() => {
        stream.pause();
    });
};

const closeFile = (media: Gtk.MediaFile): void => {
    media.clear();
};

const useStreamRef = <T extends Gtk.MediaStream>(
    ref: Ref<T> | undefined,
    finishReplaced: (stream: T) => void,
): Ref<T> => {
    const shown = useRef<T | null>(null);

    const show = useCallback(
        (stream: T | null) => {
            if (stream === null || stream === shown.current) {
                return;
            }

            if (shown.current !== null) {
                finishReplaced(shown.current);
            }

            shown.current = stream;
        },
        [finishReplaced],
    );

    useInsertionEffect(
        () => () => {
            if (shown.current !== null) {
                pauseStream(shown.current);
            }
        },
        [],
    );

    return useMergedRef(ref, show);
};

const createMediaStreamComponent = (Component: NamedComponent<Props>): NamedComponent<MediaStreamProps> => {
    const MediaStream = ({ ref, ...props }: MediaStreamProps): ReactNode => {
        const streamRef = useStreamRef(ref, pauseStream);

        return Component({ ...props, ref: streamRef });
    };

    return nameComponent(MediaStream, Component.displayName);
};

const createMediaFileComponent = (Component: NamedComponent<Props>): NamedComponent<MediaFileProps> => {
    const MediaFile = ({ ref, ...props }: MediaFileProps): ReactNode => {
        const mediaRef = useStreamRef(ref, closeFile);

        return <Fragment key={props.file?.getUri()}>{Component({ ...props, ref: mediaRef })}</Fragment>;
    };

    return nameComponent(MediaFile, Component.displayName);
};

export { createMediaFileComponent, createMediaStreamComponent };
