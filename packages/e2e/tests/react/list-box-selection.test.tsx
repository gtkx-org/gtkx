import type { RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListBox, GtkListBoxRow } from "@gtkx/jsx/gtk";
import { act, render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

type BoxProbeProps = {
    boxRef: RefObject<Gtk.ListBox | null>;
    count: number;
    selectedIndex?: number | null;
    onRowSelected?: () => void;
};

const BoxProbe = ({ boxRef, count, selectedIndex, onRowSelected }: BoxProbeProps) => (
    <GtkListBox ref={boxRef} selectedIndex={selectedIndex} onRowSelected={onRowSelected}>
        {Array.from({ length: count }, (_unused, index) => (
            <GtkListBoxRow key={index}>
                <GtkLabel label={`Row ${String(index)}`} />
            </GtkListBoxRow>
        ))}
    </GtkListBox>
);

const getSelectedIndex = (box: Gtk.ListBox | null): number => box?.getSelectedRow()?.getIndex() ?? -1;

const renderProbe = async (props: Omit<BoxProbeProps, "boxRef">) => {
    const boxRef = createRef<Gtk.ListBox>();
    const result = await render(<BoxProbe boxRef={boxRef} {...props} />);

    return { boxRef, ...result };
};

describe("list box selection", () => {
    it("selects the row at the given index", async () => {
        const { boxRef } = await renderProbe({ count: 3, selectedIndex: 1 });
        expect(getSelectedIndex(boxRef.current)).toBe(1);
    });

    it("follows the prop when it changes", async () => {
        const { boxRef, rerender } = await renderProbe({ count: 3, selectedIndex: 1 });
        await rerender(<BoxProbe boxRef={boxRef} count={3} selectedIndex={2} />);
        expect(getSelectedIndex(boxRef.current)).toBe(2);
    });

    it("selects only the row at the index in a box that lets the user select several", async () => {
        const boxRef = createRef<Gtk.ListBox>();

        const build = (selectedIndex: number) => (
            <GtkListBox ref={boxRef} selectionMode={Gtk.SelectionMode.MULTIPLE} selectedIndex={selectedIndex}>
                <GtkListBoxRow />
                <GtkListBoxRow />
            </GtkListBox>
        );

        const { rerender } = await render(build(0));
        await rerender(build(1));
        expect(boxRef.current?.getSelectedRows().map((row) => row.getIndex())).toEqual([1]);
    });

    it("clears the selection for -1", async () => {
        const { boxRef, rerender } = await renderProbe({ count: 3, selectedIndex: 1 });
        await rerender(<BoxProbe boxRef={boxRef} count={3} selectedIndex={-1} />);
        expect(getSelectedIndex(boxRef.current)).toBe(-1);
    });

    it("clears the selection for null", async () => {
        const { boxRef, rerender } = await renderProbe({ count: 3, selectedIndex: 1 });
        await rerender(<BoxProbe boxRef={boxRef} count={3} selectedIndex={null} />);
        expect(getSelectedIndex(boxRef.current)).toBe(-1);
    });

    it("throws for an index that is not a whole number", async () => {
        const boxRef = createRef<Gtk.ListBox>();
        await expect(render(<BoxProbe boxRef={boxRef} count={3} selectedIndex={1.5} />)).rejects.toThrow();
    });

    it("waits for a row that no commit has added yet, holding the selection it has", async () => {
        const { boxRef, rerender } = await renderProbe({ count: 3, selectedIndex: 1 });
        await rerender(<BoxProbe boxRef={boxRef} count={3} selectedIndex={4} />);
        expect(getSelectedIndex(boxRef.current)).toBe(1);
        await rerender(<BoxProbe boxRef={boxRef} count={5} selectedIndex={4} />);
        expect(getSelectedIndex(boxRef.current)).toBe(4);
    });

    it("puts the selection back when the box drifts from the prop", async () => {
        const { boxRef } = await renderProbe({ count: 3, selectedIndex: 1 });
        const box = boxRef.current as Gtk.ListBox;

        await act(() => {
            box.selectRow(box.getRowAtIndex(2));
        });

        expect(getSelectedIndex(box)).toBe(1);
    });

    it("leaves the selection alone while the prop is absent", async () => {
        const { boxRef, rerender } = await renderProbe({ count: 3, selectedIndex: 1 });
        const box = boxRef.current as Gtk.ListBox;
        await rerender(<BoxProbe boxRef={boxRef} count={3} />);

        await act(() => {
            box.selectRow(box.getRowAtIndex(2));
        });

        await rerender(<BoxProbe boxRef={boxRef} count={4} />);
        expect(getSelectedIndex(box)).toBe(2);
    });

    it("does not report its own write as a row the user selected", async () => {
        let selectionCount = 0;

        const handleRowSelected = (): void => {
            selectionCount += 1;
        };

        const { boxRef, rerender } = await renderProbe({
            count: 3,
            selectedIndex: 0,
            onRowSelected: handleRowSelected,
        });

        selectionCount = 0;
        await rerender(<BoxProbe boxRef={boxRef} count={3} selectedIndex={2} onRowSelected={handleRowSelected} />);
        expect(getSelectedIndex(boxRef.current)).toBe(2);
        expect(selectionCount).toBe(0);
    });

    it("does not report the row it puts back as a selection the user made", async () => {
        let selectionCount = 0;

        const onRowSelected = (): void => {
            selectionCount += 1;
        };

        const { boxRef } = await renderProbe({ count: 3, selectedIndex: 1, onRowSelected });
        const box = boxRef.current as Gtk.ListBox;
        selectionCount = 0;

        await act(() => {
            box.selectRow(box.getRowAtIndex(2));
        });

        expect(getSelectedIndex(box)).toBe(1);
        expect(selectionCount).toBe(1);
    });
});
