import { useItemFactory, useListModel } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkLabel,
    GtkListView,
    GtkScrolledWindow,
    GtkSingleSelection,
} from "@gtkx/jsx/gtk";
import { useLayoutEffect, useState } from "react";

type Track = { id: string; title: string };

const tracks: Track[] = [
    { id: "intro", title: "Intro" },
    { id: "harbour", title: "Harbour Lights" },
    { id: "night", title: "Night Train" },
    { id: "outro", title: "Outro" },
];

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

export function Playlist() {
    const [playingId, setPlayingId] = useState("night");
    const playing = tracks.findIndex(({ id }) => id === playingId);
    const model = useListModel(tracks, { key: (track) => track.id });
    const [factory, cells] = useItemFactory<Track>(({ item, listItem }) => (
        <TrackCell track={item} listItem={listItem} />
    ));

    return (
        <>
            <GtkScrolledWindow vexpand>
                <GtkListView
                    model={
                        <GtkSingleSelection
                            model={model}
                            selected={playing}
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
