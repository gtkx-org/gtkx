import * as Gtk from "@gtkx/gi/gtk";
import { GMenu } from "@gtkx/jsx/gio";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkGestureClick,
    GtkGestureDrag,
    GtkGestureLongPress,
    GtkGesturePan,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkPopover,
    GtkPopoverMenuBar,
    GtkSpinButton,
} from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";
import { spinButtonPart } from "./event-render-setup.js";

type BoxKind = "list box" | "flow box";
type Click = [modifiers: string[], name: string, selected: string];

const NAMES = ["A", "B", "C", "D", "E"];
const BOX_KINDS: BoxKind[] = ["list box", "flow box"];

const loggingClick = (
    log: string[],
    name: string,
    propagationPhase = Gtk.PropagationPhase.BUBBLE,
    onPressed?: () => void,
): ReactElement => (
    <GtkGestureClick
        key={name}
        button={0}
        propagationPhase={propagationPhase}
        onPressed={() => {
            log.push(`${name} pressed`);
            onPressed?.();
        }}
        onReleased={() => log.push(`${name} released`)}
        onCancel={() => log.push(`${name} cancel`)}
    />
);

const renderBox = async (
    kind: BoxKind,
    selectionMode: Gtk.SelectionMode,
    onChanged: () => void = () => undefined,
): Promise<() => string> => {
    await render(
        kind === "list box" ? (
            <GtkListBox
                name="box"
                selectionMode={selectionMode}
                activateOnSingleClick={false}
                onSelectedRowsChanged={onChanged}
            >
                {NAMES.map((name) => (
                    <GtkListBoxRow key={name} name={name}>
                        <GtkLabel label={name} />
                    </GtkListBoxRow>
                ))}
            </GtkListBox>
        ) : (
            <GtkFlowBox
                name="box"
                selectionMode={selectionMode}
                activateOnSingleClick={false}
                minChildrenPerLine={5}
                maxChildrenPerLine={5}
                onSelectedChildrenChanged={onChanged}
            >
                {NAMES.map((name) => (
                    <GtkFlowBoxChild key={name} name={name}>
                        <GtkLabel label={name} />
                    </GtkFlowBoxChild>
                ))}
            </GtkFlowBox>
        ),
    );

    const box = screen.getByName("box");

    return () => {
        const selected = box instanceof Gtk.ListBox ? box.getSelectedRows() : [];
        const children = box instanceof Gtk.FlowBox ? box.getSelectedChildren() : selected;

        return children.map((child) => child.getName()).join("");
    };
};

const clickWith = async (modifiers: string[], name: string): Promise<void> => {
    for (const modifier of modifiers) {
        await userEvent.keyboard(`{${modifier}>}`);
    }

    await userEvent.click(screen.getByText(name));

    for (const modifier of modifiers) {
        await userEvent.keyboard(`{/${modifier}}`);
    }
};

const renderSpinButton = async (log: string[] = [], isEditable = true): Promise<Gtk.SpinButton> => {
    await render(
        <GtkBox controllers={loggingClick(log, "outer")}>
            <GtkSpinButton
                editable={isEditable}
                adjustment={<GtkAdjustment value={20} upper={50} stepIncrement={1} pageIncrement={7} />}
            />
        </GtkBox>,
    );

    return screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { as: Gtk.SpinButton });
};

