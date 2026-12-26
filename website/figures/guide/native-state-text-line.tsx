import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkScrolledWindow, GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { useState } from "react";

export const TextAtLine = ({ text, line }: { text: string; line: number }) => {
    const [view, setView] = useState<Gtk.TextView | null>(null);

    useAfterLayout(view, (view) => {
        const buffer = view.getBuffer();
        const [, start] = buffer.getIterAtLine(line);
        buffer.placeCursor(start);

        GLib.idleAdd(GLib.PRIORITY_DEFAULT_IDLE, () => {
            view.scrollToMark(buffer.getInsert(), 0, true, 0, 0.5);

            return GLib.SOURCE_REMOVE;
        });
    });

    return (
        <GtkScrolledWindow vexpand>
            <GtkTextView
                ref={setView}
                wrapMode={Gtk.WrapMode.WORD}
                buffer={<GtkTextBuffer defaultText={text} />}
            />
        </GtkScrolledWindow>
    );
};
