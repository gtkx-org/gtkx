import { useItemFactory, useListModel } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkLabel,
    GtkListView,
    GtkScrolledWindow,
    GtkSingleSelection,
} from "@gtkx/jsx/gtk";
import { useLayoutEffect, useRef, useState } from "react";

type Track = { id: string; title: string };

type TrackCellProps = { track: Track; listItem: Gtk.ListItem };

function TrackCell({ track, listItem }: TrackCellProps) {
    useLayoutEffect(() => {
        listItem.setAccessibleLabel(track.title);
    }, [listItem, track.title]);

    return (
        <GtkLabel
            halign={Gtk.Align.START}
            marginStart={12}
            marginEnd={12}
            marginTop={12}
            marginBottom={12}
        >
            {track.title}
        </GtkLabel>
    );
}

export function Playlist({ tracks }: { tracks: Track[] }) {
    const [playingId, setPlayingId] = useState("night");
    const playing = tracks.findIndex(({ id }) => id === playingId);
    const selection = useRef<Gtk.SingleSelection | null>(null);
    const model = useListModel(tracks, { key: (track) => track.id });
    const [factory, cells] = useItemFactory<Track>(({ item, listItem }) => (
        <TrackCell track={item} listItem={listItem} />
    ));

    useLayoutEffect(() => {
        if (playing !== -1) {
            selection.current?.setSelected(playing);
        }
    }, [playing]);

    return (
        <>
            <GtkScrolledWindow vexpand>
                <GtkListView
                    model={
                        <GtkSingleSelection
                            ref={selection}
                            model={model}
                            autoselect={false}
                            onNotifySelected={(position) => {
                                setPlayingId(tracks[position]?.id ?? playingId);
                            }}
                        />
                    }
                    factory={factory}
                />
            </GtkScrolledWindow>
            {cells}
        </>
    );
}