describe("a popover that opens during a press", () => {
    it("cancels the gestures that captured the press on a menu bar item", async () => {
        const log: string[] = [];

        await render(
            <GtkBox
                controllers={
                    <>
                        {loggingClick(log, "capture", Gtk.PropagationPhase.CAPTURE)}
                        <GtkGestureLongPress
                            propagationPhase={Gtk.PropagationPhase.CAPTURE}
                            onCancel={() => log.push("long press cancel")}
                        />
                        <GtkGestureDrag
                            propagationPhase={Gtk.PropagationPhase.CAPTURE}
                            onCancel={() => log.push("drag cancel")}
                            onDragEnd={() => log.push("drag end")}
                        />
                        {loggingClick(log, "bubble")}
                    </>
                }
            >
                <GtkPopoverMenuBar
                    menuModel={<GMenu items={[{ label: "File", submenu: [{ label: "Open", action: "win.open" }] }]} />}
                />
            </GtkBox>,
        );

        await userEvent.click(screen.getByText("File"));
        expect(screen.getByText("Open").getMapped()).toBe(true);
        expect(log).toHaveLength(5);
        expect(log[0]).toBe("capture pressed");
        expect(log).toEqual(expect.arrayContaining(["capture cancel", "long press cancel", "drag cancel", "drag end"]));
    });

    it("cancels the gesture that shows it and leaves the press out of the gestures around it", async () => {
        const log: string[] = [];
        const popover = createRef<Gtk.Popover>();

        await render(
            <GtkBox controllers={loggingClick(log, "outer")}>
                <GtkBox controllers={loggingClick(log, "opener", undefined, () => popover.current?.popup())}>
                    <GtkLabel label="Target" />
                    <GtkPopover ref={popover}>
                        <GtkButton label="Copy" />
                    </GtkPopover>
                </GtkBox>
            </GtkBox>,
        );

        await userEvent.pointer(screen.getByText("Target"), "[MouseRight]");
        expect(log).toEqual(["opener pressed", "opener cancel"]);
    });

    it("cancels every gesture that got the press when state set by a handler shows it", async () => {
        const log: string[] = [];

        const App = (): ReactElement => {
            const [isOpen, setOpen] = useState(false);

            return (
                <GtkBox controllers={loggingClick(log, "outer")}>
                    <GtkBox controllers={loggingClick(log, "opener", undefined, () => setOpen(true))}>
                        <GtkLabel label="Target" />
                        <GtkPopover visible={isOpen} onClosed={() => setOpen(false)}>
                            <GtkButton label="Copy" />
                        </GtkPopover>
                    </GtkBox>
                </GtkBox>
            );
        };

        await render(<App />);
        await userEvent.pointer(screen.getByText("Target"), "[MouseRight>]");
        await waitFor(() => expect(log).toEqual(["opener pressed", "outer pressed", "opener cancel", "outer cancel"]));
        await userEvent.pointer(screen.getByText("Target"), "[/MouseRight]");
        expect(log).toHaveLength(4);
    });

    it("lets the gestures go on when it does not hide on a press outside it", async () => {
        const log: string[] = [];
        const popover = createRef<Gtk.Popover>();

        await render(
            <GtkBox controllers={loggingClick(log, "opener", undefined, () => popover.current?.popup())}>
                <GtkLabel label="Target" />
                <GtkPopover ref={popover} autohide={false} />
            </GtkBox>,
        );

        await userEvent.pointer(screen.getByText("Target"), "[MouseRight]");
        expect(log).toEqual(["opener pressed", "opener released"]);
    });
});

