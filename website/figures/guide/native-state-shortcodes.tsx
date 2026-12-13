import * as Gtk from "@gtkx/gi/gtk";
import { GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";

const replaceShortcodes = (buffer: Gtk.TextBuffer) => {
    const [isFound, start, end] = buffer
        .getStartIter()
        .forwardSearch(":check:", Gtk.TextSearchFlags.TEXT_ONLY, null);

    if (isFound) {
        buffer.delete(start, end);
        buffer.insert(start, "✓", -1);
    }
};

export const Editor = () => (
    <GtkTextView
        accessibleLabel="Notes"
        buffer={<GtkTextBuffer onEndUserAction={replaceShortcodes} />}
    />
);
