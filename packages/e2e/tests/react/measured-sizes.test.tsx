import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import {
    GtkBox,
    GtkConstraint,
    GtkConstraintLayout,
    GtkDrawingArea,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkPaned,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render, screen } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { frames } from "../helpers/frames.js";

type ConstrainedLabelProps = { text: string; build: (label: Gtk.Label) => ReactNode };

const { START, END, TOP, BOTTOM, WIDTH } = Gtk.ConstraintAttribute;
const LONG_TEXT = "one two three four five six seven eight nine ten";

const ConstrainedLabel = ({ text, build }: ConstrainedLabelProps) => {
    const [label, setLabel] = useState<Gtk.Label | null>(null);

    return (
        <GtkBox name="layout" layoutManager={<GtkConstraintLayout constraints={label && build(label)} />}>
            <GtkLabel ref={setLabel} label={text} widthChars={8} ellipsize={Pango.EllipsizeMode.END} />
        </GtkBox>
    );
};

const removeConstraints = (): null => null;

const inWindow = (content: ReactNode): ReactNode => (
    <GtkWindow defaultWidth={700} defaultHeight={400}>
        {content}
    </GtkWindow>
);

const measureWidth = (name: string): number[] =>
    screen.getByName(name).measure(Gtk.Orientation.HORIZONTAL, -1).slice(0, 2);

describe.runIf(future.v3UseGlitter)("the size of a constraint layout", () => {
    it("keeps its minimum when a label in it changes", async () => {
        const half = (label: Gtk.Label): ReactNode => (
            <GtkConstraint target={label} targetAttribute={WIDTH} sourceAttribute={WIDTH} multiplier={0.5} />
        );

        const app = (text: string): ReactNode => inWindow(<ConstrainedLabel text={text} build={half} />);
        const { rerender } = await render(app("one"), { container: rootElement });
        await frames(screen.getByName("layout"), 2);
        const before = measureWidth("layout")[0];
        await rerender(app("two"));
        await frames(screen.getByName("layout"), 2);
        const after = measureWidth("layout")[0];
        await rerender(inWindow(<ConstrainedLabel text="two" build={removeConstraints} />));
        expect(after).toBe(before);
    });

    it("takes in the natural size of its children", async () => {
        const fill = (label: Gtk.Label): ReactNode =>
            [START, END, TOP, BOTTOM].map((edge) => (
                <GtkConstraint key={edge} target={label} targetAttribute={edge} sourceAttribute={edge} />
            ));

        const { rerender } = await render(<ConstrainedLabel text={LONG_TEXT} build={fill} />);
        const label = screen.getByText(LONG_TEXT).measure(Gtk.Orientation.HORIZONTAL, -1).slice(0, 2);
        const layout = measureWidth("layout");
        await rerender(<ConstrainedLabel text={LONG_TEXT} build={removeConstraints} />);
        expect(layout).toEqual(label);
    });

    it("survives the removal of an optional limit", async () => {
        const limit = (label: Gtk.Label): ReactNode => (
            <GtkConstraint
                target={label}
                targetAttribute={WIDTH}
                relation={Gtk.ConstraintRelation.LE}
                constant={100}
                strength={Gtk.ConstraintStrength.STRONG}
            />
        );

        const { rerender } = await render(<ConstrainedLabel text="one" build={limit} />);

        const criticals = await collectCriticals(() =>
            rerender(<ConstrainedLabel text="one" build={removeConstraints} />),
        );

        expect(criticals).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("the rows of a list box", () => {
    it("keep their width under a header that is taller than they are", async () => {
        const list = (header: ReactNode): ReactNode => (
            <GtkListBox name="list" halign={Gtk.Align.CENTER}>
                <GtkListBoxRow header={header}>
                    <GtkLabel label={LONG_TEXT} wrap />
                </GtkListBoxRow>
            </GtkListBox>
        );

        const { rerender } = await render(inWindow(list(null)), { container: rootElement });
        await frames(screen.getByName("list"), 2);
        const width = screen.getByName("list").getWidth();
        await rerender(inWindow(list(<GtkBox heightRequest={200} />)));
        await frames(screen.getByName("list"), 2);
        expect(screen.getByName("list").getWidth()).toBe(width);
    });

    it("log nothing when a filter hides some of them", async () => {
        const filterFirst = (list: Gtk.ListBox | null): void => {
            list?.setFilterFunc((row) => row.getIndex() === 0);
        };

        const rows = Array.from({ length: 20 }, (_, index) => <GtkLabel key={index} label={LONG_TEXT} wrap />);

        const criticals = await collectCriticals(async () => {
            await render(
                <GtkListBox name="list" ref={filterFirst}>
                    {rows}
                </GtkListBox>,
            );

            await frames(screen.getByName("list"), 2);
        });

        expect(criticals).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("a pane", () => {
    it("gives its end child its full size at the smallest width of the pane", async () => {
        const end = (
            <GtkBox widthRequest={300}>
                <GtkLabel label="one two three four" wrap />
            </GtkBox>
        );

        const criticals = await collectCriticals(async () => {
            await render(
                <GtkPaned position={560} shrinkEndChild={false} startChild={<GtkDrawingArea />} endChild={end} />,
            );
        });

        expect(criticals).toEqual([]);
    });
});