describe("a widget that is disabled or hidden during a press", () => {
    const { CAPTURE } = Gtk.PropagationPhase;

    const disable = (name: string): void => {
        screen.getByName(name).setSensitive(false);
    };

    const hide = (name: string): void => {
        screen.getByName(name).setVisible(false);
    };

    it("ends the press on a spin button's + that reaches the limit without claiming it", async () => {
        const log: string[] = [];

        await render(
            <GtkBox controllers={loggingClick(log, "box", CAPTURE)}>
                <GtkSpinButton adjustment={<GtkAdjustment value={49} upper={50} stepIncrement={1} />} />
            </GtkBox>,
        );

        await userEvent.click(spinButtonPart("up"));
        expect(log).toEqual(["box pressed", "box released"]);
    });

    it.each([
        ["disabled", disable],
        ["hidden", hide],
    ])("cancels its gesture and ends the press there when its handler leaves it %s", async (_state, change) => {
        const log: string[] = [];

        await render(
            <GtkBox controllers={[loggingClick(log, "capture", CAPTURE), loggingClick(log, "bubble")]}>
                <GtkLabel
                    name="label"
                    label="Label"
                    controllers={loggingClick(log, "label", undefined, () => {
                        change("label");
                    })}
                />
            </GtkBox>,
        );

        await userEvent.click(screen.getByName("label"));
        expect(log).toEqual(["capture pressed", "label pressed", "label cancel", "capture released"]);
    });

    it("cancels the gestures in it and leaves its other gestures out of the press", async () => {
        const log: string[] = [];

        const disabling = loggingClick(log, "disabling", CAPTURE, () => {
            disable("box");
        });

        await render(
            <GtkBox controllers={loggingClick(log, "outer", CAPTURE)}>
                <GtkBox name="box" controllers={[loggingClick(log, "other", CAPTURE), disabling]}>
                    <GtkLabel name="label" label="Label" controllers={loggingClick(log, "label")} />
                </GtkBox>
            </GtkBox>,
        );

        await userEvent.click(screen.getByName("label"));
        expect(log).toEqual(["outer pressed", "disabling pressed", "disabling cancel", "outer released"]);
    });

    it("does not click a button that is enabled again before the release", async () => {
        const log: string[] = [];

        await render(
            <GtkBox name="box">
                <GtkButton name="button" label="Button" onClicked={() => log.push("clicked")} />
            </GtkBox>,
        );

        const button = screen.getByName("button");
        await userEvent.pointer(button, "[MouseLeft>]");
        button.setSensitive(false);
        button.setSensitive(true);
        await userEvent.pointer(button, "[/MouseLeft]");
        expect(log).toEqual([]);
        await userEvent.click(button);
        expect(log).toEqual(["clicked"]);
    });
});

describe("a press on a spin button's step buttons", () => {
    it.each([
        ["up", 27],
        ["down", 13],
    ] as const)("moves the value by a page when the middle button presses %s", async (part, value) => {
        const log: string[] = [];
        const spinButton = await renderSpinButton(log);
        await userEvent.pointer(spinButtonPart(part), "[MouseMiddle>]");
        expect(spinButton.getValue()).toBe(value);
        await userEvent.pointer(spinButtonPart(part), "[/MouseMiddle]");
        expect(spinButton.getValue()).toBe(value);
        expect(log).toEqual([]);
    });

    it.each([
        ["up", 50],
        ["down", 0],
    ] as const)("moves the value to its limit when the right button is released on %s", async (part, value) => {
        const log: string[] = [];
        const spinButton = await renderSpinButton(log);
        await userEvent.pointer(spinButtonPart(part), "[MouseRight>]");
        expect(spinButton.getValue()).toBe(20);
        await userEvent.pointer(spinButtonPart(part), "[/MouseRight]");
        expect(spinButton.getValue()).toBe(value);
        expect(log).toEqual([]);
    });

    it("moves the value by a page while a modifier is held", async () => {
        const spinButton = await renderSpinButton();
        await userEvent.keyboard("{Shift>}");
        await userEvent.pointer(spinButtonPart("up"), "[MouseMiddle]");
        await userEvent.keyboard("{/Shift}");
        expect(spinButton.getValue()).toBe(27);
    });

    it("steps again when it is held", async () => {
        const spinButton = await renderSpinButton();
        await userEvent.longPress(spinButtonPart("up"));
        expect(spinButton.getValue()).toBe(22);
        await userEvent.longPress(spinButtonPart("down"));
        expect(spinButton.getValue()).toBe(20);
    });

    it("leaves the value of a spin button that cannot be edited", async () => {
        const spinButton = await renderSpinButton([], false);
        await userEvent.longPress(spinButtonPart("up"));
        await userEvent.pointer(spinButtonPart("up"), "[MouseMiddle]");
        expect(spinButton.getValue()).toBe(20);
    });

    it("rejects a long press on its text, which has no long-press gesture around it", async () => {
        const spinButton = await renderSpinButton();
        await expect(userEvent.longPress(spinButton, 5, 5)).rejects.toThrow();
    });
});

