import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { accessibleChildren } from "./traversal.js";

/** A box in a widget's coordinates, in pixels. */
type Bounds = { x: number; y: number; width: number; height: number };

/** The label a link is in, and the offsets of the link's characters in the label's text. */
type LabelLink = { label: Gtk.Label; offsets: number[] };

const UTF8 = new TextEncoder();

/**
 * Finds the text of a label's link by asking the label which link each of its characters is in, as GTK does not tell
 * the range of a link. A link the label no longer has gets no characters.
 */
const findLabelLink = (accessible: Gtk.Accessible): LabelLink | null => {
    const label = accessible instanceof Gtk.Widget ? null : accessible.getAccessibleParent();

    if (!(label instanceof Gtk.Label)) {
        return null;
    }

    const index = [...accessibleChildren(label)].indexOf(accessible);
    const offsets = [...label.getText()].keys().filter((offset) => label.vfuncGetLinkAt(offset) === index);

    return { label, offsets: [...offsets] };
};

/** The text of a label's link, or null when the object is not one. */
const getLinkText = (accessible: Gtk.Accessible): string | null => {
    const link = findLabelLink(accessible);

    if (link === null) {
        return null;
    }

    const characters = [...link.label.getText()];

    return link.offsets.map((offset) => characters[offset]).join("");
};

/** The box of a character in a layout, whose width Pango gives as negative in right-to-left text. */
const getCharacterBounds = (layout: Pango.Layout, precedingText: string): Bounds => {
    const { x, y, width, height } = layout.indexToPos(UTF8.encode(precedingText).length);

    return { x: Math.min(x, x + width), y, width: Math.abs(width), height };
};

/**
 * The bounds of a label's link in the label, or null when the object is not a link or none of its text is shown. A link
 * that wraps has those of its first line, since the middle of all its lines can be outside it.
 */
const getLinkBounds = (accessible: Gtk.Accessible): Bounds | null => {
    const link = findLabelLink(accessible);

    if (link === null) {
        return null;
    }

    const characters = [...link.label.getText()];
    const layout = link.label.getLayout();
    const shown = link.offsets
        .map((offset) => getCharacterBounds(layout, characters.slice(0, offset).join("")))
        .filter(({ width }) => width > 0);
    const [first] = shown;

    if (first === undefined) {
        return null;
    }

    const line = shown.filter(({ y }) => y === first.y);
    const left = Math.min(...line.map(({ x }) => x));
    const right = Math.max(...line.map(({ x, width }) => x + width));
    const [layoutX, layoutY] = link.label.getLayoutOffsets();

    return {
        x: layoutX + left / Pango.SCALE,
        y: layoutY + first.y / Pango.SCALE,
        width: (right - left) / Pango.SCALE,
        height: first.height / Pango.SCALE,
    };
};

export { type Bounds, getLinkBounds, getLinkText };
