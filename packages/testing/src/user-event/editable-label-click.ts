import * as Gtk from "@gtkx/gi/gtk";
import type { NativeGesture } from "./pointer-sequence.js";

const START_EDITING_ACTION = "editing.start";

const editableLabelFor = (text: Gtk.Label): Gtk.EditableLabel | null => {
    const owner = text.getParent()?.getParent();

    return owner instanceof Gtk.EditableLabel ? owner : null;
};

const isEditableLabelText = (label: Gtk.Label): boolean => editableLabelFor(label) !== null;

const editableLabelClickGesture = (text: Gtk.Label, gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: () => {
        gesture.setState(Gtk.EventSequenceState.CLAIMED);
        editableLabelFor(text)?.activateAction(START_EDITING_ACTION, null);
    },
    released: () => undefined,
});

export { editableLabelClickGesture, isEditableLabelText };
