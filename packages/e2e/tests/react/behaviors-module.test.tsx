// The behaviors module imports these modules too, so they come first (#1447).
import { Plot, PlotElement } from "../fixtures/plot.js";
import { REFUSED_NAME, Shelf, ShelfElement } from "../fixtures/shelf.js";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { Component, createRef, type ReactNode, useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";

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