describe.each(BOX_KINDS)("a click in a %s that does not activate on a single click", (kind) => {
    it.each<[name: string, mode: Gtk.SelectionMode, clicks: Click[]]>([
        [
            "adds and removes with Control",
            Gtk.SelectionMode.MULTIPLE,
            [
                [[], "A", "A"],
                [["Control"], "C", "AC"],
                [["Control"], "A", "C"],
                [[], "B", "B"],
            ],
        ],
        [
            "extends from the last plain click with Shift",
            Gtk.SelectionMode.MULTIPLE,
            [
                [[], "B", "B"],
                [["Shift"], "D", "BCD"],
                [["Shift"], "A", "AB"],
                [["Control"], "E", "ABE"],
                [["Shift"], "C", "BC"],
                [["Control", "Shift"], "D", "BCD"],
            ],
        ],
        [
            "removes the only one with Control in a single selection, and ignores Shift",
            Gtk.SelectionMode.SINGLE,
            [
                [[], "A", "A"],
                [["Control"], "B", "B"],
                [["Control"], "B", ""],
                [["Shift"], "C", "C"],
            ],
        ],
        [
            "always keeps one in a browse selection",
            Gtk.SelectionMode.BROWSE,
            [
                [[], "A", "A"],
                [["Control"], "A", "A"],
                [["Control"], "B", "B"],
            ],
        ],
    ])("%s", async (_name, mode, clicks) => {
        const getSelected = await renderBox(kind, mode);

        for (const [modifiers, name, selected] of clicks) {
            await clickWith(modifiers, name);
            expect(getSelected()).toBe(selected);
        }
    });

    it("reports the selection once", async () => {
        let changes = 0;

        await renderBox(kind, Gtk.SelectionMode.MULTIPLE, () => {
            changes += 1;
        });

        await clickWith([], "A");
        changes = 0;
        await clickWith(["Shift"], "D");
        expect(changes).toBe(1);
    });

    it("moves the focus that the arrow keys start from", async () => {
        const getSelected = await renderBox(kind, Gtk.SelectionMode.MULTIPLE);
        await clickWith([], "B");
        await userEvent.keyboard(kind === "list box" ? "{ArrowDown}" : "{ArrowRight}");
        expect(getSelected()).toBe("C");
    });
});

it("reports the row a click with a modifier held leaves selected in a list box", async () => {
    const rows: (string | null)[] = [];

    await render(
        <GtkListBox
            selectionMode={Gtk.SelectionMode.MULTIPLE}
            activateOnSingleClick={false}
            onRowSelected={(row) => rows.push(row?.getName() ?? null)}
        >
            {NAMES.map((name) => (
                <GtkListBoxRow key={name} name={name}>
                    <GtkLabel label={name} />
                </GtkListBoxRow>
            ))}
        </GtkListBox>,
    );

    await clickWith([], "A");
    rows.length = 0;
    await clickWith(["Control"], "C");
    await clickWith(["Control"], "C");
    await clickWith(["Shift"], "D");
    expect(rows).toEqual(["C", null]);
});

