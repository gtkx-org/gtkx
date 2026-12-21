import { expect, test } from "vitest";
import { expectFixtureReleased, GObject, returnedContainers, Shapes } from "./helpers/shape-matrix.js";

const getValues = (values: { getValue: () => number }[]): number[] => values.map((value) => value.getValue());

test.each([...returnedContainers, { cell: "gptrarray<object> full, shared with C", call: Shapes.shareItems }])(
    "call.return $cell: the values stay readable after C drops what it keeps, and are released",
    async ({ call }) => {
        await expectFixtureReleased(() => {
            const values = call();
            Shapes.release();
            expect(getValues(values)).toEqual([1, 2, 3]);
            return values;
        });
    },
);

test("call.return carray-sized<paramspec> container: the param specs stay readable after C drops what it keeps, and are released", async () => {
    await expectFixtureReleased(() => {
        const params = Shapes.returnParamsContainer();
        Shapes.release();
        expect(params.map((param) => Shapes.getParamValue(param))).toEqual([1, 2, 3]);
        return params;
    });
});

test.each([
    { cell: "glist<object> none", sum: Shapes.sumItemList },
    { cell: "carray-sized<object> none", sum: Shapes.sumItemArray },
    { cell: "gptrarray<object> none", sum: Shapes.sumItemPtrArray },
])("call.in $cell: C reads every object it borrows, and they are released", async ({ sum }) => {
    await expectFixtureReleased(() => {
        const items = [1, 2, 3].map((value) => Shapes.Item.new(value));
        expect(sum(items)).toBe(6);
        return items;
    });
});

test("call.in gvalue full: C frees the value it takes, and the object the value held is released", async () => {
    await expectFixtureReleased(() => {
        const item = Shapes.Item.new(7);
        const value = new GObject.Value();
        value.init(Shapes.Item);
        value.setObject(item);
        expect(Shapes.takeValue(value)).toBe(7);
        return [item, value];
    });
});

test.each([
    { element: "guint16", sum: Shapes.sumCodesToZero, values: new Uint16Array([1, 2, 3, 4, 100, 0]) },
    { element: "guint", sum: Shapes.sumValuesToZero, values: new Uint32Array([1, 2, 3, 4, 100, 0]) },
])("call.in carray-zt<scalar> none: C reads a typed array of $element up to its end", ({ sum, values }) => {
    expect(sum(values.subarray(0, 3))).toBe(6);
    expect(sum(values.subarray(0, 4))).toBe(10);
    expect(sum(values)).toBe(110);
    expect(sum([1, 2, 3])).toBe(6);
});

test("call.in carray-sized<scalar> full: C frees the array it takes", () => {
    expect(Shapes.takeBytes([1, 2, 3, 250])).toBe(256);
});

test("call.out variant full: the caller owns the variant C hands over, and it is released", async () => {
    await expectFixtureReleased(() => {
        const variant = Shapes.outVariant(9);
        expect(variant.getUint32()).toBe(9);
        return [variant];
    });
});

test("call.out boxed-refcounted full: the caller owns the record C hands over, and it is released", async () => {
    await expectFixtureReleased(() => {
        const counted = Shapes.outCounted(4);
        expect(counted.getValue()).toBe(4);
        return [counted];
    });
});

test("call.out object none: the object C lends stays readable after C drops it, and is released", async () => {
    await expectFixtureReleased(() => {
        const item = Shapes.outItem(5);
        Shapes.release();
        expect(item.getValue()).toBe(5);
        return [item];
    });
});

test("call.out gptrarray<object> full: the caller owns the array C hands over, and its objects are released", async () => {
    await expectFixtureReleased(() => {
        const items = Shapes.outItems();
        expect(getValues(items)).toEqual([1, 2, 3]);
        return items;
    });
});

test("call.inout gptrarray<object> full: C takes the caller's array, hands back another, and the objects of both are released", async () => {
    await expectFixtureReleased(() => {
        const items = [4, 5].map((value) => Shapes.Item.new(value));
        const replacements = Shapes.replaceItems(items);
        expect(getValues([...items, ...replacements])).toEqual([4, 5, 1, 2, 3]);
        return [...items, ...replacements];
    });
});

test("call.inout boxed none: C updates the caller's record in place", () => {
    const plain = new Shapes.Plain({ value: 4 });
    Shapes.doublePlain(plain);
    expect(plain.value).toBe(8);
});

test("call.inout carray-fixed<object> none: C lends back the caller's objects in another order, and they are released", async () => {
    await expectFixtureReleased(() => {
        const items = [1, 2].map((value) => Shapes.Item.new(value));
        expect(getValues(Shapes.swapItems(items))).toEqual([2, 1]);
        return items;
    });
});

test("call.inout struct none: C updates the caller's record in place", () => {
    const record = new Shapes.Record({ value: 4 });
    expect(Shapes.shiftRecord(record)).toBe(5);
    expect(record.value).toBe(5);
});

test("call.inout gerror full: C frees the caller's error and hands back another", () => {
    expect(Shapes.replaceError(Shapes.newError(4))).toMatchObject({ code: 5, message: "replaced refused" });
});

test("call.inout ghashtable<string,scalar> full: C frees the caller's table and hands back another", () => {
    expect(
        Shapes.doubleCounts(
            new Map([
                ["1", 1],
                ["2", 2],
            ]),
        ),
    ).toEqual([
        3,
        new Map([
            ["1", 2],
            ["2", 4],
        ]),
    ]);
});

test("call.inout boxed-refcounted full: C takes the caller's record, hands back another, and both are released", async () => {
    await expectFixtureReleased(() => {
        const original = Shapes.Counted.new(4);
        const replacement = Shapes.replaceCounted(original);
        expect([original.getValue(), replacement.getValue()]).toEqual([4, 5]);
        return [original, replacement];
    });
});

test("async-finish.return glist<object> full: the caller owns the list and its objects, and they are released", async () => {
    await expectFixtureReleased(async () => {
        const items = await Shapes.itemListAsync();
        expect(getValues(items)).toEqual([1, 2, 3]);
        return items;
    });
});

test("async-finish.return gptrarray<object> full: the caller owns the array, and its objects are released", async () => {
    await expectFixtureReleased(async () => {
        const items = await Shapes.itemsAsync();
        expect(getValues(items)).toEqual([1, 2, 3]);
        return items;
    });
});

test("async-finish.return variant full: the caller owns the variant, and it is released", async () => {
    await expectFixtureReleased(async () => {
        const variant = await Shapes.variantAsync(5);
        expect(variant.getUint32()).toBe(5);
        return [variant];
    });
});

test("async-finish.return boxed-refcounted full: the caller owns the record, and it is released", async () => {
    await expectFixtureReleased(async () => {
        const counted = await Shapes.countedAsync(6);
        expect(counted.getValue()).toBe(6);
        return [counted];
    });
});

test("async-finish.out string full: the caller owns the string the finish function hands over", async () => {
    await expect(Shapes.labelAsync(3)).resolves.toBe("label 3");
});

test("async-finish.out object full: the caller owns the object the finish function hands over, and it is released", async () => {
    await expectFixtureReleased(async () => {
        const item = await Shapes.itemAsync(8);
        expect(item.getValue()).toBe(8);
        return [item];
    });
});
