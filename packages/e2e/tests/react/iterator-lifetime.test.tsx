import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { registerClass } from "@gtkx/runtime";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const readTextIter = (iter: Gtk.TextIter): unknown[] => [iter.getChar(), iter.forwardChar(), iter.getOffset()];

const readRegionIter = ({ buffer, iter }: { buffer: GtkSource.Buffer; iter: GtkSource.RegionIter }): unknown[] => {
    const [found, start, end] = iter.getSubregion();

    return [found, buffer.getText(start, end, false)];
};

const readBitsetIter = (iter: Gtk.BitsetIter): unknown[] => [iter.next(), iter.getValue(), iter.isValid()];

it("lets a JavaScript tree model advance the caller's iterator in place", () => {
    class Rows extends GObject.Object implements Gtk.TreeModelImpl {
        vfuncIterNext(iter: Gtk.TreeIter): boolean {
            iter.stamp += 1;

            return true;
        }
    }

    const RegisteredRows = registerClass(Rows, { typeName: "GtkxAdvancingRows", implements: [Gtk.TreeModel] });
    const iter = Gtk.ListStore.new([GObject.TYPE_INT]).append();
    const stamp = iter.stamp;
    expect(new RegisteredRows().iterNext(iter)).toBe(true);
    expect(iter.stamp).toBe(stamp + 1);
});

it("keeps a text buffer alive while an iterator into it is reachable", async () => {
    const { witness, retained } = (() => {
        const buffer = new Gtk.TextBuffer();
        buffer.setText("hello", -1);

        return { witness: finalizationWitness(buffer), retained: new Set([buffer.getStartIter()]) };
    })();

    await gcUntil(() => !isNativeHandleAlive(witness), 10);
    expect(isNativeHandleAlive(witness)).toBe(true);
    expect(Array.from(retained, readTextIter)).toEqual([["h", true, 1]]);
    retained.clear();
    await gcUntil(() => !isNativeHandleAlive(witness));
    expect(isNativeHandleAlive(witness)).toBe(false);
});

it("keeps a source region alive while an iterator over it is reachable", async () => {
    const { witness, retained } = (() => {
        const buffer = new GtkSource.Buffer();
        buffer.setText("one two", -1);
        const region = GtkSource.Region.new(buffer);
        region.addSubregion(buffer.getIterAtOffset(4), buffer.getIterAtOffset(7));

        return {
            witness: finalizationWitness(region),
            retained: new Set([{ buffer, iter: region.getStartRegionIter() }]),
        };
    })();

    await gcUntil(() => !isNativeHandleAlive(witness), 10);
    expect(isNativeHandleAlive(witness)).toBe(true);
    expect(Array.from(retained, readRegionIter)).toEqual([[true, "two"]]);
    retained.clear();
    await gcUntil(() => !isNativeHandleAlive(witness));
    expect(isNativeHandleAlive(witness)).toBe(false);
});

it("keeps a bitset alive while an iterator over it is reachable", async () => {
    const { wrapper, retained } = (() => {
        const bitset = Gtk.Bitset.newRange(3, 5);
        const [found, iter, first] = Gtk.BitsetIter.initFirst(bitset);

        return { wrapper: new WeakRef(bitset), retained: new Set([{ found, iter, first }]) };
    })();

    await gcUntil(() => wrapper.deref() === undefined);
    const others = Array.from({ length: 5000 }, (_, index) => Gtk.Bitset.newRange(index * 7, 900));
    expect(wrapper.deref()).toBeUndefined();
    expect(others).toHaveLength(5000);

    expect(Array.from(retained, ({ found, iter, first }) => [found, first, ...readBitsetIter(iter)])).toEqual([
        [true, 3, [true, 4], 4, true],
    ]);
});
