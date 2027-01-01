/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkEventControllerMotion,
    GtkEventControllerScroll,
    GtkGestureClick,
    GtkGestureDrag,
    GtkGestureLongPress,
    GtkGestureStylus,
    GtkGestureSwipe,
    GtkGestureZoom,
    GtkLabel,
    GtkOverlay,
    GtkScrolledWindow,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { configure, getConfig, render, screen, userEvent } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RADIUS = 100;
const CORNER = { x: 5, y: 5 };

class DiscWidget extends Gtk.Widget {
    override vfuncContains(x: number, y: number): boolean {
        return Math.hypot(x - RADIUS, y - RADIUS) <= RADIUS;
    }
}

const RegisteredDisc = registerClass(DiscWidget, { typeName: "MissedPressesDisc" });
const Disc = createElementComponent<GtkWidgetProps<DiscWidget>>("MissedPressesDisc", RegisteredDisc);
const initialConfig = { ...getConfig() };

const renderDisc = async (controllers: ReactNode): Promise<Gtk.Widget> => {
    await render(
        <GtkOverlay
            halign={Gtk.Align.START}
            valign={Gtk.Align.START}
            overlay={<Disc name="disc" controllers={controllers} />}
        >
            <GtkButton label="Behind" widthRequest={2 * RADIUS} heightRequest={2 * RADIUS} />
        </GtkOverlay>,
    );

    return screen.getByName("disc");
};

const attempt = (press: Promise<void>): Promise<boolean> =>
    press.then(
        () => true,
        () => false,
    );

describe("userEvent - presses outside the area in which a widget takes the pointer", () => {
    beforeEach(() => {
        configure({ actionabilityTimeout: 60 });
    });

    afterEach(() => {
        configure(initialConfig);
    });

    it("rejects a press that lands on the widget behind under the flag", async () => {
        const onPressed = vi.fn();
        const disc = await renderDisc(<GtkGestureClick onPressed={onPressed} />);
        const isTaken = !future.v3MissedPressErrors;
        expect(await attempt(userEvent.click(disc, CORNER))).toBe(isTaken);
        expect(await attempt(userEvent.click(disc, { ...CORNER, pointerType: "touch" }))).toBe(isTaken);
        expect(await attempt(userEvent.dblClick(disc, CORNER))).toBe(isTaken);
        expect(await attempt(userEvent.pointer(disc, "[MouseLeft>]", CORNER))).toBe(isTaken);
        expect(onPressed).toHaveBeenCalledTimes(isTaken ? 5 : 0);
    });

    it("rejects gestures that start on the widget behind under the flag", async () => {
        const onBegin = vi.fn();

        const disc = await renderDisc(
            <>
                <GtkGestureDrag onDragBegin={onBegin} />
                <GtkGestureLongPress onPressed={onBegin} />
                <GtkGestureStylus stylusOnly onDown={onBegin} />
                <GtkGestureZoom onScaleChanged={onBegin} />
            </>,
        );

        const isTaken = !future.v3MissedPressErrors;
        expect(await attempt(userEvent.drag(disc, 90, 90, { startX: 5, startY: 5 }))).toBe(isTaken);
        expect(await attempt(userEvent.longPress(disc, 5, 5))).toBe(isTaken);
        expect(await attempt(userEvent.stylus(disc, [CORNER]))).toBe(isTaken);
        expect(await attempt(userEvent.zoom(disc, 2, CORNER))).toBe(isTaken);
        expect(onBegin.mock.calls.length > 0).toBe(isTaken);
    });

    it("rejects a press outside the bounds of the widget under the flag", async () => {
        const onPressed = vi.fn();
        await render(<GtkLabel label="Save" controllers={<GtkGestureClick onPressed={onPressed} />} />);
        const isTaken = !future.v3MissedPressErrors;
        expect(await attempt(userEvent.click(screen.getByText("Save"), { x: -30, y: -30 }))).toBe(isTaken);
        expect(onPressed).toHaveBeenCalledTimes(isTaken ? 1 : 0);
    });

    it("takes presses inside the area, which may move and end outside it", async () => {
        const onPressed = vi.fn();
        const onDragEnd = vi.fn();
        const onSwipe = vi.fn();

        const disc = await renderDisc(
            <>
                <GtkGestureClick onPressed={onPressed} />
                <GtkGestureDrag onDragEnd={onDragEnd} />
                <GtkGestureSwipe onSwipe={onSwipe} />
            </>,
        );

        await userEvent.click(disc);
        await userEvent.click(disc, { x: 40, y: 40 });
        expect(onPressed).toHaveBeenCalledTimes(2);
        await userEvent.drag(disc, 300, 300, { startX: RADIUS, startY: RADIUS });
        expect(onDragEnd).toHaveBeenLastCalledWith(300, 300, expect.anything());
        await userEvent.swipe(disc, 3000, 0);
        expect(onSwipe).toHaveBeenLastCalledWith(3000, 0, expect.anything());
    });

    it("hovers and scrolls at any point", async () => {
        const onEnter = vi.fn();
        const onScroll = vi.fn(() => true);

        const disc = await renderDisc(
            <>
                <GtkEventControllerMotion onEnter={onEnter} />
                <GtkEventControllerScroll flags={Gtk.EventControllerScrollFlags.VERTICAL} onScroll={onScroll} />
            </>,
        );

        await userEvent.hover(disc, CORNER);
        await userEvent.scroll(disc, { y: 1 }, CORNER);
        expect(onEnter).toHaveBeenCalledOnce();
        expect(onScroll).toHaveBeenCalledOnce();
    });

    it("presses a widget that is covered, scrolled out of view or without a size", async () => {
        const onCovered = vi.fn();
        const onScrolledOut = vi.fn();
        const onEmpty = vi.fn();

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkOverlay overlay={<GtkBox name="cover" />}>
                    <GtkButton label="Covered" onClicked={onCovered} />
                </GtkOverlay>
                <GtkScrolledWindow heightRequest={100}>
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkBox heightRequest={900} />
                        <GtkButton label="Below" onClicked={onScrolledOut} />
                    </GtkBox>
                </GtkScrolledWindow>
                <GtkBox name="empty" controllers={<GtkGestureClick onPressed={onEmpty} />} />
            </GtkBox>,
        );

        await userEvent.click(screen.getByText("Covered"));
        await userEvent.click(screen.getByText("Below"));
        await userEvent.click(screen.getByName("empty"));
        expect(onCovered).toHaveBeenCalledOnce();
        expect(onScrolledOut).toHaveBeenCalledOnce();
        expect(onEmpty).toHaveBeenCalledOnce();
    });
});
