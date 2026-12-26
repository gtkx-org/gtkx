import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkEntry,
    GtkEventControllerKey,
    GtkLabel,
    GtkPopover,
} from "@gtkx/jsx/gtk";
import { createPortal, useProperty } from "@gtkx/react";
import { useState } from "react";

type CompletionsProps = { entry: Gtk.Entry; words: string[] };

function Completions({ entry, words }: CompletionsProps) {
    const text = useProperty(entry, "text");
    const [index, setIndex] = useState(0);
    const matches = words.filter(
        (word) => text !== "" && word !== text && word.startsWith(text),
    );
    const match = matches[index % matches.length];

    return (
        <>
            <GtkEventControllerKey
                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                onKeyPressed={(keyval) => {
                    if (match === undefined) return false;
                    if (keyval === Gdk.KEY_Down) {
                        setIndex(index + 1);
                        return true;
                    }
                    if (keyval === Gdk.KEY_Tab) {
                        entry.setText(match);
                        entry.setPosition(-1);
                        return true;
                    }
                    return false;
                }}
            />
            {match !== undefined &&
                createPortal(
                    <GtkPopover
                        defaultVisible
                        autohide={false}
                        canFocus={false}
                    >
                        <GtkLabel label={match} />
                    </GtkPopover>,
                    entry,
                )}
        </>
    );
}

export function TagEntry({ tags }: { tags: string[] }) {
    const [entry, setEntry] = useState<Gtk.Entry | null>(null);

    return (
        <GtkEntry
            ref={setEntry}
            controllers={entry && <Completions entry={entry} words={tags} />}
        />
    );
}
