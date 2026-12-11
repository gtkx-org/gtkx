import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { render, screen, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it } from "vitest";

type Reveal = (row: Gtk.Button) => void;

const ROWS = 40;

const scrollIntoView: Reveal = (row) => {
    const viewport = row.getAncestor(Gtk.Viewport);

    if (viewport instanceof Gtk.Viewport) {
        viewport.scrollTo(row, null);
    }
};

const focus: Reveal = (row) => {
    row.grabFocus();
};

const Rows = ({ target, reveal }: { target: number; reveal: Reveal }) => {
    const [row, setRow] = useState<Gtk.Button | null>(null);

    useAfterLayout(row, reveal);

    return (
        <GtkScrolledWindow heightRequest={120}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {Array.from({ length: ROWS }, (_, index) => (
                    <GtkButton key={index} label={`Row ${index}`} ref={index === target ? setRow : undefined} />
                ))}
            </GtkBox>
        </GtkScrolledWindow>
    );
};

const scrollOffset = (): number => {
    const viewport = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Row 0" }).getAncestor(Gtk.Viewport);

    return viewport instanceof Gtk.Viewport ? (viewport.getVadjustment()?.getValue() ?? 0) : 0;
};

describe("useAfterLayout", () => {
    it.each([
        ["scrolls", scrollIntoView],
        ["focuses", focus],
    ])("%s a row mounted into a shown window into view", async (_, reveal) => {
        const { rerender } = await render(<GtkBox />);

        await rerender(<Rows target={ROWS - 1} reveal={reveal} />);

        await waitFor(() => {
            expect(scrollOffset()).toBeGreaterThan(0);
        });
    });

    it.each([
        ["scrolls", scrollIntoView],
        ["focuses", focus],
    ])("%s a row mounted with its window into view", async (_, reveal) => {
        await render(
            <GtkWindow defaultWidth={320} defaultHeight={240}>
                <Rows target={ROWS - 1} reveal={reveal} />
            </GtkWindow>,
        );

        await waitFor(() => {
            expect(scrollOffset()).toBeGreaterThan(0);
        });
    });

    it("runs once for each widget it is given, after GTK has allocated it", async () => {
        const revealed: [string, number][] = [];
        const record: Reveal = (row) => {
            revealed.push([row.getLabel() ?? "", row.getHeight()]);
        };
        const { rerender } = await render(<Rows target={3} reveal={record} />);
        await waitFor(() => {
            expect(revealed).toHaveLength(1);
        });

        await rerender(<Rows target={3} reveal={record} />);
        await rerender(<Rows target={7} reveal={record} />);
        await waitFor(() => {
            expect(revealed).toHaveLength(2);
        });

        expect(revealed.map(([label]) => label)).toEqual(["Row 3", "Row 7"]);
        expect(revealed.every(([, height]) => height > 0)).toBe(true);
    });
});
