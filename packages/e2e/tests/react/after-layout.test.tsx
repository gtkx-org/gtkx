import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkDrawingArea, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { render, screen, waitFor } from "@gtkx/testing";
import { type DependencyList, useState } from "react";
import { describe, expect, it } from "vitest";

type Reveal = (row: Gtk.Button) => void;

type TimelineProps = {
    zoom: number;
    offset: number;
    runs: [offset: number, width: number][];
    createDependencies?: (offset: number) => DependencyList;
};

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

const Timeline = ({ zoom, offset, runs, createDependencies = (value) => [value] }: TimelineProps) => {
    const [area, setArea] = useState<Gtk.DrawingArea | null>(null);
    const [scrolled, setScrolled] = useState<Gtk.ScrolledWindow | null>(null);

    useAfterLayout(
        area,
        (content) => {
            const hadjustment = scrolled?.getHadjustment();
            hadjustment?.setValue(offset);
            runs.push([hadjustment?.getValue() ?? 0, content.getWidth()]);
        },
        createDependencies(offset),
    );

    return (
        <GtkScrolledWindow ref={setScrolled} widthRequest={200} heightRequest={120}>
            <GtkDrawingArea ref={setArea} accessibleLabel="Timeline" contentWidth={2000 * zoom} contentHeight={100} />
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

    it("runs again after GTK lays out each commit that changes a dependency", async () => {
        const runs: [offset: number, width: number][] = [];
        const { rerender } = await render(<Timeline zoom={1} offset={100} runs={runs} />);

        await waitFor(() => {
            expect(runs).toHaveLength(1);
        });

        await rerender(<Timeline zoom={2} offset={100} runs={runs} />);

        await waitFor(() => {
            expect(screen.getByLabelText("Timeline").getWidth()).toBe(4000);
        });

        expect(runs).toHaveLength(1);
        await rerender(<Timeline zoom={4} offset={6400} runs={runs} />);

        await waitFor(() => {
            expect(runs).toHaveLength(2);
        });

        expect(runs).toEqual([
            [100, 2000],
            [6400, 8000],
        ]);
    });

    it("runs again after each commit when a dependency is new in every render", async () => {
        const runs: [offset: number, width: number][] = [];
        const createDependencies = (offset: number) => [{ offset }];

        const { rerender } = await render(
            <Timeline zoom={1} offset={100} runs={runs} createDependencies={createDependencies} />,
        );

        await waitFor(() => {
            expect(runs.at(-1)).toEqual([100, 2000]);
        });

        await rerender(<Timeline zoom={2} offset={100} runs={runs} createDependencies={createDependencies} />);

        await waitFor(() => {
            expect(runs.at(-1)).toEqual([100, 4000]);
        });
    });
});
