import type { RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkFlowBox, GtkFlowBoxChild, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

type BoxProbeProps = {
    boxRef: RefObject<Gtk.FlowBox | null>;
    names?: string[];
    selectedIndex?: number | null;
    selectionMode?: Gtk.SelectionMode;
    onSelectedChildrenChanged?: () => void;
};

const NAMES = ["One", "Two", "Three"];

const BoxProbe = ({ boxRef, names = NAMES, ...props }: BoxProbeProps) => (
    <GtkFlowBox ref={boxRef} {...props}>
        {names.map((name) => (
            <GtkFlowBoxChild key={name}>
                <GtkLabel label={name} />
            </GtkFlowBoxChild>
        ))}
    </GtkFlowBox>
);

const getSelectedIndices = (box: Gtk.FlowBox | null): number[] =>
    box?.getSelectedChildren().map((child) => child.getIndex()) ?? [];

const renderProbe = async (props: Omit<BoxProbeProps, "boxRef">) => {
    const boxRef = createRef<Gtk.FlowBox>();
    const { rerender } = await render(<BoxProbe boxRef={boxRef} {...props} />);

    return {
        boxRef,
        update: (next: Omit<BoxProbeProps, "boxRef">) => rerender(<BoxProbe boxRef={boxRef} {...next} />),
    };
};

describe("flow box selection", () => {
    it.each([Gtk.SelectionMode.SINGLE, Gtk.SelectionMode.BROWSE, Gtk.SelectionMode.MULTIPLE])(
        "selects only the child at the index in selection mode %s",
        async (selectionMode) => {
            const { boxRef, update } = await renderProbe({ selectedIndex: 1, selectionMode });
            expect(getSelectedIndices(boxRef.current)).toEqual([1]);
            await update({ selectedIndex: 2, selectionMode });
            expect(getSelectedIndices(boxRef.current)).toEqual([2]);
        },
    );

    it.each([-1, null])("clears the selection for %s", async (selectedIndex) => {
        const { boxRef, update } = await renderProbe({ selectedIndex: 1 });
        await update({ selectedIndex });
        expect(getSelectedIndices(boxRef.current)).toEqual([]);
    });

    it("throws for an index that is not a whole number", async () => {
        await expect(renderProbe({ selectedIndex: 1.5 })).rejects.toThrow();
    });

    it("waits for a child that no commit has added yet, holding the selection it has", async () => {
        const { boxRef, update } = await renderProbe({ selectedIndex: 1 });
        await update({ selectedIndex: 3 });
        expect(getSelectedIndices(boxRef.current)).toEqual([1]);
        await update({ selectedIndex: 3, names: [...NAMES, "Four"] });
        expect(getSelectedIndices(boxRef.current)).toEqual([3]);
    });

    it("selects the child at the index when one is added before it", async () => {
        const { boxRef, update } = await renderProbe({ selectedIndex: 1 });
        await update({ selectedIndex: 1, names: ["Zero", ...NAMES] });
        expect(getSelectedIndices(boxRef.current)).toEqual([1]);
    });

    it.each([Gtk.SelectionMode.SINGLE, Gtk.SelectionMode.BROWSE, Gtk.SelectionMode.MULTIPLE])(
        "puts the selection back in selection mode %s when the app ignores a click",
        async (selectionMode) => {
            const onSelectedChildrenChanged = vi.fn();
            const { boxRef } = await renderProbe({ selectedIndex: 1, selectionMode, onSelectedChildrenChanged });
            onSelectedChildrenChanged.mockClear();
            await userEvent.click(screen.getByText("Three"));
            expect(getSelectedIndices(boxRef.current)).toEqual([1]);
            expect(onSelectedChildrenChanged).toHaveBeenCalledOnce();
        },
    );

    it("keeps the child the user clicks when the handler renders it", async () => {
        const boxRef = createRef<Gtk.FlowBox>();

        const Picker = () => {
            const [index, setIndex] = useState(0);

            return (
                <BoxProbe
                    boxRef={boxRef}
                    selectedIndex={index}
                    onSelectedChildrenChanged={() => {
                        setIndex(getSelectedIndices(boxRef.current)[0] ?? -1);
                    }}
                />
            );
        };

        await render(<Picker />);
        await userEvent.click(screen.getByText("Three"));
        expect(getSelectedIndices(boxRef.current)).toEqual([2]);
    });

    it("leaves the selection to the user while the prop is absent", async () => {
        const { boxRef, update } = await renderProbe({ selectedIndex: 1 });
        await update({});
        await userEvent.click(screen.getByText("Three"));
        await update({ names: [...NAMES, "Four"] });
        expect(getSelectedIndices(boxRef.current)).toEqual([2]);
    });

    it("does not report its own write as a child the user selected", async () => {
        const onSelectedChildrenChanged = vi.fn();
        const { boxRef, update } = await renderProbe({ selectedIndex: 0, onSelectedChildrenChanged });
        onSelectedChildrenChanged.mockClear();
        await update({ selectedIndex: 2, onSelectedChildrenChanged });
        expect(getSelectedIndices(boxRef.current)).toEqual([2]);
        expect(onSelectedChildrenChanged).not.toHaveBeenCalled();
    });

    it("puts the selection back when the app changes it through the widget", async () => {
        const { boxRef } = await renderProbe({ selectedIndex: 1 });

        await act(() => {
            boxRef.current?.unselectAll();
        });

        expect(getSelectedIndices(boxRef.current)).toEqual([1]);
    });
});
