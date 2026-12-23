import * as Gtk from "@gtkx/gi/gtk";
import type { NativeGesture } from "./pointer-sequence.js";

const START_EDITING_ACTION = "editing.start";

const editableLabelFor = (text: Gtk.Label): Gtk.EditableLabel | null => {
    const owner = text.getParent()?.getParent();

    return owner instanceof Gtk.EditableLabel ? owner : null;
};

/** Whether the label shows the text of an editable label, which GTK swaps for an entry while it is edited. */
const isEditableLabelText = (label: Gtk.Label): boolean => editableLabelFor(label) !== null;

/** GTK's own click gesture of an editable label's text: a press claims the sequence and starts editing. */
const editableLabelClickGesture = (text: Gtk.Label, gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: () => {
        gesture.setState(Gtk.EventSequenceState.CLAIMED);
        editableLabelFor(text)?.activateAction(START_EDITING_ACTION, null);
    },
    released: () => undefined,
});

export { editableLabelClickGesture, isEditableLabelText };
