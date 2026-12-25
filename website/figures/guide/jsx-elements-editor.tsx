import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar, AdwToolbarView } from "@gtkx/jsx/adw";
import { GtkButton, GtkScrolledWindow, GtkTextView } from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { useState } from "react";

const makeBold = (buffer: Gtk.TextBuffer) => {
    const [, start, end] = buffer.getSelectionBounds();
    const text = buffer.getText(start, end, true);

    buffer.beginUserAction();
    buffer.delete(start, end);
    buffer.insert(start, `**${text}**`, -1);
    buffer.endUserAction();
};

type EditorProps = { initialText: string; onSave: (text: string) => void };

export const Editor = ({ initialText, onSave }: EditorProps) => {
    const [buffer] = useState(() => new Gtk.TextBuffer({ text: initialText }));
    const hasSelection = useProperty(buffer, "hasSelection");

    const save = () => {
        const start = buffer.getStartIter();
        onSave(buffer.getText(start, buffer.getEndIter(), true));
    };

    return (
        <AdwToolbarView
            top={
                <AdwHeaderBar
                    start={
                        <GtkButton
                            label="Bold"
                            sensitive={hasSelection}
                            onClicked={() => makeBold(buffer)}
                        />
                    }
                    end={<GtkButton label="Save" onClicked={save} />}
                />
            }
        >
            <GtkScrolledWindow vexpand>
                <GtkTextView accessibleLabel="Document" buffer={buffer} />
            </GtkScrolledWindow>
        </AdwToolbarView>
    );
};
