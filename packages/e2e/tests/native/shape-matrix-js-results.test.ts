import { registerClass } from "@gtkx/runtime";
import { expect, test } from "vitest";
import { expectFixtureReleased, GObject, Shapes } from "./helpers/shape-matrix.js";

const labels = ["1", "2", "3"];
const items = (values: number[]) => values.map((value) => Shapes.Item.new(value));

const Provider = registerClass(
    class extends GObject.Object {
        vfuncCountedFull() {
            return Shapes.Counted.new(11);
        }

        vfuncCountedNone() {
            return Shapes.Counted.new(12);
        }

        vfuncPlainFull() {
            return new Shapes.Plain({ value: 13 });
        }

        vfuncPlainNone() {
            return new Shapes.Plain({ value: 14 });
        }

        vfuncVariantFull() {
            return Shapes.newVariant(15);
        }

        vfuncVariantNone() {
            return Shapes.newVariant(16);
        }

        vfuncListItemFull() {
            return items([1, 2, 3]);
        }

        vfuncListItemContainer() {
            return items([1, 2, 3]);
        }

        vfuncPtrArrayItemFull() {
            return items([1, 2, 3]);
        }

        vfuncStrvFull() {
            return labels;
        }

        vfuncValuesFull() {
            return [1, 2, 3];
        }

        vfuncClosureFull() {
            return () => 17;
        }

        vfuncParamNone() {
            return Shapes.newParam(18);
        }

        vfuncValueFull() {
            const value = new GObject.Value();
            value.init(Shapes.Item);
            value.setObject(Shapes.Item.new(19));
            return value;
        }

        vfuncOutLabelFull() {
            return "21";
        }

        vfuncOutLabelNone() {
            return "22";
        }

        vfuncOutCountedFull() {
            return Shapes.Counted.new(23);
        }

        vfuncOutVariantFull() {
            return Shapes.newVariant(24);
        }

        vfuncOutStrvFull() {
            return labels;
        }

        vfuncOutVariantTableFull() {
            return new Map(labels.map((label) => [label, Shapes.newVariant(Number(label))]));
        }

        vfuncOutItemTableFull() {
            return new Map(labels.map((label) => [label, Shapes.Item.new(Number(label))]));
        }

        vfuncOutItemsContainer() {
            return items([1, 2, 3]);
        }

        vfuncFillPlain() {
            return new Shapes.Plain({ value: 25 });
        }

        vfuncFillRecord() {
            return new Shapes.Record({ value: 26 });
        }
    },
    { typeName: "GtkxShapesJsProvider", implements: [Shapes.Provider] },
);

test.each([
    { cell: "vfunc.return boxed-refcounted full", use: Shapes.useCountedFull, result: 11 },
    { cell: "vfunc.return boxed-refcounted none", use: Shapes.useCountedNone, result: 12 },
    { cell: "vfunc.return boxed full", use: Shapes.usePlainFull, result: 13 },
    { cell: "vfunc.return boxed none", use: Shapes.usePlainNone, result: 14 },
    { cell: "vfunc.return variant full", use: Shapes.useVariantFull, result: 15 },
    { cell: "vfunc.return variant none", use: Shapes.useVariantNone, result: 16 },
    { cell: "vfunc.return glist<object> full", use: Shapes.useListItemFull, result: 6 },
    { cell: "vfunc.return glist<object> container", use: Shapes.useListItemContainer, result: 6 },
    { cell: "vfunc.return gptrarray<object> full", use: Shapes.usePtrArrayItemFull, result: 6 },
    { cell: "vfunc.return carray-zt<string> full", use: Shapes.useStrvFull, result: 6 },
    { cell: "vfunc.return carray-sized<scalar> full", use: Shapes.useValuesFull, result: 6 },
    { cell: "vfunc.return closure full", use: Shapes.useClosureFull, result: 17 },
    { cell: "vfunc.return paramspec none", use: Shapes.useParamNone, result: 18 },
    { cell: "vfunc.return gvalue full", use: Shapes.useValueFull, result: 19 },
    { cell: "vfunc.out string full", use: Shapes.useOutLabelFull, result: 21 },
    { cell: "vfunc.out string none", use: Shapes.useOutLabelNone, result: 22 },
    { cell: "vfunc.out boxed-refcounted full", use: Shapes.useOutCountedFull, result: 23 },
    { cell: "vfunc.out variant full", use: Shapes.useOutVariantFull, result: 24 },
    { cell: "vfunc.out carray-zt<string> full", use: Shapes.useOutStrvFull, result: 6 },
    { cell: "vfunc.out ghashtable<string,variant> full", use: Shapes.useOutVariantTableFull, result: 12 },
    { cell: "vfunc.out ghashtable<string,object> full", use: Shapes.useOutItemTableFull, result: 12 },
    { cell: "vfunc.out carray-sized<object> container", use: Shapes.useOutItemsContainer, result: 6 },
    { cell: "vfunc.out-caller-allocated boxed none", use: Shapes.useFillPlain, result: 25 },
    { cell: "vfunc.out-caller-allocated struct none", use: Shapes.useFillRecord, result: 26 },
])(
    "$cell: C reads what the JavaScript vfunc hands over and frees what it owns, and all of it is released",
    async ({ use, result }) => {
        await expectFixtureReleased(() => {
            const provider = new Provider();
            expect(use(provider)).toBe(result);
            return [provider];
        });
    },
);

test.each([
    { cell: "boxed full", call: () => Shapes.callPlainFunc(() => new Shapes.Plain({ value: 41 })), result: 41 },
    { cell: "string none", call: () => Shapes.callLabelFunc(() => "42"), result: 42 },
    { cell: "fundamental full", call: () => Shapes.callTokenFunc(() => Shapes.Token.new(43)), result: 43 },
    { cell: "variant full", call: () => Shapes.callVariantFunc(() => Shapes.newVariant(44)), result: 44 },
])(
    "callback.return $cell: C reads and frees what the JavaScript callback returns, and it is released",
    async ({ call, result }) => {
        await expectFixtureReleased(() => {
            expect(call()).toBe(result);
            return [];
        });
    },
);

test("signal.out scalar: C reads the value a JavaScript handler writes to its out argument", async () => {
    await expectFixtureReleased(() => {
        const emitter = Shapes.Emitter.new();
        emitter.connect("out-value", () => 31);
        expect(Shapes.emitOutValue(emitter)).toBe(31);
        return [emitter];
    });
});

test("signal.out-caller-allocated boxed none: C reads the record a JavaScript handler fills", async () => {
    await expectFixtureReleased(() => {
        const emitter = Shapes.Emitter.new();
        emitter.connect("fill-plain", (plain) => {
            plain.value = 32;
        });
        expect(Shapes.emitFillPlain(emitter)).toBe(32);
        return [emitter];
    });
});

test("signal.return boxed-refcounted full: C owns and frees the record a JavaScript handler returns", async () => {
    await expectFixtureReleased(() => {
        const emitter = Shapes.Emitter.new();
        emitter.connect("make-counted", (value) => Shapes.Counted.new(value));
        expect(Shapes.emitMakeCounted(emitter, 33)).toBe(33);
        return [emitter];
    });
});