describe("a gesture during a press", () => {
    const renderPlot = async (controllers: ReactNode): Promise<Gtk.Widget> => {
        await render(<GtkBox name="plot" widthRequest={300} heightRequest={200} controllers={controllers} />);

        return screen.getByName("plot");
    };

    const getStatus = (gesture: Gtk.Gesture): string =>
        [gesture.isActive(), gesture.isRecognized(), gesture.getPoint(null)].join(" ");

    it("cancels a drag that the app resets", async () => {
        const log: string[] = [];

        const plot = await renderPlot(
            <GtkGestureDrag
                onDragUpdate={(_x, _y, gesture) => {
                    log.push(`update ${getStatus(gesture)}`);
                    gesture.reset();
                }}
                onCancel={(_sequence, gesture) => log.push(`cancel ${getStatus(gesture)}`)}
                onDragEnd={(x, _y, gesture) => log.push(`end ${String(x)} ${getStatus(gesture)}`)}
            />,
        );

        await userEvent.drag(plot, 90, 0, { startX: 100, startY: 100, steps: 3 });

        expect(log).toEqual([
            "update true true true,130,100",
            "cancel true true true,130,100",
            "end 30 false false false,0,0",
        ]);
    });

    it("cancels a click that the app resets, which still counts", async () => {
        const log: string[] = [];

        const plot = await renderPlot(
            <GtkGestureClick
                onPressed={(nPress, _x, _y, gesture) => {
                    log.push(`pressed ${String(nPress)} ${getStatus(gesture)}`);
                    gesture.reset();
                }}
                onCancel={() => log.push("cancel")}
                onEnd={() => log.push("end")}
                onReleased={() => log.push("released")}
                onStopped={() => log.push("stopped")}
            />,
        );

        await userEvent.dblClick(plot, { x: 10, y: 20 });

        expect(log).toEqual([
            "pressed 1 true true true,10,20",
            "cancel",
            "end",
            "pressed 2 true true true,10,20",
            "stopped",
            "cancel",
            "end",
            "stopped",
        ]);
    });

    it("cancels a long press that the app resets", async () => {
        const log: string[] = [];

        const plot = await renderPlot(
            <GtkGestureLongPress
                onPressed={(_x, _y, gesture) => {
                    log.push(`pressed ${getStatus(gesture)}`);
                    gesture.reset();
                }}
                onCancel={() => log.push("cancel")}
                onEnd={(_sequence, gesture) => log.push(`end ${getStatus(gesture)}`)}
            />,
        );

        await userEvent.longPress(plot, 10, 20);
        expect(log).toEqual(["pressed true true true,10,20", "cancel", "end false false false,0,0"]);
    });

    it("reports the held press until the release, also to code that no pointer event runs", async () => {
        const log: string[] = [];
        const gesture = createRef<Gtk.GestureDrag>();

        const plot = await renderPlot(
            <GtkGestureDrag
                ref={gesture}
                onCancel={() => log.push("cancel")}
                onDragEnd={(_x, _y, self) => log.push(`end ${getStatus(self)}`)}
            />,
        );

        const drag = gesture.current as Gtk.GestureDrag;
        await userEvent.pointer(plot, "[MouseLeft>]", { x: 10, y: 20 });
        expect(getStatus(drag)).toBe("true true true,10,20");
        expect(drag.getCurrentEventState()).toBe(0);
        await userEvent.pointer(plot, "[/MouseLeft]", { x: 10, y: 20 });
        expect(log).toEqual(["end false false true,10,20"]);
        expect(getStatus(drag)).toBe("false false false,0,0");
        await userEvent.pointer(plot, "[MouseLeft>]");
        drag.reset();
        await userEvent.pointer(plot, "[/MouseLeft]");
        expect(log.slice(1)).toEqual(["cancel", "end false false false,0,0"]);
    });

    it("is denied a pan across its orientation", async () => {
        const log: string[] = [];

        const plot = await renderPlot(
            <GtkGesturePan
                orientation={Gtk.Orientation.HORIZONTAL}
                onPan={(direction, offset) => log.push(`pan ${String(direction)} ${String(offset)}`)}
                onDragUpdate={(x, y) => log.push(`update ${String(x)},${String(y)}`)}
                onDragEnd={(x, y) => log.push(`end ${String(x)},${String(y)}`)}
            />,
        );

        await userEvent.drag(plot, 40, 60, { offsets: [{ x: 0, y: 30 }] });
        expect(log).toEqual(["update 0,30", "end 0,30"]);
        log.length = 0;
        await userEvent.drag(plot, 40, 60, { offsets: [{ x: 30, y: 0 }] });
        const right = String(Gtk.PanDirection.RIGHT);
        expect(log).toEqual(["update 30,0", `pan ${right} 30`, "update 40,60", `pan ${right} 40`, "end 40,60"]);
    });

    it("is cancelled by the press of another button", async () => {
        const log: string[] = [];
        const plot = await renderPlot([loggingClick(log, "any")]);
        await userEvent.pointer(plot, "[MouseLeft>]");
        await userEvent.pointer(plot, "[MouseRight>]");
        await userEvent.pointer(plot, "[/MouseLeft]");
        await userEvent.pointer(plot, "[/MouseRight]");
        expect(log).toEqual(["any pressed", "any cancel"]);
    });
});

