import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { accessibleChildren } from "./traversal.js";

type Bounds = { x: number; y: number; width: number; height: number };
type LabelLink = { label: Gtk.Label; offsets: number[] };

const UTF8 = new TextEncoder();

const findLabelLink = (accessible: Gtk.Accessible): LabelLink | null => {
    const label = accessible instanceof Gtk.Widget ? null : accessible.getAccessibleParent();

    if (!(label instanceof Gtk.Label)) {
        return null;
    }

    const index = [...accessibleChildren(label)].indexOf(accessible);
    const offsets = [...label.getText()].keys().filter((offset) => label.vfuncGetLinkAt(offset) === index);

    return { label, offsets: [...offsets] };
};

const getLinkText = (accessible: Gtk.Accessible): string | null => {
    const link = findLabelLink(accessible);

    if (link === null) {
        return null;
    }

    const characters = [...link.label.getText()];

    return link.offsets.map((offset) => characters[offset]).join("");
};

const getCharacterBounds = (layout: Pango.Layout, precedingText: string): Bounds => {
    const { x, y, width, height } = layout.indexToPos(UTF8.encode(precedingText).length);

    return { x: Math.min(x, x + width), y, width: Math.abs(width), height };
};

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
