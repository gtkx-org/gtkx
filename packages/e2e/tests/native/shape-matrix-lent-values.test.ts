import { registerClass } from "@gtkx/runtime";
import { expect, test } from "vitest";
import { drainGC, expectReleased } from "./helpers/memory.js";
import {
    expectFixtureReleased,
    type Field,
    GLib,
    GObject,
    type GValue,
    type SenderSignals,
    Shapes,
    type Value,
    type Variant,
} from "./helpers/shape-matrix.js";

const seen: number[] = [];
const received: object[] = [];

const labels = new Map([
    ["1", "1"],
    ["2", "2"],
    ["3", "3"],
]);

const Receiver = registerClass(
    class extends GObject.Object {
        vfuncCountedNone(counted: Value) {
            see(receive(counted).getValue());
        }

        vfuncCountedFull(counted: Value) {
            see(receive(counted).getValue());
        }

        vfuncPlainNone(plain: Field) {
            see(receive(plain).value);
        }

        vfuncPlainFull(plain: Field) {
            see(receive(plain).value);
        }

        vfuncVariantNone(variant: Variant) {
            see(receive(variant).getUint32());
        }

        vfuncRecordNone(record: Field) {
            see(receive(record).value);
        }

        vfuncErrorNone(error: { code: number }) {
            see(receive(error).code);
        }

        vfuncTokenNone(token: Value) {
            see(receive(token).getValue());
        }

        vfuncListItemNone(items: Value[]) {
            see(...readValues(items));
        }

        vfuncListLabelNone(labels: string[]) {
            see(...labels.map(Number));
        }

        vfuncListCountedNone(counteds: Value[]) {
            see(...readValues(counteds));
        }

        vfuncStrvNone(strv: string[]) {
            see(...strv.map(Number));
        }

        vfuncByteArrayNone(bytes: Iterable<number>) {
            see(...bytes);
        }

        vfuncArrayPlainNone(plains: Field[]) {
            see(...readFields(plains));
        }

        vfuncArrayRecordNone(records: Field[]) {
            see(...readFields(records));
        }

        vfuncArrayValueNone(values: number[]) {
            see(...values);
        }

        vfuncPlainsNone(plains: Field[]) {
            see(...readFields(plains));
        }

        vfuncSizedPlainsNone(plains: Field[]) {
            see(...readFields(plains));
        }

        vfuncSizedItemsNone(items: Value[]) {
            see(...readValues(items));
        }

        vfuncSizedGvaluesNone(values: GValue[]) {
            see(...values.map((value) => Number(receive(value).getString())));
        }

        vfuncGvalueTableNone(table: Map<string, GValue>) {
            see(sumEntries([...table].map(([key, value]) => [key, receive(value).getString()])));
        }

        vfuncParamNone(param: object) {
            see(Shapes.getParamValue(receive(param)));
        }

        vfuncFloatingUnowned(unowned: Value) {
            see(receive(unowned).getValue());
        }

        vfuncFloatingVariant(variant: Variant) {
            see(receive(variant).getUint32());
        }

        vfuncReplaceCounted(counted: Value) {
            see(receive(counted).getValue());

            return receive(Shapes.Counted.new(counted.getValue() + 1));
        }

        vfuncReplaceStrv(strv: string[]) {
            see(...strv.map(Number));

            return strv.map((label) => String(Number(label) * 10));
        }

        vfuncFillRecords(records: Field[]) {
            for (const [index, record] of records.entries()) {
                receive(record).value = (index + 1) * 10;
            }
        }

        vfuncFillPlainFull(plain: Field) {
            receive(plain);

            return receive(new Shapes.Plain({ value: 84 }));
        }
    },
    { typeName: "GtkxShapesJsReceiver", implements: [Shapes.Receiver] },
);

const see = (...values: number[]): void => {
    seen.push(...values);
};

const receive = <T extends object>(value: T): T => {
    received.push(value);

    return value;
};

const readValues = (values: Value[]) => values.map((value) => receive(value).getValue());
const readFields = (fields: Field[]) => fields.map((field) => receive(field).value);

const sumEntries = (entries: Iterable<[string, string]>) =>
    [...entries].reduce((sum, [key, value]) => sum + Number(key) + Number(value), 0);

const collectCriticals = async (run: () => Promise<void>): Promise<string[]> => {
    const criticals: string[] = [];

    const handler = GLib.logSetHandler("GLib", GLib.LogLevelFlags.LEVEL_CRITICAL, (_domain, _level, message) => {
        criticals.push(message);
    });

    try {
        await run();
    } finally {
        GLib.logRemoveHandler("GLib", handler);
    }

    return criticals;
};

