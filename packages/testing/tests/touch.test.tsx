import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkEventControllerMotion,
    GtkFlowBox,
    GtkGestureClick,
    GtkGestureDrag,
    GtkGestureLongPress,
    GtkGestureRotate,
    GtkGestureStylus,
    GtkGestureSwipe,
    GtkGestureZoom,
    GtkLabel,
    GtkListBox,
    GtkScale,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const { CLAIMED } = Gtk.EventSequenceState;
const { MULTIPLE } = Gtk.SelectionMode;
const TOUCH = { pointerType: "touch" } as const;

const renderCard = async (controllers: ReactNode): Promise<Gtk.Widget> => {
    await render(<GtkBox name="card" widthRequest={200} heightRequest={200} controllers={controllers} />);

    return screen.getByName("card");
};

const claim = (gesture: Gtk.Gesture): void => {
    gesture.setState(CLAIMED);
};

describe("a touch-only gesture", () => {
    it.each<[string, (onRun: () => void) => ReactElement, (card: Gtk.Widget, touch?: typeof TOUCH) => Promise<void>]>([
        [
            "a swipe",
            (onRun) => <GtkGestureSwipe touchOnly onSwipe={onRun} />,
            (card, touch) => userEvent.swipe(card, -800, 0, touch),
        ],
        [
            "a long press",
            (onRun) => <GtkGestureLongPress touchOnly onPressed={onRun} />,
            (card, touch) => userEvent.longPress(card, undefined, undefined, touch),
        ],
        [
            "a drag",
            (onRun) => <GtkGestureDrag touchOnly onDragEnd={onRun} />,
            (card, touch) => userEvent.drag(card, 20, 0, touch),
        ],
    ])("runs %s by touch and rejects it with the mouse", async (_name, createGesture, run) => {
        const onRun = vi.fn();
        const card = await renderCard(createGesture(onRun));
        await expect(run(card)).rejects.toThrow();
        expect(onRun).not.toHaveBeenCalled();
        await run(card, TOUCH);
        expect(onRun).toHaveBeenCalledOnce();
    });

    it("takes clicks by touch only", async () => {
        const presses: number[] = [];
        const card = await renderCard(<GtkGestureClick touchOnly onPressed={(nPress) => presses.push(nPress)} />);
        await userEvent.click(card);
        expect(presses).toEqual([]);
        await userEvent.dblClick(card, TOUCH);
        await userEvent.tripleClick(card, TOUCH);
        expect(presses).toEqual([1, 2, 1, 2, 3]);
    });

    it("runs for a drag that an ancestor's gesture takes with the mouse", async () => {
        const log: string[] = [];

        await render(
            <GtkBox controllers={<GtkGestureDrag onDragEnd={() => log.push("around")} />}>
                <GtkLabel controllers={<GtkGestureDrag touchOnly onDragEnd={() => log.push("touch")} />}>
                    Photo
                </GtkLabel>
            </GtkBox>,
        );

        const photo = screen.getByText("Photo");
        await userEvent.drag(photo, 20, 0);
        expect(log).toEqual(["around"]);
        await userEvent.drag(photo, 20, 0, TOUCH);
        expect(log).toEqual(["around", "touch", "around"]);
    });
});

describe("a widget in a scrolled window", () => {
    it("rejects a long press without a gesture of the app", async () => {
        await render(
            <GtkScrolledWindow>
                <GtkLabel>Photo</GtkLabel>
            </GtkScrolledWindow>,
        );

        const photo = screen.getByText("Photo");
        await expect(userEvent.longPress(photo)).rejects.toThrow();
        await expect(userEvent.longPress(photo, undefined, undefined, TOUCH)).rejects.toThrow();
    });
});

