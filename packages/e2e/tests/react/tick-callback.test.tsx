import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { useParentWindow, useTickCallback } from "@gtkx/react";
import { render, screen, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

type Tick = { widget: Gtk.Widget; frameClock: Gdk.FrameClock; frame: bigint };
type TickHandler = (widget: Gtk.Window, frameClock: Gdk.FrameClock) => void;

const recordTicks = (): [Tick[], TickHandler] => {
    const ticks: Tick[] = [];

    return [
        ticks,
        (widget, frameClock) => {
            ticks.push({ widget, frameClock, frame: frameClock.getFrameCounter() });
        },
    ];
};

const countTicks = (): [() => number, TickHandler] => {
    let count = 0;

    return [
        () => count,
        () => {
            count += 1;
        },
    ];
};

const WindowTicker = ({ isTicking = true, onTick }: { isTicking?: boolean; onTick: TickHandler }) => {
    const window = useParentWindow();

    useTickCallback(isTicking ? window : null, onTick);

    return <GtkLabel label="ticking" />;
};

/** Waits until `count` has grown by at least `frames` from its current value. */
const waitForFrames = async (count: () => number, frames: number): Promise<void> => {
    const start = count();

    await waitFor(() => {
        expect(count()).toBeGreaterThanOrEqual(start + frames);
    });
};

describe("useTickCallback", () => {
    it("runs the callback once a frame with the widget and its frame clock", async () => {
        const [ticks, onTick] = recordTicks();
        await render(<WindowTicker onTick={onTick} />);
        const window = screen.getByText("ticking").getRoot();

        await waitFor(() => {
            expect(ticks.length).toBeGreaterThanOrEqual(3);
        });

        const frames = ticks.map(({ frame }) => frame);
        expect(ticks.every(({ widget }) => widget === window)).toBe(true);
        expect(ticks.every(({ widget, frameClock }) => frameClock === widget.getFrameClock())).toBe(true);
        expect(frames).toEqual([...new Set(frames)].sort((a, b) => Number(a - b)));
    });

    it("runs the callback from the latest render", async () => {
        const [countFirst, first] = countTicks();
        const [countSecond, second] = countTicks();
        const { rerender } = await render(<WindowTicker onTick={first} />);
        await waitForFrames(countFirst, 1);

        await rerender(<WindowTicker onTick={second} />);
        const stopped = countFirst();
        await waitForFrames(countSecond, 5);

        expect(countFirst()).toBe(stopped);
    });

    it("stops while the widget is null and starts again when it returns", async () => {
        const [countPaused, paused] = countTicks();
        const [countClock, clock] = countTicks();
        const Paused = ({ isTicking }: { isTicking: boolean }) => (
            <GtkBox>
                <WindowTicker isTicking={isTicking} onTick={paused} />
                <WindowTicker onTick={clock} />
            </GtkBox>
        );
        const { rerender } = await render(<Paused isTicking />);
        await waitForFrames(countPaused, 1);

        await rerender(<Paused isTicking={false} />);
        const stopped = countPaused();
        await waitForFrames(countClock, 5);
        expect(countPaused()).toBe(stopped);

        await rerender(<Paused isTicking />);
        await waitForFrames(countPaused, 1);
    });

    it("removes the callback when the component unmounts", async () => {
        const [countRemoved, removed] = countTicks();
        const [countClock, clock] = countTicks();
        const Stage = ({ isShown }: { isShown: boolean }) => (
            <GtkBox>
                {isShown && <WindowTicker onTick={removed} />}
                <WindowTicker onTick={clock} />
            </GtkBox>
        );
        const { rerender } = await render(<Stage isShown />);
        await waitForFrames(countRemoved, 1);

        await rerender(<Stage isShown={false} />);
        const stopped = countRemoved();
        await waitForFrames(countClock, 5);

        expect(countRemoved()).toBe(stopped);
    });
});
