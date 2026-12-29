import { expect, test } from "vitest";
import { drainGC } from "./helpers/memory.js";
import { expectFixtureReleased, Shapes } from "./helpers/shape-matrix.js";

const sources: { cell: string; values: number[]; produce: (floating: boolean) => object[] | Promise<object[]> }[] = [
    { cell: "call.return", values: [1], produce: (floating) => [Shapes.returnParam(1, floating)] },
    { cell: "constructor.return", values: [2], produce: (floating) => [Shapes.Param.new(2, floating)] },
    {
        cell: "method.return",
        values: [3, 3],
        produce: (floating) => {
            const source = Shapes.Param.new(3, true);

            return [source, source.copy(floating)];
        },
    },
    { cell: "call.out", values: [4], produce: (floating) => [Shapes.outParam(4, floating)] },
    {
        cell: "call.inout",
        values: [5, 6],
        produce: (floating) => {
            const original = Shapes.Param.new(5, true);

            return [original, Shapes.replaceParam(6, floating, original)];
        },
    },
    { cell: "call.return glist<param>", values: [1, 2, 3], produce: (floating) => Shapes.returnParamList(floating) },
    { cell: "call.return gvalue", values: [7], produce: (floating) => [Shapes.returnParamValue(7, floating)] },
    { cell: "async-finish.return", values: [8], produce: async (floating) => [await Shapes.paramAsync(8, floating)] },
    { cell: "async-finish.out", values: [9], produce: async (floating) => [await Shapes.outParamAsync(9, floating)] },
];

test.each(
    sources.flatMap((source) =>
        [true, false].map((floating) => ({ ...source, floating, state: floating ? "floating" : "sunk" })),
    ),
)(
    "$cell full, $state: C sinks and keeps the spec, JavaScript reads it once C drops it, and it is released",
    async ({ produce, values, floating }) => {
        await expectFixtureReleased(async () => {
            const params = await produce(floating);
            await drainGC();

            for (const param of params) {
                Shapes.keepParam(param);
            }

            Shapes.release();
            expect(params.map((param) => Shapes.getParamValue(param))).toEqual(values);

            return params;
        });
    },
);
