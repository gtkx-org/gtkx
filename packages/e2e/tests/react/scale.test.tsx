import type { GtkScaleProps } from "@gtkx/jsx/gtk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkAdjustment, GtkBox, GtkScale } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { render, screen, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const CHAPTERS = [
    { value: 3, position: Gtk.PositionType.TOP },
    { value: 6.5, position: Gtk.PositionType.BOTTOM, markup: "Outro" },
];

const createRange = (upper: number): Gtk.Adjustment => new Gtk.Adjustment({ upper });

/** A scale under test above one that has had the range `0` to `10` from the start. */
const Scales = (props: GtkScaleProps) => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL} widthRequest={400}>
        <GtkScale accessibleLabel="Changed" marks={CHAPTERS} {...props} />
        <GtkScale accessibleLabel="Expected" marks={CHAPTERS} adjustment={<GtkAdjustment upper={10} />} />
    </GtkBox>
);

const getScale = (name: string): Gtk.Scale =>
    screen.getByRole<Gtk.Scale>(Gtk.AccessibleRole.SLIDER, { name, hidden: true });

const getMarkOffsets = (scale: Gtk.Scale): number[] =>
    [...scale.observeChildren()]
        .filter((child) => child instanceof Gtk.Widget)
        .filter((child) => child.getCssName() === "marks")
        .flatMap((marks) => [...marks.observeChildren()])
        .filter((mark) => mark instanceof Gtk.Widget)
        .map((mark) => mark.computeBounds(scale)[1].getX());

const expectMarksInRange = async (): Promise<void> => {
    await waitFor(() => {
        expect(getMarkOffsets(getScale("Changed"))).toEqual(getMarkOffsets(getScale("Expected")));
    });
};

const expectMarksOutOfRange = async (): Promise<void> => {
    await waitFor(() => {
        const offsets = getMarkOffsets(getScale("Changed"));
        expect(offsets).toHaveLength(CHAPTERS.length);
        expect(offsets.every((offset) => offset > 0)).toBe(true);
        expect(offsets).not.toEqual(getMarkOffsets(getScale("Expected")));
    });
};

describe("the marks of a scale", () => {
    it("move when a render changes the range", async () => {
        const { rerender } = await render(<Scales adjustment={<GtkAdjustment upper={1} />} />);
        await expectMarksOutOfRange();
        await rerender(<Scales adjustment={<GtkAdjustment upper={10} />} />);

        await expectMarksInRange();
    });

    it("move when the range changes outside React", async () => {
        const range = createRange(1);
        await render(<Scales adjustment={range} />);
        await expectMarksOutOfRange();
        range.setUpper(10);

        await expectMarksInRange();
    });

    it("follow the adjustment that replaces another one", async () => {
        const range = createRange(1);
        const { rerender } = await render(<Scales adjustment={createRange(1)} />);
        await expectMarksOutOfRange();
        await rerender(<Scales adjustment={createRange(10)} />);
        await expectMarksInRange();
        await rerender(<Scales adjustment={range} />);
        await expectMarksOutOfRange();
        range.setUpper(10);

        await expectMarksInRange();
    });

    it("follow the range of a scale that was on screen before a render added them", async () => {
        const range = createRange(1);
        const { rerender } = await render(<Scales adjustment={range} marks={[]} />);
        await waitFor(() => {
            expect(getScale("Changed").getWidth()).toBeGreaterThan(0);
        });
        await rerender(<Scales adjustment={range} />);
        await expectMarksOutOfRange();
        range.setUpper(10);

        await expectMarksInRange();
    });

    it("are in place when a scale whose range changed while hidden shows again", async () => {
        const range = createRange(1);
        const { rerender } = await render(<Scales adjustment={range} />);
        await expectMarksOutOfRange();
        await rerender(<Scales adjustment={range} visible={false} />);
        range.setUpper(10);
        await rerender(<Scales adjustment={range} visible />);

        await expectMarksInRange();
    });

    it("do not keep a removed scale alive with the app's adjustment", async () => {
        const range = createRange(1);
        const { rerender } = await render(<Scales adjustment={range} />);
        const witness = finalizationWitness(getScale("Changed"));
        await rerender(null);
        await gcUntil(() => !isNativeHandleAlive(witness));

        expect(isNativeHandleAlive(witness)).toBe(false);
        expect(range.getUpper()).toBe(1);
    });
});

describe("the formatValueFunc of a scale", () => {
    const getValueText = (): string | undefined => getScale("Gain").getLayout()?.getText();

    const Gain = (props: GtkScaleProps) => (
        <GtkScale
            accessibleLabel="Gain"
            drawValue
            digits={1}
            adjustment={<GtkAdjustment lower={-24} upper={12} value={6} />}
            {...props}
        />
    );

    it("writes the value", async () => {
        await render(<Gain formatValueFunc={(_scale, value) => `+${value} dB`} />);
        expect(getValueText()).toBe("+6 dB");
        getScale("Gain").setValue(3);

        expect(getValueText()).toBe("+3 dB");
    });

    it("writes the value again when a render changes it", async () => {
        const { rerender } = await render(<Gain formatValueFunc={(_scale, value) => `${value} dB`} />);
        await rerender(<Gain formatValueFunc={(_scale, value) => `${value}×`} />);

        expect(getValueText()).toBe("6×");
    });

    it.each([null, undefined])("gives way to GTK's format when changed to %s", async (formatValueFunc) => {
        const { rerender } = await render(<Gain formatValueFunc={(_scale, value) => `${value} dB`} />);
        await rerender(<Gain formatValueFunc={formatValueFunc} />);

        expect(getValueText()).toBe("6.0");
    });
});