describe("a finger", () => {
    it("presses the primary button, whose mask the handlers do not read", async () => {
        const log: string[] = [];

        const record =
            (name: string) =>
            (_x: number, _y: number, gesture: Gtk.GestureDrag): void => {
                log.push(`${name} ${String(gesture.getCurrentButton())} ${String(gesture.getCurrentEventState())}`);
            };

        const card = await renderCard(
            <GtkGestureDrag onDragBegin={record("begin")} onDragUpdate={record("update")} onDragEnd={record("end")} />,
        );

        await userEvent.drag(card, 20, 0, { ...TOUCH, steps: 1 });
        expect(log).toEqual(["begin 1 0", "update 1 0", "end 1 0"]);
    });

    it("sends no motion", async () => {
        const onMotion = vi.fn();
        const onDragUpdate = vi.fn();

        const card = await renderCard(
            <>
                <GtkEventControllerMotion onMotion={onMotion} />
                <GtkGestureDrag onDragUpdate={onDragUpdate} />
            </>,
        );

        await userEvent.drag(card, 20, 0, TOUCH);
        expect(onDragUpdate).toHaveBeenCalled();
        expect(onMotion).not.toHaveBeenCalled();
    });

    it("clicks a button", async () => {
        const onClicked = vi.fn();
        await render(<GtkButton label="Save" onClicked={onClicked} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON), TOUCH);
        expect(onClicked).toHaveBeenCalledOnce();
    });

    it("toggles the row of a list box", async () => {
        const listBox = createRef<Gtk.ListBox>();

        await render(
            <GtkListBox ref={listBox} selectionMode={MULTIPLE} activateOnSingleClick={false}>
                <GtkLabel>First</GtkLabel>
                <GtkLabel>Second</GtkLabel>
            </GtkListBox>,
        );

        const getSelected = (): number[] | undefined => listBox.current?.getSelectedRows().map((row) => row.getIndex());
        listBox.current?.unselectAll();
        await userEvent.click(screen.getByText("First"), TOUCH);
        await userEvent.click(screen.getByText("Second"), TOUCH);
        expect(getSelected()).toEqual([0, 1]);
        await userEvent.click(screen.getByText("First"), TOUCH);
        expect(getSelected()).toEqual([1]);
        await userEvent.click(screen.getByText("First"));
        expect(getSelected()).toEqual([0]);
    });

    it("toggles the child of a flow box", async () => {
        const flowBox = createRef<Gtk.FlowBox>();

        await render(
            <GtkFlowBox ref={flowBox} selectionMode={MULTIPLE} activateOnSingleClick={false}>
                <GtkLabel>First</GtkLabel>
                <GtkLabel>Second</GtkLabel>
            </GtkFlowBox>,
        );

        flowBox.current?.unselectAll();
        await userEvent.click(screen.getByText("First"), TOUCH);
        await userEvent.click(screen.getByText("Second"), TOUCH);
        await userEvent.click(screen.getByText("First"), TOUCH);
        expect(flowBox.current?.getSelectedChildren().map((child) => child.getIndex())).toEqual([1]);
    });

    it("cannot drag a slider", async () => {
        await render(<GtkScale accessibleLabel="Volume" />);
        await expect(userEvent.drag(screen.getByLabelText("Volume"), 20, 0, TOUCH)).rejects.toThrow();
    });
});

