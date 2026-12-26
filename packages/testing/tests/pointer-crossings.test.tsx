/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkDragSource,
    GtkDrawingArea,
    GtkDropTarget,
    GtkEventControllerMotion,
    GtkEventControllerScroll,
    GtkGestureClick,
    GtkGestureDrag,
    GtkGestureLongPress,
    GtkGestureStylus,
    GtkGestureSwipe,
    GtkLabel,
    GtkMenuButton,
    GtkOverlay,
    GtkPopover,
} from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { queryAllControllers, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { withHostWindow } from "./widget-fixtures.js";

const tracked = (events: string[], name: string): ReactNode => (
    <GtkEventControllerMotion
        onEnter={() => events.push(`${name} enter`)}
        onLeave={() => events.push(`${name} leave`)}
        onMotion={() => events.push(`${name} motion`)}
    />
);

const hoverStateFor = (widget: Gtk.Widget): { hasHoverState: boolean; containsPointer: boolean } => ({
    hasHoverState: (widget.getStateFlags() & Gtk.StateFlags.PRELIGHT) !== 0,
    containsPointer: queryAllControllers(widget, Gtk.EventControllerMotion).some((controller) =>
        controller.containsPointer(),
    ),
});

const renderButtons = async () => {
    const events: string[] = [];
    const { container } = await render(
        <GtkBox name="board" orientation={Gtk.Orientation.VERTICAL} controllers={tracked(events, "board")}>
            <GtkButton
                name="first"
                label="First"
                onClicked={() => events.push("first clicked")}
                controllers={tracked(events, "first")}
            />
            <GtkButton
                name="second"
                label="Second"
                onClicked={() => events.push("second clicked")}
                controllers={tracked(events, "second")}
            />
        </GtkBox>,
    );
    const { findByName } = within(container);

    return { events, first: await findByName("first"), second: await findByName("second") };
};

const renderPads = async () => {
    const events: string[] = [];
    const { container } = await render(
        <GtkBox name="board" halign={Gtk.Align.START} controllers={tracked(events, "board")}>
            <GtkDrawingArea
                name="pad"
                contentWidth={120}
                contentHeight={80}
                controllers={
                    <>
                        {tracked(events, "pad")}
                        <GtkGestureDrag
                            onDragBegin={() => events.push("pad drag-begin")}
                            onDragEnd={(dx, dy) => events.push(`pad drag-end ${dx},${dy}`)}
                        />
                    </>
                }
            />
            <GtkDrawingArea name="other" contentWidth={120} contentHeight={80} controllers={tracked(events, "other")} />
        </GtkBox>,
    );
    const { findByName } = within(container);

    return { events, pad: await findByName("pad"), other: await findByName("other") };
};

type LayersProps = { events: string[]; isOverVisible?: boolean; isParentVisible?: boolean; isParentShown?: boolean };

const Layers = ({ events, isOverVisible = true, isParentVisible = true, isParentShown = true }: LayersProps) => (
    <GtkBox controllers={tracked(events, "board")}>
        <GtkOverlay
            overlay={
                isParentShown ? (
                    <GtkBox visible={isParentVisible}>
                        <GtkDrawingArea
                            name="over"
                            visible={isOverVisible}
                            contentWidth={120}
                            contentHeight={80}
                            controllers={tracked(events, "over")}
                        />
                    </GtkBox>
                ) : undefined
            }
        >
            <GtkDrawingArea name="under" contentWidth={120} contentHeight={80} controllers={tracked(events, "under")} />
        </GtkOverlay>
    </GtkBox>
);

const withElsewhere = (body: (elsewhere: Gtk.Widget) => Promise<void>): Promise<void> =>
    withHostWindow(async (host, content) => {
        const elsewhere = new Gtk.Button({ label: "Elsewhere" });
        content.append(elsewhere);
        host.present();
        await waitFor(() => {
            expect(elsewhere.getMapped()).toBe(true);
        });
        await body(elsewhere);
    });

const notifying = (events: string[], name: string): ReactNode => (
    <GtkEventControllerMotion
        onEnter={() => events.push(`${name} enter`)}
        onLeave={() => events.push(`${name} leave`)}
        onNotifyContainsPointer={(isContaining) => events.push(`${name} contains ${isContaining}`)}
        onNotifyIsPointer={(isPointer) => events.push(`${name} is ${isPointer}`)}
    />
);

describe("the pointer properties of motion controllers", () => {
    it("notify as the pointer enters a widget and as it leaves", async () => {
        const values: boolean[] = [];
        await render(
            <GtkButton
                label="Save"
                controllers={<GtkEventControllerMotion onNotifyContainsPointer={(value) => values.push(value)} />}
            />,
        );
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });

        await userEvent.hover(button);
        await userEvent.unhover(button);

        expect(values).toEqual([true, false]);
    });

    it("notify after leave and before enter as the pointer moves between a widget and its child", async () => {
        const events: string[] = [];
        await render(
            <GtkBox name="board" spacing={40} controllers={notifying(events, "board")}>
                <GtkLabel label="Left" controllers={notifying(events, "left")} />
                <GtkLabel label="Right" />
            </GtkBox>,
        );
        const left = screen.getByText("Left", { as: Gtk.Label });

        await userEvent.hover(left);
        expect(events.splice(0)).toEqual([
            "board contains true",
            "board enter",
            "left contains true",
            "left is true",
            "left enter",
        ]);

        await userEvent.hover(screen.getByName("board"), { x: left.getWidth() + 20, y: 1 });
        expect(events.splice(0)).toEqual(["left leave", "left contains false", "left is false", "board is true"]);

        await userEvent.hover(left);
        expect(events).toEqual(["board is false", "left contains true", "left is true", "left enter"]);
    });

    it("re-render a component that reads them with useProperty", async () => {
        const Status = () => {
            const [motion, setMotion] = useState<Gtk.EventControllerMotion | null>(null);
            const isHovered = useProperty(motion, "containsPointer") ?? false;

            return (
                <GtkLabel
                    name="status"
                    label={isHovered ? "Hovered" : "Idle"}
                    controllers={<GtkEventControllerMotion ref={setMotion} />}
                />
            );
        };
        await render(<Status />);
        const status = screen.getByName("status");

        await userEvent.hover(status);
        expect(status).toHaveTextContent("Hovered");

        await userEvent.unhover(status);
        expect(status).toHaveTextContent("Idle");
    });
});

