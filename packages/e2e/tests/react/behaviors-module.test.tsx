// The behaviors module imports these modules too, so they come first (#1447).
import "../fixtures/flow-box-selection.js";
import { Plot, PlotElement } from "../fixtures/plot.js";
import { events, Reel, ReelElement, ShotElement } from "../fixtures/reel.js";
import { REFUSED_NAME, Shelf, ShelfElement } from "../fixtures/shelf.js";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkFlowBox, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { Component, createRef, memo, type ReactNode, useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label="Recovered" /> : this.props.children;
    }
}

const LayoutEffect = ({ onLayout }: { onLayout: () => void }): ReactNode => {
    useLayoutEffect(onLayout);

    return null;
};

const shelfRef = createRef<Shelf>();

const shelf = (labels: string[], refused?: string) => (
    <ShelfElement ref={shelfRef}>
        {labels.map((label) => (
            <GtkLabel key={label} label={label} name={label === refused ? REFUSED_NAME : label} />
        ))}
    </ShelfElement>
);

const shelfLabels = (): string[] => {
    const labels: string[] = [];

    for (let child = shelfRef.current?.getFirstChild() ?? null; child !== null; child = child.getNextSibling()) {
        if (child instanceof Gtk.Label) {
            labels.push(child.getLabel());
        }
    }

    return labels;
};

it("applies behaviors that a module exports beside its element", async () => {
    await render(
        <PlotElement
            accessibleRole={Gtk.AccessibleRole.IMG}
            accessibleLabel="Visits"
            labels={["Mon", "Tue"]}
            vexpand
        />,
    );

    expect(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Visits", as: Plot }).labels).toEqual(["Mon", "Tue"]);
});

describe("a behavior hook that throws while React commits", () => {
    it.each([
        ["attaching a child React inserts", ["A"], ["A", "B"], "B"],
        ["re-attaching the children after one React inserts", ["A", "B"], ["X", "A", "B"], "A"],
    ])("reaches the nearest error boundary once for %s", async (_name, before, failing, refused) => {
        const onCaughtError = vi.fn();
        const { rerender } = await render(<Boundary>{shelf(before)}</Boundary>, { onCaughtError });
        await rerender(<Boundary>{shelf(failing, refused)}</Boundary>);

        expect(screen.getByText("Recovered")).toBeVisible();

        await rerender(<GtkLabel label="Again" />);

        expect(screen.getByText("Again")).toBeVisible();
        expect(onCaughtError).toHaveBeenCalledOnce();
    });

    it("finishes the commit when re-attaching the children React moves throws", async () => {
        const onLayout = vi.fn();
        const { rerender } = await render(shelf(["A", "B", "C"]));

        await expect(
            rerender(
                <>
                    {shelf(["C", "A", "B"], "A")}
                    <LayoutEffect onLayout={onLayout} />
                </>,
            ),
        ).rejects.toThrow();

        expect(onLayout).toHaveBeenCalledOnce();
        expect(shelfLabels()).toEqual(["C", "B"]);

        await rerender(shelf(["C", "B"]));

        expect(shelfLabels()).toEqual(["C", "B"]);
    });
});

describe("a behavior's committed hook", () => {
    beforeEach(() => {
        events.length = 0;
    });

    it("runs after the commit writes the element's props and before its layout effects", async () => {
        const shot = (start: number) => (
            <>
                <ShotElement name="shot" start={start} />
                <LayoutEffect
                    onLayout={() => {
                        events.push("layout effect");
                    }}
                />
            </>
        );
        const { rerender } = await render(shot(0));
        events.length = 0;

        await rerender(shot(5));

        expect(events).toEqual(["update shot at 0", "committed shot at 5", "layout effect"]);
    });

    it("lets the first call apply the writes the commit made to every element", async () => {
        const reelRef = createRef<Reel>();
        const reel = (offset: number) => (
            <ReelElement ref={reelRef}>
                {Array.from({ length: 20 }, (_, index) => (
                    <ShotElement key={index} name={`shot ${index}`} start={offset + index * 10} />
                ))}
            </ReelElement>
        );
        const { rerender } = await render(reel(0));
        const applied = reelRef.current?.applied.length ?? 0;

        await rerender(reel(5));

        expect(reelRef.current?.applied.slice(applied)).toEqual([
            Array.from({ length: 20 }, (_, index) => 5 + index * 10),
        ]);
    });

    it("runs once for each element the commit created, updated or changed the children of, and for no other", async () => {
        const Untouched = memo(() => <ShotElement name="untouched" start={1} />);
        const reel = (shots: [string, number][], tooltip: string) => (
            <>
                <ReelElement name="reel">
                    {shots.map(([name, start]) => (
                        <ShotElement key={name} name={name} start={start} tooltipText={tooltip} />
                    ))}
                </ReelElement>
                <Untouched />
            </>
        );
        const { rerender } = await render(
            reel(
                [
                    ["moved", 0],
                    ["kept", 10],
                    ["removed", 20],
                ],
                "Before",
            ),
        );
        events.length = 0;

        await rerender(
            reel(
                [
                    ["added", 30],
                    ["kept", 15],
                    ["moved", 0],
                ],
                "After",
            ),
        );

        expect(events.filter((event) => event.startsWith("committed")).toSorted()).toEqual([
            "committed added at 30",
            "committed kept at 15",
            "committed moved at 0",
            "committed reel",
        ]);
    });

    it("lets an element act on the children React places with it", async () => {
        const flowBoxRef = createRef<Gtk.FlowBox>();
        const flowBox = (selectedIndex: number) => (
            <GtkFlowBox ref={flowBoxRef} selectedIndex={selectedIndex}>
                {["One", "Two", "Three"].map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
            </GtkFlowBox>
        );
        const selectedIndices = () => flowBoxRef.current?.getSelectedChildren().map((child) => child.getIndex());
        const { rerender } = await render(flowBox(2));

        expect(selectedIndices()).toEqual([2]);

        await rerender(flowBox(0));

        expect(selectedIndices()).toEqual([0]);
    });

    it("reaches the nearest error boundary when it throws for an element React mounts", async () => {
        const onCaughtError = vi.fn();

        await render(
            <Boundary>
                <ShotElement name="refused" isRefused />
            </Boundary>,
            { onCaughtError },
        );

        expect(screen.getByText("Recovered")).toBeVisible();
        expect(onCaughtError).toHaveBeenCalledOnce();
    });

    it("fails the commit when it throws for an element React updates", async () => {
        const { rerender } = await render(<ShotElement name="refused" start={0} />);

        await expect(rerender(<ShotElement name="refused" start={1} isRefused />)).rejects.toThrow();
    });
});