const sendTo = <K extends keyof SenderSignals>(signal: K, handler: SenderSignals[K]) => {
    const sender = receive(Shapes.Sender.new());
    sender.connect(signal, handler);

    return sender;
};

test.each([
    { cell: "boxed-refcounted none", hand: Shapes.handCountedNone, read: [51], result: 51 },
    { cell: "boxed-refcounted full", hand: Shapes.handCountedFull, read: [52], result: 52 },
    { cell: "boxed none", hand: Shapes.handPlainNone, read: [53], result: 53 },
    { cell: "boxed full", hand: Shapes.handPlainFull, read: [54], result: 54 },
    { cell: "variant none", hand: Shapes.handVariantNone, read: [55], result: 55 },
    { cell: "struct none", hand: Shapes.handRecordNone, read: [56], result: 56 },
    { cell: "gerror none", hand: Shapes.handErrorNone, read: [57], result: 57 },
    { cell: "fundamental none", hand: Shapes.handTokenNone, read: [58], result: 58 },
    { cell: "glist<object> none", hand: Shapes.handListItemNone, read: [1, 2, 3], result: 6 },
    { cell: "glist<string> none", hand: Shapes.handListLabelNone, read: [1, 2, 3], result: 6 },
    { cell: "glist<boxed-refcounted> none", hand: Shapes.handListCountedNone, read: [1, 2, 3], result: 6 },
    { cell: "carray-zt<string> none", hand: Shapes.handStrvNone, read: [1, 2, 3], result: 6 },
    { cell: "gbytearray<scalar> none", hand: Shapes.handByteArrayNone, read: [1, 2, 3], result: 6 },
    { cell: "garray<boxed> none", hand: Shapes.handArrayPlainNone, read: [1, 2, 3], result: 6 },
    { cell: "garray<struct> none", hand: Shapes.handArrayRecordNone, read: [1, 2, 3], result: 6 },
    { cell: "garray<scalar> none", hand: Shapes.handArrayValueNone, read: [1, 2, 3], result: 6 },
    { cell: "carray-zt<boxed> none", hand: Shapes.handPlainsNone, read: [1, 2, 3], result: 6 },
    { cell: "carray-sized<boxed> none", hand: Shapes.handSizedPlainsNone, read: [1, 2, 3], result: 6 },
    { cell: "carray-sized<object> none", hand: Shapes.handSizedItemsNone, read: [1, 2, 3], result: 6 },
    { cell: "carray-sized<gvalue> none", hand: Shapes.handSizedGvaluesNone, read: [1, 2, 3], result: 6 },
    { cell: "ghashtable<string,gvalue> none", hand: Shapes.handGvalueTableNone, read: [12], result: 12 },
    { cell: "paramspec none", hand: Shapes.handParamNone, read: [74], result: 74 },
])(
    "vfunc.in $cell: the JavaScript vfunc reads what C gives it, C still reads it afterwards, and all of it is released",
    async ({ hand, read, result }) => {
        await expectFixtureReleased(() => {
            expect(hand(receive(new Receiver()))).toBe(result);
            expect(seen.splice(0)).toEqual(read);

            return received.splice(0);
        });
    },
);

test.each([
    {
        cell: "gvalue none",
        hand: () => Shapes.handGvalueToFunc((value) => see(receive(receive(value).getObject()).getValue())),
        read: [61],
        result: 61,
    },
    {
        cell: "boxed full",
        hand: () => Shapes.handPlainToFunc((plain) => see(receive(plain).value)),
        read: [62],
        result: 62,
    },
    {
        cell: "boxed-refcounted full",
        hand: () => Shapes.handCountedToFunc((counted) => see(receive(counted).getValue())),
        read: [63],
        result: 63,
    },
    {
        cell: "object full",
        hand: () => Shapes.handItemToFunc((item) => see(receive(item).getValue())),
        read: [64],
        result: 64,
    },
    {
        cell: "gptrarray<object> full",
        hand: () => Shapes.handItemsToFunc((items) => see(...readValues(items))),
        read: [1, 2, 3],
        result: 6,
    },
    {
        cell: "variant none",
        hand: () => Shapes.handVariantToFunc((variant) => see(receive(variant).getUint32())),
        read: [65],
        result: 65,
    },
    {
        cell: "ghashtable<string,string> none",
        hand: () => Shapes.handLabelTableToFunc((table) => see(sumEntries(table))),
        read: [12],
        result: 12,
    },
    {
        cell: "ghashtable<string,gvalue> none",
        hand: () =>
            Shapes.handGvalueTableToFunc((table) =>
                see(sumEntries([...table].map(([key, value]) => [key, receive(value).getString()]))),
            ),
        read: [12],
        result: 12,
    },
    {
        cell: "carray-sized<boxed> none",
        hand: () => Shapes.handPlainsToFunc((plains) => see(...readFields(plains))),
        read: [1, 2, 3],
        result: 6,
    },
    {
        cell: "fundamental none",
        hand: () => Shapes.handTokenToFunc((token) => see(receive(token).getValue())),
        read: [66],
        result: 66,
    },
])(
    "callback.in $cell: the JavaScript callback reads what C gives it, C still reads it afterwards, and all of it is released",
    async ({ hand, read, result }) => {
        await expectFixtureReleased(() => {
            expect(hand()).toBe(result);
            expect(seen.splice(0)).toEqual(read);

            return received.splice(0);
        });
    },
);

