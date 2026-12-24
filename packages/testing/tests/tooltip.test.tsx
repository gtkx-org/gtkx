import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkDrawingArea,
    GtkEntry,
    GtkEventControllerMotion,
    GtkEventControllerScroll,
    GtkLabel,
} from "@gtkx/jsx/gtk";
import { createPortal, flushSync, rootElement } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

type QueryTooltip = (x: number, y: number, isKeyboard: boolean, tooltip: Gtk.Tooltip) => boolean;

const MONTH_WIDTH = 100;

const nameMonth: QueryTooltip = (x, _y, _isKeyboard, tooltip) => {
    tooltip.setText(x < MONTH_WIDTH ? "November" : "December");

    return true;
};

const Chart = ({
    hasTooltip = true,
    onQueryTooltip = nameMonth,
}: {
    hasTooltip?: boolean;
    onQueryTooltip?: QueryTooltip;
}) => (
    <GtkDrawingArea
        contentWidth={200}
        contentHeight={100}
        halign={Gtk.Align.START}
        accessibleRole={Gtk.AccessibleRole.IMG}
        accessibleLabel="Usage"
        hasTooltip={hasTooltip}
        onQueryTooltip={onQueryTooltip}
        controllers={<GtkEventControllerScroll flags={Gtk.EventControllerScrollFlags.VERTICAL} onScroll={() => true} />}
    />
);

const getChart = (): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Usage" });

const CardChart = ({ onUnmount }: { onUnmount: () => void }) => {
    const [month, setMonth] = useState<string | null>(null);
    const card = useRef<Gtk.Box>(null);

    return (
        <>
            <Chart
                onQueryTooltip={(x, _y, _isKeyboard, tooltip) => {
                    flushSync(() => {
                        setMonth(x < MONTH_WIDTH ? "November" : "December");
                    });
                    tooltip.setCustom(card.current);

                    return true;
                }}
            />
            {month !== null &&
                createPortal(
                    <GtkBox
                        ref={card}
                        onUnmap={() => {
                            onUnmount();
                            setMonth(null);
                        }}
                    >
                        <GtkLabel label={month} />
                        <GtkLabel label="12 GB used" />
                    </GtkBox>,
                    rootElement,
                )}
        </>
    );
};

describe("the tooltip userEvent.hover shows", () => {
    it("is the one the widget gives for the point", async () => {
        const onQueryTooltip = vi.fn(nameMonth);
        await render(<Chart onQueryTooltip={onQueryTooltip} />);

        await userEvent.hover(getChart(), { x: 150, y: 50 });

        expect(await screen.findByText("December")).toBeVisible();
        expect(onQueryTooltip).toHaveBeenCalledWith(150, 50, false, expect.any(Gtk.Tooltip), expect.anything());

        await userEvent.hover(getChart(), { x: 50, y: 50 });

        expect(await screen.findByText("November")).toBeVisible();
        expect(screen.queryByText("December")).toBeNull();
    });

    it("is none on a widget without hasTooltip", async () => {
        const onQueryTooltip = vi.fn(nameMonth);
        await render(<Chart hasTooltip={false} onQueryTooltip={onQueryTooltip} />);

        await userEvent.hover(getChart());

        expect(onQueryTooltip).not.toHaveBeenCalled();
        expect(screen.queryByText("December")).toBeNull();
    });

    it("is that of the nearest ancestor that gives one, at the same point", async () => {
        const onQueryTooltip = vi.fn<QueryTooltip>(() => false);
        await render(
            <GtkBox tooltipText="The year's usage">
                <Chart onQueryTooltip={onQueryTooltip} />
            </GtkBox>,
        );

        await userEvent.hover(getChart());

        expect(onQueryTooltip).toHaveBeenCalledTimes(1);
        expect(await screen.findByText("The year's usage")).toBeVisible();
    });

    it("is that of an insensitive widget under the point", async () => {
        await render(
            <GtkBox name="toolbar" halign={Gtk.Align.START}>
                <GtkButton label="Save" tooltipText="Nothing to save" sensitive={false} />
            </GtkBox>,
        );

        await userEvent.hover(screen.getByName("toolbar"));

        expect(await screen.findByText("Nothing to save")).toBeVisible();
    });

    it("reads what a motion handler changed", async () => {
        const Tracker = () => {
            const [position, setPosition] = useState("nowhere");

            return (
                <GtkLabel
                    label="Track"
                    halign={Gtk.Align.START}
                    tooltipText={`Pointer at ${position}`}
                    controllers={
                        <GtkEventControllerMotion
                            onMotion={(x, y) => {
                                setPosition(`${String(x)},${String(y)}`);
                            }}
                        />
                    }
                />
            );
        };
        await render(<Tracker />);

        await userEvent.hover(screen.getByText("Track"), { x: 3, y: 4 });

        expect(await screen.findByText("Pointer at 3,4")).toBeVisible();
    });

    it("shows a custom widget, which unmounts once the pointer leaves", async () => {
        const onUnmount = vi.fn();
        await render(<CardChart onUnmount={onUnmount} />);

        for (const [x, month] of [
            [150, "December"],
            [50, "November"],
        ] as const) {
            await userEvent.hover(getChart(), { x, y: 50 });

            expect(await screen.findByText(month)).toBeVisible();
            expect(screen.getByText("12 GB used")).toBeVisible();
        }

        onUnmount.mockClear();
        await userEvent.unhover(getChart());

        expect(onUnmount).toHaveBeenCalledTimes(1);
        expect(screen.queryByText("12 GB used")).toBeNull();
    });

    it("is none while a button is held", async () => {
        const onQueryTooltip = vi.fn(nameMonth);
        await render(<Chart onQueryTooltip={onQueryTooltip} />);

        await userEvent.pointer(getChart(), "[MouseLeft>]");
        await userEvent.hover(getChart());

        expect(onQueryTooltip).not.toHaveBeenCalled();
        await userEvent.pointer(getChart(), "[/MouseLeft]");
    });
});

describe("the tooltip hides when", () => {
    const Page = ({ isChartShown = true }: { isChartShown?: boolean }) => (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            {isChartShown && <Chart />}
            <GtkEntry accessibleLabel="Notes" />
        </GtkBox>
    );

    const getNotes = (): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes" });

    it.each([
        { input: "the pointer leaves", act: () => userEvent.unhover(getChart()) },
        { input: "the pointer moves to a widget without one", act: () => userEvent.hover(getNotes()) },
        { input: "a button is pressed", act: () => userEvent.click(getChart()) },
        { input: "a key is pressed", act: () => userEvent.keyboard(getNotes(), "a") },
        { input: "the wheel turns", act: () => userEvent.scroll(getChart(), { y: 1 }) },
    ])("$input", async ({ act }) => {
        await render(<Page />);
        await userEvent.hover(getChart());
        expect(await screen.findByText("December")).toBeVisible();

        await act();

        expect(screen.queryByText("December")).toBeNull();
    });

    it("its widget is removed", async () => {
        const { rerender } = await render(<Page />);
        await userEvent.hover(getChart());
        expect(await screen.findByText("December")).toBeVisible();

        await rerender(<Page isChartShown={false} />);

        expect(screen.queryByText("December")).toBeNull();
    });
});
