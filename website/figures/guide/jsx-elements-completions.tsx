import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkEntry,
    GtkEventControllerFocus,
    GtkEventControllerKey,
    GtkLabel,
    GtkPopover,
} from "@gtkx/jsx/gtk";
import { createPortal, useProperty } from "@gtkx/react";
import { useState } from "react";

type CompletionsProps = { entry: Gtk.Entry; words: string[] };

function Completions({ entry, words }: CompletionsProps) {
    const text = useProperty(entry, "text");
    const [isFocused, setIsFocused] = useState(false);
    const [choice, setChoice] = useState({ text: "", index: 0 });
    const index = choice.text === text ? choice.index : 0;
    const matches = words.filter(
        (word) => text !== "" && word !== text && word.startsWith(text),
    );
    const match = matches[index % matches.length];

    return (
        <>
            <GtkEventControllerFocus onNotifyContainsFocus={setIsFocused} />
            <GtkEventControllerKey
                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                onKeyPressed={(keyval) => {
                    if (match === undefined) return false;
                    if (keyval === Gdk.KEY_Down) {
                        setChoice({ text, index: index + 1 });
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
            {isFocused &&
                match !== undefined &&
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