test.each([
    {
        cell: "gvalue none",
        hand: () =>
            Shapes.handGvalueToHandlers(
                sendTo("gvalue", (value) => see(receive(receive(value).getObject()).getValue())),
            ),
        read: [71],
        result: 71,
    },
    {
        cell: "gptrarray<object> none",
        hand: () => Shapes.handPtrArrayItemToHandlers(sendTo("ptr-array-item", (items) => see(...readValues(items)))),
        read: [1, 2, 3],
        result: 6,
    },
    {
        cell: "carray-sized<object> none",
        hand: () => Shapes.handSizedItemsToHandlers(sendTo("sized-items", (items) => see(...readValues(items)))),
        read: [1, 2, 3],
        result: 6,
    },
    {
        cell: "glist<boxed-refcounted> none",
        hand: () =>
            Shapes.handListCountedToHandlers(sendTo("list-counted", (counteds) => see(...readValues(counteds)))),
        read: [1, 2, 3],
        result: 6,
    },
    {
        cell: "carray-zt<scalar> none",
        hand: () => Shapes.handValuesToHandlers(sendTo("values", (values) => see(...values))),
        read: [1, 2, 3],
        result: 6,
    },
    {
        cell: "ghashtable<string,string> none",
        hand: () => Shapes.handLabelTableToHandlers(sendTo("label-table", (table) => see(sumEntries(table)))),
        read: [12],
        result: 12,
    },
])(
    "signal.arg $cell: the JavaScript handler reads what C emits, C still reads it afterwards, and all of it is released",
    async ({ hand, read, result }) => {
        await expectFixtureReleased(() => {
            expect(hand()).toBe(result);
            expect(seen.splice(0)).toEqual(read);

            return received.splice(0);
        });
    },
);

test.each([
    {
        position: "vfunc.inout",
        cell: "boxed-refcounted full",
        hand: () => Shapes.handReplaceCounted(receive(new Receiver())),
        read: [81],
        result: 82,
    },
    {
        position: "vfunc.inout",
        cell: "carray-zt<string> full",
        hand: () => Shapes.handReplaceStrv(receive(new Receiver())),
        read: [1, 2, 3],
        result: 60,
    },
    {
        position: "vfunc.out-caller-allocated",
        cell: "carray-sized<struct> none",
        hand: () => Shapes.handFillRecords(receive(new Receiver())),
        read: [],
        result: 60,
    },
    {
        position: "vfunc.out-caller-allocated",
        cell: "boxed full",
        hand: () => Shapes.handFillPlainFull(receive(new Receiver())),
        read: [],
        result: 84,
    },
    {
        position: "signal.out-caller-allocated",
        cell: "gvalue none",
        hand: () =>
            Shapes.handFillGvalueToHandlers(
                sendTo("fill-gvalue", (value) => {
                    receive(value).init(Shapes.Item);
                    value.setObject(receive(Shapes.Item.new(85)));
                }),
            ),
        read: [],
        result: 85,
    },
])(
    "$position $cell: C reads what the JavaScript handler writes to the slot or storage C gives it, and all of it is released",
    async ({ hand, read, result }) => {
        await expectFixtureReleased(() => {
            expect(hand()).toBe(result);
            expect(seen.splice(0)).toEqual(read);

            return received.splice(0);
        });
    },
);

