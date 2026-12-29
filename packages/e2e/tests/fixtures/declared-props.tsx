import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { GObjectProps } from "@gtkx/jsx/gobject";
import type { GtkBoxProps, GtkWidgetProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { defineBehavior } from "@gtkx/react/config";
import { registerClass } from "@gtkx/runtime";
import type { ReactNode } from "react";
import { Shelf } from "./shelf.js";

class TaggedBase extends Gtk.Widget {
    declare code: number;
}

const Tagged = registerClass(TaggedBase, {
    typeName: "GtkxE2eTagged",
    properties: { code: GObject.paramSpecInt("code", null, null, 0, 100, 0, GObject.ParamFlags.READWRITE) },
});
type Tagged = InstanceType<typeof Tagged>;

class CornerShelfBase extends Shelf {}

const CornerShelf = registerClass(CornerShelfBase, { typeName: "GtkxE2eCornerShelf" });
type CornerShelf = InstanceType<typeof CornerShelf>;

class LeafBase extends GObject.Object {
    declare owner: string;
}

const Leaf = registerClass(LeafBase, {
    typeName: "GtkxE2eLeaf",
    properties: {
        owner: GObject.paramSpecString(
            "owner",
            null,
            null,
            "",
            GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT_ONLY,
        ),
    },
});
type Leaf = InstanceType<typeof Leaf>;

class BookBase extends Gtk.Box {}

const Book = registerClass(BookBase, { typeName: "GtkxE2eBook" });
type Book = InstanceType<typeof Book>;

type TaggedProps = GtkWidgetProps<Tagged>;
type ShelfProps = GtkBoxProps<Shelf>;
type LeafProps = GObjectProps<Leaf> & { children?: ReactNode };
type TriggerProps = { label?: string };

const TaggedElement = createElementComponent<TaggedProps>("GtkxE2eTagged", Tagged);
const CornerShelfElement = createElementComponent<GtkBoxProps<CornerShelf>>("GtkxE2eCornerShelf", CornerShelf);
const LeafElement = createElementComponent<LeafProps>("GtkxE2eLeaf", Leaf);
const BookElement = createElementComponent<GtkBoxProps<Book>>("GtkxE2eBook", Book);

const leaves: WeakMap<Gtk.Widget, Leaf> = new WeakMap();

const bookLeaves = defineBehavior<Book>({
    attach: (book, child, info) => {
        if (!(child instanceof Gtk.Widget)) {
            return undefined;
        }

        book.append(child);
        leaves.set(child, new Leaf({ owner: String(info.props.owner) }));

        return child;
    },
    detach: (book, child) => {
        if (child instanceof Gtk.Widget) {
            book.remove(child);
        }
    },
    resolve: (_book, child) => (child instanceof Gtk.Widget ? (leaves.get(child) ?? null) : null),
});

const initializedLeaves: string[] = [];

const leafOwners = defineBehavior<Leaf>({
    init: (leaf) => {
        initializedLeaves.push(leaf.owner);
    },
});

export {
    Book,
    BookElement,
    bookLeaves,
    initializedLeaves,
    Leaf,
    LeafElement,
    leafOwners,
    type LeafProps,
    CornerShelf,
    CornerShelfElement,
    type ShelfProps,
    Tagged,
    TaggedElement,
    type TaggedProps,
    type TriggerProps,
};
