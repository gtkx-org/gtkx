import * as Gtk from "@gtkx/gi/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const readTextIter = (iter: Gtk.TextIter): unknown[] => [iter.getChar(), iter.forwardChar(), iter.getOffset()];

const readBitsetIter = (iter: Gtk.BitsetIter): unknown[] => [iter.next(), iter.getValue(), iter.isValid()];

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