describe("a pinch", () => {
    const recordPinch = (onZoom?: Partial<Record<"begin" | "change", (gesture: Gtk.Gesture) => void>>) => {
        const log: string[] = [];

        const zoom = (
            <GtkGestureZoom
                key="zoom"
                onBegin={(_sequence, gesture) => {
                    log.push("zoom begin");
                    onZoom?.begin?.(gesture);
                }}
                onScaleChanged={(scale, gesture) => {
                    log.push(`scale ${String(scale)} ${String(gesture.getScaleDelta())}`);
                    onZoom?.change?.(gesture);
                }}
                onCancel={() => log.push("zoom cancel")}
                onEnd={() => log.push("zoom end")}
            />
        );

        const rotate = (
            <GtkGestureRotate
                key="rotate"
                onBegin={() => log.push("rotate begin")}
                onAngleChanged={(_angle, delta, gesture) =>
                    log.push(`angle ${String(delta)} ${String(gesture.getAngleDelta())}`)
                }
                onCancel={() => log.push("rotate cancel")}
                onEnd={() => log.push("rotate end")}
            />
        );

        return { log, zoom, rotate };
    };

    it("runs the zoom and rotate gestures of the widget together", async () => {
        const { log, zoom, rotate } = recordPinch();
        const card = await renderCard([zoom, rotate]);
        await userEvent.zoom(card, 1.2);

        expect(log).toEqual(["rotate begin", "zoom begin", "angle 0 0", "scale 1.2 1.2", "rotate end", "zoom end"]);

        log.length = 0;
        await userEvent.rotate(card, 2, 0.5);

        expect(log).toEqual(["rotate begin", "zoom begin", "angle 0.5 0.5", "scale 1 1", "rotate end", "zoom end"]);
    });

    it("ends a rotate gesture when a zoom gesture that is not grouped with it claims the fingers", async () => {
        const atBegin = recordPinch({ begin: claim });
        const first = await render(<GtkBox name="first" controllers={[atBegin.zoom, atBegin.rotate]} />);
        await userEvent.rotate(first.getByName("first"), 1);

        expect(atBegin.log).toEqual([
            "rotate begin",
            "zoom begin",
            "rotate cancel",
            "rotate end",
            "rotate cancel",
            "scale 1 1",
            "zoom end",
        ]);

        const atChange = recordPinch({ change: claim });
        const second = await render(<GtkBox name="second" controllers={[atChange.zoom, atChange.rotate]} />);
        await userEvent.zoom(second.getByName("second"), 1.2);

        expect(atChange.log).toEqual([
            "rotate begin",
            "zoom begin",
            "angle 0 0",
            "scale 1.2 1.2",
            "rotate cancel",
            "rotate end",
            "rotate cancel",
            "zoom end",
        ]);
    });

    it("ends the gestures that one finger began", async () => {
        const log: string[] = [];

        const card = await renderCard(
            <>
                <GtkGestureZoom onScaleChanged={(scale) => log.push(`scale ${String(scale)}`)} />
                <GtkGestureClick
                    onPressed={() => log.push("pressed")}
                    onReleased={() => log.push("released")}
                    onStopped={() => log.push("stopped")}
                />
                <GtkGestureDrag onDragBegin={() => log.push("drag-begin")} onDragEnd={() => log.push("drag-end")} />
                <GtkGestureSwipe onSwipe={() => log.push("swipe")} />
                <GtkGestureLongPress onCancelled={() => log.push("cancelled")} />
            </>,
        );

        await userEvent.zoom(card, 1.2);
        expect(log).toEqual(["drag-begin", "pressed", "cancelled", "drag-end", "scale 1.2", "stopped"]);
    });

    it("leaves a gesture that follows one finger only", async () => {
        const log: string[] = [];

        const card = await renderCard(
            <>
                <GtkGestureZoom onScaleChanged={(scale) => log.push(`scale ${String(scale)}`)} />
                <GtkGestureDrag
                    exclusive
                    onDragBegin={() => log.push("drag-begin")}
                    onDragEnd={() => log.push("drag-end")}
                />
            </>,
        );

        await userEvent.zoom(card, 1.2);
        expect(log).toEqual(["drag-begin", "scale 1.2", "drag-end"]);
    });

    it("does not reach the widget when a gesture around it has claimed a finger", async () => {
        const onScaleChanged = vi.fn();

        await render(
            <GtkBox
                controllers={
                    <GtkGestureDrag
                        propagationPhase={Gtk.PropagationPhase.CAPTURE}
                        onDragBegin={(_x, _y, gesture) => {
                            claim(gesture);
                        }}
                    />
                }
            >
                <GtkLabel controllers={<GtkGestureZoom onScaleChanged={onScaleChanged} />}>Photo</GtkLabel>
            </GtkBox>,
        );

        await userEvent.zoom(screen.getByText("Photo"), 1.2);
        expect(onScaleChanged).not.toHaveBeenCalled();
    });

    it("cancels when the app resets the gesture", async () => {
        const { log, zoom } = recordPinch({
            change: (gesture) => {
                gesture.reset();
            },
        });

        await userEvent.zoom(await renderCard(zoom), 1.2);
        expect(log).toEqual(["zoom begin", "scale 1.2 1.2", "zoom cancel", "zoom end", "zoom cancel"]);
    });

    it("presses a stylus gesture that takes touch with each finger", async () => {
        const log: string[] = [];

        const card = await renderCard(
            <>
                <GtkGestureStylus stylusOnly={false} onDown={() => log.push("down")} onUp={() => log.push("up")} />
                <GtkGestureZoom onScaleChanged={() => log.push("scale")} />
            </>,
        );

        await userEvent.zoom(card, 1.2);
        expect(log).toEqual(["down", "down", "scale", "up", "up"]);
    });
});