describe.runIf(future.v3PointerCrossings)("pointer helpers under future.v3PointerCrossings", () => {
    const helperEvents: string[] = [];

    it("enters a button before clicking it", async () => {
        const onEnter = vi.fn();

        await render(<GtkButton label="Save" controllers={<GtkEventControllerMotion onEnter={onEnter} />} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

        expect(onEnter).toHaveBeenCalledTimes(1);
    });

    it("leaves the widget under the pointer, enters the target and moves to the press point before pressing", async () => {
        const { events, first, second } = await renderButtons();

        await userEvent.click(first);
        await userEvent.click(second);

        expect(events).toEqual([
            "board enter",
            "first enter",
            "first motion",
            "board motion",
            "first clicked",
            "first leave",
            "second enter",
            "second motion",
            "board motion",
            "second clicked",
        ]);
    });

    it("leaves the pointer over the widget it clicked, which takes the :hover state", async () => {
        const { first, second } = await renderButtons();

        await userEvent.click(first);
        await userEvent.click(second);

        expect(hoverStateFor(first)).toEqual({ hasHoverState: false, containsPointer: false });
        expect(hoverStateFor(second)).toEqual({ hasHoverState: true, containsPointer: true });
    });

    it("moves the pointer to the point it scrolls at, so a map can zoom about it", async () => {
        const events: string[] = [];
        await render(
            <GtkDrawingArea
                name="map"
                contentWidth={120}
                contentHeight={80}
                controllers={
                    <>
                        <GtkEventControllerMotion onMotion={(x, y) => events.push(`motion ${x},${y}`)} />
                        <GtkEventControllerScroll
                            flags={Gtk.EventControllerScrollFlags.VERTICAL}
                            onScroll={() => {
                                events.push("scroll");

                                return true;
                            }}
                        />
                    </>
                }
            />,
        );

        await userEvent.scroll(screen.getByName("map"), { y: -1 }, { x: 20, y: 30 });

        expect(events).toEqual(["motion 20,30", "scroll"]);
    });

    it("enters once when it clicks where hover moved the pointer, and presses again without moving", async () => {
        const { events, first } = await renderButtons();

        await userEvent.hover(first);
        await userEvent.click(first);
        await userEvent.dblClick(first);

        expect(events).toEqual([
            "board enter",
            "first enter",
            "first motion",
            "board motion",
            "first clicked",
            "first clicked",
            "first clicked",
        ]);
    });

    it("crosses onto the widget under the pointer when a drag ends over it, before the drag ends", async () => {
        const { events, pad, other } = await renderPads();

        await userEvent.drag(pad, 120, 0);

        expect(events).toEqual([
            "board enter",
            "pad enter",
            "pad motion",
            "board motion",
            "pad drag-begin",
            "pad motion",
            "board motion",
            "pad motion",
            "board motion",
            "pad leave",
            "other enter",
            "pad drag-end 120,0",
        ]);
        expect(hoverStateFor(pad)).toEqual({ hasHoverState: false, containsPointer: false });
        expect(hoverStateFor(other)).toEqual({ hasHoverState: true, containsPointer: true });
    });

    it("moves the held pointer onto the widget a release token names before releasing it there", async () => {
        const { events, pad, other } = await renderPads();

        await userEvent.pointer(pad, "[MouseLeft>]");
        await userEvent.pointer(other, "[/MouseLeft]");

        expect(events).toEqual([
            "board enter",
            "pad enter",
            "pad motion",
            "board motion",
            "pad drag-begin",
            "pad motion",
            "board motion",
            "pad leave",
            "other enter",
            "pad drag-end 120,0",
        ]);
    });

    it("leaves the window's widgets when it moves onto a widget in a popover", async () => {
        const events: string[] = [];
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL} controllers={tracked(events, "board")}>
                <GtkMenuButton
                    label="Menu"
                    controllers={tracked(events, "menu")}
                    popover={
                        <GtkPopover>
                            <GtkButton label="Item" onClicked={() => events.push("item clicked")} />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        const item = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Item" });
        await userEvent.click(item);

        expect(events).toEqual([
            "board enter",
            "menu enter",
            "menu motion",
            "board motion",
            "menu leave",
            "board leave",
            "item clicked",
        ]);
        expect(hoverStateFor(item).hasHoverState).toBe(true);
    });

    it("leaves the widgets of one window when it moves onto a widget in another", async () => {
        const events: string[] = [];
        await render(<GtkButton label="Main" controllers={tracked(events, "main")} />);
        const main = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main" });

        await withHostWindow(async (host, content) => {
            const hosted = new Gtk.Button({ label: "Hosted" });
            const motion = new Gtk.EventControllerMotion();
            motion.connect("enter", () => events.push("hosted enter"));
            motion.connect("motion", () => events.push("hosted motion"));
            hosted.addController(motion);
            hosted.connect("clicked", () => events.push("hosted clicked"));
            content.append(hosted);
            host.present();

            await userEvent.hover(main);
            await userEvent.click(hosted);

            expect(events).toEqual([
                "main enter",
                "main motion",
                "main leave",
                "hosted enter",
                "hosted motion",
                "hosted clicked",
            ]);
            expect(hoverStateFor(main)).toEqual({ hasHoverState: false, containsPointer: false });
            expect(hoverStateFor(hosted)).toEqual({ hasHoverState: true, containsPointer: true });
        });
    });

    it.each([
        {
            helper: "click",
            controller: <GtkGestureClick onPressed={(n) => helperEvents.push(`pressed ${n}`)} />,
            run: (canvas: Gtk.Widget) => userEvent.click(canvas),
            signal: "pressed 1",
        },
        {
            helper: "dblClick",
            controller: <GtkGestureClick onPressed={(n) => helperEvents.push(`pressed ${n}`)} />,
            run: (canvas: Gtk.Widget) => userEvent.dblClick(canvas),
            signal: "pressed 1",
        },
        {
            helper: "tripleClick",
            controller: <GtkGestureClick onPressed={(n) => helperEvents.push(`pressed ${n}`)} />,
            run: (canvas: Gtk.Widget) => userEvent.tripleClick(canvas),
            signal: "pressed 1",
        },
        {
            helper: "pointer",
            controller: (
                <GtkGestureClick button={Gdk.BUTTON_SECONDARY} onPressed={(n) => helperEvents.push(`pressed ${n}`)} />
            ),
            run: (canvas: Gtk.Widget) => userEvent.pointer(canvas, "[MouseRight]"),
            signal: "pressed 1",
        },
        {
            helper: "drag",
            controller: <GtkGestureDrag onDragBegin={() => helperEvents.push("drag-begin")} />,
            run: (canvas: Gtk.Widget) => userEvent.drag(canvas, 10, 0),
            signal: "drag-begin",
        },
        {
            helper: "longPress",
            controller: <GtkGestureLongPress onPressed={() => helperEvents.push("long-pressed")} />,
            run: (canvas: Gtk.Widget) => userEvent.longPress(canvas),
            signal: "long-pressed",
        },
        {
            helper: "swipe",
            controller: <GtkGestureSwipe onSwipe={() => helperEvents.push("swiped")} />,
            run: (canvas: Gtk.Widget) => userEvent.swipe(canvas, 100, 0),
            signal: "swiped",
        },
        {
            helper: "stylus",
            controller: (
                <GtkGestureStylus
                    onProximity={() => helperEvents.push("proximity")}
                    onDown={() => helperEvents.push("down")}
                />
            ),
            run: (canvas: Gtk.Widget) => userEvent.stylus(canvas, [{ x: 10, y: 10, pressure: 0.5 }]),
            signal: "down",
        },
        {
            helper: "scroll",
            controller: (
                <GtkEventControllerScroll
                    flags={Gtk.EventControllerScrollFlags.VERTICAL}
                    onScroll={() => {
                        helperEvents.push("scrolled");

                        return true;
                    }}
                />
            ),
            run: (canvas: Gtk.Widget) => userEvent.scroll(canvas, { y: 1 }),
            signal: "scrolled",
        },
    ])("moves the pointer onto the widget before $helper", async ({ controller, run, signal }) => {
        helperEvents.length = 0;
        await render(
            <GtkDrawingArea
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Canvas"
                contentWidth={120}
                contentHeight={80}
                controllers={
                    <>
                        {tracked(helperEvents, "canvas")}
                        {controller}
                    </>
                }
            />,
        );

        await run(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" }));

        expect(helperEvents[0]).toBe("canvas enter");
        expect(helperEvents.indexOf("canvas motion")).toBeLessThan(helperEvents.indexOf(signal));
    });

    it("moves a held pointer onto the widget hover names without crossing until the release", async () => {
        const { events, pad, other } = await renderPads();

        await userEvent.pointer(pad, "[MouseLeft>]");
        events.length = 0;
        await userEvent.hover(other);

        expect(events).toEqual(["pad motion", "board motion"]);
        expect(hoverStateFor(other)).toEqual({ hasHoverState: false, containsPointer: false });

        await userEvent.pointer(other, "[/MouseLeft]");

        expect(events).toEqual(["pad motion", "board motion", "pad leave", "other enter", "pad drag-end 120,0"]);
    });

    it("leaves a held pointer where hover moved it when the pressed widget follows it", async () => {
        const offsets: number[] = [];
        const Handle = () => {
            const [start, setStart] = useState(0);

            return (
                <GtkDrawingArea
                    name="handle"
                    halign={Gtk.Align.START}
                    marginStart={start}
                    contentWidth={40}
                    contentHeight={40}
                    controllers={
                        <GtkGestureDrag
                            onDragUpdate={(dx) => {
                                offsets.push(dx);
                                setStart(dx);
                            }}
                        />
                    }
                />
            );
        };
        await render(
            <GtkBox name="track" orientation={Gtk.Orientation.VERTICAL}>
                <Handle />
            </GtkBox>,
        );
        const track = screen.getByName("track");

        await userEvent.pointer(screen.getByName("handle"), "[MouseLeft>]", { x: 10, y: 10 });
        await userEvent.hover(track, { x: 90, y: 10 });
        await userEvent.hover(track, { x: 90, y: 10 });
        await userEvent.pointer(track, "[/MouseLeft]", { x: 90, y: 10 });

        expect(offsets).toEqual([80]);
    });

    it("moves a held pointer off the window on unhover without leaving the widget that took the press", async () => {
        const { events, pad, other } = await renderPads();

        await userEvent.pointer(pad, "[MouseLeft>]");
        events.length = 0;
        await userEvent.unhover(pad);

        expect(events).toEqual(["pad motion", "board motion"]);
        expect(hoverStateFor(pad)).toEqual({ hasHoverState: true, containsPointer: true });

        await userEvent.pointer(other, "[/MouseLeft]");

        expect(events.slice(2)).toEqual([
            "pad motion",
            "board motion",
            "pad leave",
            "other enter",
            "pad drag-end 120,0",
        ]);
    });

    it("moves a held pointer just off its window when hover targets a widget in another window", async () => {
        const { events, pad } = await renderPads();

        await withElsewhere(async (elsewhere) => {
            await userEvent.pointer(pad, "[MouseLeft>]");
            events.length = 0;

            await userEvent.hover(elsewhere);
            await userEvent.pointer(elsewhere, "[/MouseLeft]");

            expect(events.slice(0, 4)).toEqual(["pad motion", "board motion", "pad leave", "board leave"]);
        });
    });

    it("leaves a held pointer where it is when unhover targets a widget in another window", async () => {
        const { events, pad } = await renderPads();

        await withElsewhere(async (elsewhere) => {
            await userEvent.pointer(pad, "[MouseLeft>]");
            events.length = 0;

            await userEvent.unhover(elsewhere);

            expect(events).toEqual([]);
        });
    });

    it.each([
        { change: "is hidden", props: { isOverVisible: false }, expected: ["over leave"] },
        {
            change: "is hidden with its parent",
            props: { isParentVisible: false },
            expected: ["over leave", "under enter"],
        },
        { change: "is removed with its parent", props: { isParentShown: false }, expected: ["under enter"] },
    ])("re-picks the pointer at once when the widget under it $change", async ({ props, expected }) => {
        const events: string[] = [];
        const { rerender } = await render(<Layers events={events} />);
        const under = screen.getByName("under");
        await userEvent.hover(screen.getByName("over"));
        events.length = 0;

        await rerender(<Layers events={events} {...props} />);

        expect(events).toEqual(expected);
        expect(hoverStateFor(under).containsPointer).toBe(expected.includes("under enter"));
    });

    it("leaves the widgets of a popover that closes under the pointer", async () => {
        const events: string[] = [];
        const popover = createRef<Gtk.Popover>();
        await render(
            <GtkMenuButton
                label="Menu"
                popover={
                    <GtkPopover ref={popover} autohide={false} controllers={tracked(events, "popover")}>
                        <GtkButton label="Item" controllers={tracked(events, "item")} />
                    </GtkPopover>
                }
            />,
        );
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        await userEvent.hover(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Item" }));
        events.length = 0;

        popover.current?.popdown();

        expect(events).toEqual(["item leave", "popover leave"]);
    });

    it("takes the pointer off the widget hover moved it onto before drop moves the display's pointer", async () => {
        const events: string[] = [];
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton label="Near" controllers={tracked(events, "near")} />
                <GtkLabel
                    label="Drop here"
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onDrop={() => {
                                events.push("dropped");

                                return true;
                            }}
                        />
                    }
                />
            </GtkBox>,
        );

        await userEvent.hover(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Near" }));
        await userEvent.drop(screen.getByText("Drop here"), "payload");

        expect(events).toEqual(["near enter", "near motion", "near leave", "dropped"]);
    });

    it("drags a row by the handle it shows on hover, and leaves the row once the drag has begun", async () => {
        const events: string[] = [];
        const Row = () => {
            const [isHovered, setIsHovered] = useState(false);

            return (
                <GtkBox
                    controllers={
                        <GtkEventControllerMotion
                            onNotifyContainsPointer={(isContaining) => events.push(`row contains ${isContaining}`)}
                            onEnter={() => {
                                events.push("row enter");
                                setIsHovered(true);
                            }}
                            onLeave={() => {
                                events.push("row leave");
                                setIsHovered(false);
                            }}
                        />
                    }
                >
                    <GtkLabel label="Row" />
                    <GtkLabel
                        label="Handle"
                        visible={isHovered}
                        controllers={
                            <GtkDragSource
                                onPrepare={() => Gdk.ContentProvider.newForValue("row")}
                                onDragBegin={() => {
                                    events.push("drag begin");
                                }}
                            />
                        }
                    />
                </GtkBox>
            );
        };
        await render(
            <GtkBox>
                <Row />
                <GtkLabel
                    label="Target"
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onDrop={() => {
                                events.push("dropped");

                                return true;
                            }}
                        />
                    }
                />
            </GtkBox>,
        );

        await userEvent.hover(screen.getByText("Row"));
        await userEvent.dragAndDrop(await screen.findByText("Handle"), screen.getByText("Target"));

        expect(events).toEqual([
            "row contains true",
            "row enter",
            "drag begin",
            "row leave",
            "row contains false",
            "dropped",
        ]);
    });
});

describe.skipIf(future.v3PointerCrossings)("pointer helpers without future.v3PointerCrossings", () => {
    it("clicks a button without entering it", async () => {
        const onEnter = vi.fn();

        await render(<GtkButton label="Save" controllers={<GtkEventControllerMotion onEnter={onEnter} />} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

        expect(onEnter).not.toHaveBeenCalled();
    });

    it("presses where it is asked while the pointer stays where hover moved it", async () => {
        const { events, first, second } = await renderButtons();

        await userEvent.hover(first);
        await userEvent.click(second);

        expect(events).toEqual(["board enter", "first enter", "first motion", "board motion", "second clicked"]);
        expect(hoverStateFor(first)).toEqual({ hasHoverState: false, containsPointer: true });
        expect(hoverStateFor(second)).toEqual({ hasHoverState: false, containsPointer: false });
    });

    it("ends a drag over another widget without crossing onto it", async () => {
        const { events, pad, other } = await renderPads();

        await userEvent.drag(pad, 120, 0);

        expect(events).toEqual([
            "pad drag-begin",
            "pad motion",
            "board motion",
            "pad motion",
            "board motion",
            "pad drag-end 120,0",
        ]);
        expect(hoverStateFor(other)).toEqual({ hasHoverState: false, containsPointer: false });
    });
});
