import * as Gtk from "@gtkx/gi/gtk";
import { GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";

const findShortcode = (from: Gtk.TextIter) =>
    from.forwardSearch(":check:", Gtk.TextSearchFlags.TEXT_ONLY, null);

const replaceShortcodes = (buffer: Gtk.TextBuffer) => {
    let [isFound, start, end] = findShortcode(buffer.getStartIter());

    while (isFound) {
        buffer.delete(start, end);
        buffer.insert(start, "✓", -1);
        [isFound, start, end] = findShortcode(start);
    }
};

export const Editor = () => (
    <GtkTextView
        accessibleLabel="Notes"
        buffer={<GtkTextBuffer onEndUserAction={replaceShortcodes} />}
    />
);