describe("a long press that moves before the release", () => {
    it.each(["mouse", "touch"] as const)("lifts, moves and drops a card with the %s", async (pointerType) => {
        const events: string[] = [];

        await render(
            <GtkBox
                name="card"
                widthRequest={200}
                heightRequest={200}
                controllers={
                    <>
                        <GtkGestureLongPress onPressed={() => events.push("lifted")} />
                        <GtkGestureDrag
                            onDragBegin={() => events.push("begin")}
                            onDragUpdate={(x) => events.push(`moved ${String(x)}`)}
                            onDragEnd={() => events.push("dropped")}
                        />
                    </>
                }
            />,
        );

        const card = screen.getByName("card");

        await userEvent.longPress(card, 100, 100, {
            pointerType,
            whileHeld: async (press) => {
                await press.moveTo(card, { x: 104, y: 100 });
                await press.moveTo(card, { x: 150, y: 100 });
                events.push("held");
            },
        });

        expect(events).toEqual(["begin", "lifted", "moved 4", "moved 50", "held", "dropped"]);
    });

    it("releases the press when whileHeld rejects", async () => {
        const events: string[] = [];

        await render(
            <GtkLabel
                controllers={
                    <>
                        <GtkGestureLongPress onPressed={() => events.push("lifted")} />
                        <GtkGestureDrag onDragEnd={() => events.push("dropped")} />
                    </>
                }
            >
                Card
            </GtkLabel>,
        );

        const reason = new Error("The list is not there");

        await expect(
            userEvent.longPress(screen.getByText("Card"), undefined, undefined, {
                whileHeld: () => Promise.reject(reason),
            }),
        ).rejects.toBe(reason);

        expect(events).toEqual(["lifted", "dropped"]);
    });
});

describe("the active state", () => {
    const isWidgetActive = (widget: Gtk.Widget): boolean => (widget.getStateFlags() & Gtk.StateFlags.ACTIVE) !== 0;

    const renderPressed = async (log: string[]) => {
        const board = createRef<Gtk.Box>();

        const record = (name: string): void => {
            const widgets = [screen.getByText("Photo"), board.current as Gtk.Box];
            log.push(`${name} ${widgets.map(isWidgetActive).join(" ")}`);
        };

        await render(
            <GtkBox ref={board}>
                <GtkLabel
                    controllers={
                        <GtkGestureClick
                            onPressed={() => {
                                record("pressed");
                            }}
                            onReleased={() => {
                                record("released");
                            }}
                        />
                    }
                >
                    Photo
                </GtkLabel>
            </GtkBox>,
        );

        return { photo: screen.getByText("Photo"), record };
    };

    it("is set on the pressed widget and its ancestors until the release", async () => {
        const log: string[] = [];
        const { photo, record } = await renderPressed(log);
        await userEvent.click(photo);
        await userEvent.click(photo, { pointerType: "touch" });
        await userEvent.pointer(photo, "[MouseLeft>]");
        record("held");
        await userEvent.pointer(photo, "[/MouseLeft]");

        expect(log).toEqual([
            "pressed true true",
            "released false false",
            "pressed true true",
            "released false false",
            "pressed true true",
            "held true true",
            "released false false",
        ]);
    });

    it("lasts until the last button is released", async () => {
        const log: string[] = [];
        const { photo, record } = await renderPressed(log);
        await userEvent.pointer(photo, "[MouseLeft>]");
        await userEvent.pointer(photo, "[MouseRight>]");
        await userEvent.pointer(photo, "[/MouseLeft]");
        record("right held");
        await userEvent.pointer(photo, "[/MouseRight]");
        record("none held");
        expect(log).toEqual(["pressed true true", "right held true true", "none held false false"]);
    });

    it("ends when a popover that opens takes the press", async () => {
        const popover = createRef<Gtk.Popover>();

        await render(
            <GtkBox controllers={<GtkGestureClick onPressed={() => popover.current?.popup()} />}>
                <GtkLabel label="Target" />
                <GtkPopover ref={popover}>
                    <GtkButton label="Copy" />
                </GtkPopover>
            </GtkBox>,
        );

        const target = screen.getByText("Target");
        await userEvent.pointer(target, "[MouseLeft>]");
        expect(popover.current?.getMapped()).toBe(true);
        expect(isWidgetActive(target)).toBe(false);
    });
});