test.each([
    { position: "vfunc.in", hand: () => Shapes.handFloatingUnowned(receive(new Receiver())), value: 59 },
    {
        position: "callback.in",
        hand: () => Shapes.handFloatingUnownedToFunc((unowned) => see(receive(unowned).getValue())),
        value: 67,
    },
    {
        position: "signal.arg",
        hand: () =>
            Shapes.handFloatingUnownedToHandlers(
                sendTo("floating-unowned", (unowned) => see(receive(unowned).getValue())),
            ),
        value: 72,
    },
])(
    "$position object none, floating: the handler takes a reference of its own and leaves C the floating one",
    async ({ hand, value }) => {
        await expectFixtureReleased(() => {
            expect(hand()).toEqual([value, true]);
            expect(seen.splice(0)).toEqual([value]);

            return received.splice(0);
        });
    },
);

test.each([
    { position: "vfunc.in", hand: () => Shapes.handFloatingVariant(receive(new Receiver())), value: 60 },
    {
        position: "callback.in",
        hand: () => Shapes.handFloatingVariantToFunc((variant) => see(receive(variant).getUint32())),
        value: 68,
    },
    {
        position: "signal.arg",
        hand: () =>
            Shapes.handFloatingVariantToHandlers(
                sendTo("floating-variant", (variant) => see(receive(variant).getUint32())),
            ),
        value: 73,
    },
])(
    "$position variant none, floating: the floating reference is sunk as GLib sinks a variant it keeps, and C keeps its own",
    async ({ hand, value }) => {
        await expectFixtureReleased(() => {
            expect(hand()).toEqual([value, false]);
            expect(seen.splice(0)).toEqual([value]);

            return received.splice(0);
        });
    },
);

test("property.get ghashtable<string,string> full: every read returns the table and no read logs a critical", async () => {
    const holder = Shapes.Holder.new();

    const criticals = await collectCriticals(async () => {
        for (let read = 0; read < 5; read++) {
            expect(holder.labels).toEqual(labels);
        }

        await drainGC();
    });

    expect(criticals).toEqual([]);
});

test("property.get ghashtable<string,string> full by name: GObject.getProperty returns the table and logs no critical", async () => {
    const holder = Shapes.Holder.new();

    const criticals = await collectCriticals(async () => {
        for (let read = 0; read < 5; read++) {
            expect(GObject.getProperty(holder, "labels")).toEqual(labels);
        }

        await drainGC();
    });

    expect(criticals).toEqual([]);
});

test("property.set ghashtable<string,string> full by name: GObject.setProperty writes the table of an object only a factory creates", () => {
    const holder = Shapes.Holder.new();
    GObject.setProperty(holder, "labels", new Map([["4", "5"]]));
    expect(holder.labels).toEqual(new Map([["4", "5"]]));
    GObject.setProperty(holder, "labels", null);
    expect(holder.labels).toBeNull();
});

test.each([
    { property: "items", cell: "object", create: Shapes.Item.new },
    { property: "counteds", cell: "boxed-refcounted", create: Shapes.Counted.new },
    { property: "plains", cell: "boxed", create: (value: number) => new Shapes.Plain({ value }) },
] as const)(
    "property.get and property.set gptrarray<$cell> none: reads own their elements and C keeps the elements written",
    async ({ property, create }) => {
        await expectFixtureReleased(() => {
            const holder = receive(Shapes.Holder.new());
            const read = () => holder[property]?.map((value) => receive(value).getValue());
            const readByName = () => GObject.getProperty(holder, property)?.map((value) => receive(value).getValue());

            expect([read(), readByName()]).toEqual([
                [1, 2, 3],
                [1, 2, 3],
            ]);

            holder[property] = [create(4), create(5)];
            expect(read()).toEqual([4, 5]);
            GObject.setProperty(holder, property, [create(6)]);
            expect(readByName()).toEqual([6]);
            holder[property] = null;
            expect([holder[property], GObject.getProperty(holder, property)]).toEqual([null, null]);

            return received.splice(0);
        });
    },
);

test("property.get and property.set gptrarray<string> none: reads copy the strings and C keeps the strings written", () => {
    const holder = Shapes.Holder.new();

    expect([holder.names, GObject.getProperty(holder, "names")]).toEqual([
        ["1", "2", "3"],
        ["1", "2", "3"],
    ]);

    holder.names = ["4", "5"];
    expect(holder.names).toEqual(["4", "5"]);
    GObject.setProperty(holder, "names", ["6"]);
    expect(holder.names).toEqual(["6"]);
});

test("an object its library never initialized is kept, since its finalizer may read what only init sets", async () => {
    const Subclass = registerClass(class extends Shapes.Holder {}, {
        typeName: `GtkxUninitializedHolder${String(process.pid)}`,
    });

    const abandoned = new WeakRef(new Subclass());
    await drainGC();
    expect(abandoned.deref()?.init(null)).toBe(true);
    await expectReleased(() => [abandoned.deref()].filter((holder) => holder !== undefined));
});
