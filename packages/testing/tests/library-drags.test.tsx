import type * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import { Transform } from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwCarousel } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkFixed,
    GtkFixedLayoutChild,
    GtkFlowBox,
    GtkGestureDrag,
    GtkLabel,
    GtkListView,
    GtkMultiSelection,
    GtkPaned,
    GtkScale,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
    GtkStringList,
    GtkTextBuffer,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

type VolumeProps = { onSave: (value: number) => void };
type GestureLog = { signals: string[]; offsets: number[] };

const TEXT = "Some text to select";
const BACK_BUTTON = 8;
const { BUTTON, TEXT_BOX } = Gtk.AccessibleRole;
const { START } = Gtk.Align;
const { VERTICAL } = Gtk.Orientation;
const { MULTIPLE, SINGLE } = Gtk.SelectionMode;

const recordDrag = (button?: number): [ReactNode, GestureLog] => {
    const log: GestureLog = { signals: [], offsets: [] };

    return [
        <GtkGestureDrag
            key="drag"
            button={button}
            onDragBegin={() => log.signals.push("drag-begin")}
            onDragUpdate={(offsetX) => log.offsets.push(offsetX)}
            onCancel={() => log.signals.push("cancel")}
            onDragEnd={() => log.signals.push("drag-end")}
        />,
        log,
    ];
};

const renderInDragged = async (content: ReactNode, button?: number): Promise<GestureLog> => {
    const [gesture, log] = recordDrag(button);

    await render(
        <GtkBox orientation={VERTICAL} controllers={gesture}>
            <GtkButton label="Focused" />
            {content}
        </GtkBox>,
    );

    return log;
};

const renderTextView = async () => {
    const log = await renderInDragged(
        <GtkTextView widthRequest={300} heightRequest={50} buffer={<GtkTextBuffer>{TEXT}</GtkTextBuffer>} />,
    );

    const textView = screen.getByRole(TEXT_BOX, { as: Gtk.TextView });

    return { log, textView, buffer: textView.getBuffer() };
};

const renderLinkedLabel = async () => {
    const onActivateLink = vi.fn(() => true);

    await renderInDragged(
        <GtkLabel
            selectable
            useMarkup
            halign={START}
            label='<a href="https://example.org">Read the docs</a>'
            onActivateLink={onActivateLink}
        />,
    );

    return { label: screen.getByText("Read the docs", { as: Gtk.Label }), onActivateLink };
};

const renderPaned = async (startChild: ReactElement): Promise<Gtk.Paned> => {
    const paned = createRef<Gtk.Paned>();

    await render(
        <GtkPaned
            ref={paned}
            widthRequest={400}
            heightRequest={100}
            position={100}
            startChild={startChild}
            endChild={<GtkLabel label="End" />}
        />,
    );

    return paned.current as Gtk.Paned;
};

const renderFlowBox = async (selectionMode: Gtk.SelectionMode, controllers?: ReactNode) => {
    const flowBox = createRef<Gtk.FlowBox>();

    await render(
        <GtkFlowBox ref={flowBox} selectionMode={selectionMode} controllers={controllers}>
            {["A", "B", "C"].map((name) => (
                <GtkLabel key={name} label={name} widthRequest={100} heightRequest={50} />
            ))}
        </GtkFlowBox>,
    );

    return { getSelected: () => flowBox.current?.getSelectedChildren().map((child) => child.getIndex()) };
};

const Volume = ({ onSave }: VolumeProps) => {
    const [isDragging, setIsDragging] = useState(false);

    return (
        <GtkScale
            accessibleLabel="Volume"
            widthRequest={400}
            adjustment={<GtkAdjustment upper={100} />}
            onNotifyCssClasses={(classes, scale) => {
                const isNowDragging = classes?.includes("dragging") ?? false;
                setIsDragging(isNowDragging);

                if (isDragging && !isNowDragging) {
                    onSave(scale.getValue());
                }
            }}
        />
    );
};

const distanceBetween = (from: Gtk.Widget, to: Gtk.Widget): number =>
    to.computePoint(from, new Graphene.Point({ x: 0, y: 0 }))[1].x;

const setupLabel = (item: GObject.Object): void => {
    if (item instanceof Gtk.ListItem) {
        item.setChild(new Gtk.Label({ heightRequest: 30 }));
    }
};

const bindLabel = (item: GObject.Object): void => {
    const [label, string] = item instanceof Gtk.ListItem ? [item.getChild(), item.getItem()] : [];

    if (label instanceof Gtk.Label && string instanceof Gtk.StringObject) {
        label.setLabel(string.getString());
    }
};

describe("drags that the widgets of GTK handle", () => {
    it("selects the text of a text view, which takes the drag from the gestures around it", async () => {
        const { log, textView, buffer } = await renderTextView();
        await userEvent.drag(textView, 280, 0, { startX: 0, startY: 5 });
        const [, start, end] = buffer.getSelectionBounds();
        expect(buffer.getText(start, end, false)).toBe(TEXT);
        expect(log.signals).toEqual(["drag-begin", "cancel", "drag-end"]);
    });

    it("moves the selected text of a text view it is dragged from", async () => {
        const { textView, buffer } = await renderTextView();
        buffer.selectRange(buffer.getStartIter(), buffer.getIterAtOffset("Some ".length));
        await userEvent.drag(textView, 250, 0, { startX: 10, startY: 5 });
        expect(buffer.text).toBe("text to selectSome ");
    });

    it("selects the text of an entry", async () => {
        await render(<GtkEntry text={TEXT} widthRequest={300} />);
        const entry = screen.getByRole(TEXT_BOX, { as: Gtk.Editable });
        await userEvent.drag(entry, -280, 0, { startX: 281, startY: 15 });
        expect(entry.getSelectionBounds()).toEqual([true, 0, TEXT.length]);
    });

    it("selects the text of a label and leaves the link it starts on closed", async () => {
        const { label, onActivateLink } = await renderLinkedLabel();
        await userEvent.drag(label, 20, 0, { startX: 40, startY: 8 });
        expect(label.getSelectionBounds()[0]).toBe(true);
        expect(onActivateLink).not.toHaveBeenCalled();
    });

    it("counts the press of a drag apart from that of a short one before it", async () => {
        const { label } = await renderLinkedLabel();
        const settings = label.getSettings();
        const { gtkDoubleClickTime } = settings;

        onTestFinished(() => {
            settings.gtkDoubleClickTime = gtkDoubleClickTime;
        });

        settings.gtkDoubleClickTime = 60_000;
        await userEvent.drag(label, 0, 1, { startX: 40, startY: 8 });
        const [, cursor] = label.getSelectionBounds();
        await userEvent.drag(label, 20, 0, { startX: 40, startY: 8 });
        expect(label.getSelectionBounds().slice(0, 2)).toEqual([true, cursor]);
    });

    it("leaves the link of a label closed when a modifier keeps it from selecting the text", async () => {
        const { label, onActivateLink } = await renderLinkedLabel();
        const user = userEvent.setup();
        await user.keyboard(screen.getByRole(BUTTON), "{Control>}");
        await user.drag(label, 20, 0, { startX: 40, startY: 8 });
        expect(onActivateLink).not.toHaveBeenCalled();
        await user.drag(label, 0, 1, { startX: 40, startY: 8 });
        expect(onActivateLink).toHaveBeenCalledTimes(1);
    });

    it("moves the handle of a pane", async () => {
        const paned = await renderPaned(<GtkLabel label="Start" />);
        await userEvent.drag(paned, 40, 0, { startX: 102, startY: 50 });
        expect(paned.getPosition()).toBe(140);
    });

    it("reports a drag inside a pane exactly as given", async () => {
        const [gesture, log] = recordDrag();
        const paned = await renderPaned(<GtkLabel label="Canvas" controllers={gesture} />);
        await userEvent.drag(screen.getByText("Canvas"), 5000.1, 0, { startX: 5, startY: 5, steps: 1 });
        expect(log).toEqual({ signals: ["drag-begin", "drag-end"], offsets: [5000.1] });
        expect(paned.getPosition()).toBe(100);
    });

    it("selects the children of a flow box under its rubber band", async () => {
        const { getSelected } = await renderFlowBox(MULTIPLE);
        const [first, second] = [screen.getByText("A"), screen.getByText("B")];
        await userEvent.drag(first, distanceBetween(first, second), 0, { startX: 5, startY: 5 });
        expect(getSelected()).toEqual([0, 1]);
    });

    it("leaves a flow box that selects one child to the gestures around it", async () => {
        const [gesture, log] = recordDrag();
        await renderFlowBox(SINGLE, gesture);
        const [first, second] = [screen.getByText("A"), screen.getByText("B")];
        await userEvent.drag(first, distanceBetween(first, second), 0, { startX: 5, startY: 5 });
        expect(log.signals).toEqual(["drag-begin", "drag-end"]);
    });

    it("selects the rows of a list view under its rubber band", async () => {
        const selection = createRef<Gtk.MultiSelection>();

        await render(
            <GtkScrolledWindow heightRequest={200}>
                <GtkListView
                    enableRubberband
                    model={
                        <GtkMultiSelection ref={selection} model={<GtkStringList strings={["A", "B", "C", "D"]} />} />
                    }
                    factory={<GtkSignalListItemFactory onSetup={setupLabel} onBind={bindLabel} />}
                />
            </GtkScrolledWindow>,
        );

        await userEvent.drag(await screen.findByText("A"), 0, 40, { startX: 5, startY: 5 });
        const selected = selection.current?.getSelection();
        expect([0, 1, 2, 3].filter((position) => selected?.contains(position))).toEqual([0, 1]);
    });

    it("reports each offset to the gestures of the app before one of GTK takes the drag", async () => {
        const [gesture, log] = recordDrag();
        await renderFlowBox(MULTIPLE, gesture);
        await userEvent.drag(screen.getByText("A"), 20, 0, { startX: 5, startY: 5, steps: 10 });

        expect(log.offsets.map((offset) => Math.round(offset * 100) / 100)).toEqual([
            2, 4, 6, 8, 10, 12, 14, 16, 18, 20,
        ]);

        expect(log.signals).toEqual(["drag-begin", "drag-end"]);
    });

    it("moves a scaled widget by its own pixels inside a carousel", async () => {
        const offsets: number[][] = [];

        await render(
            <AdwCarousel>
                <GtkFixed widthRequest={400} heightRequest={300}>
                    <GtkFixedLayoutChild transform={Transform.new().scale(2, 2)}>
                        <GtkLabel
                            label="Card"
                            controllers={<GtkGestureDrag onDragUpdate={(x, y) => offsets.push([x, y])} />}
                        />
                    </GtkFixedLayoutChild>
                </GtkFixed>
            </AdwCarousel>,
        );

        await userEvent.drag(screen.getByText("Card"), 30, 40);

        expect(offsets).toEqual([
            [expect.closeTo(15), expect.closeTo(20)],
            [expect.closeTo(30), expect.closeTo(40)],
        ]);
    });

    it("moves a slider from its press to its release", async () => {
        const onSave = vi.fn();
        await render(<Volume onSave={onSave} />);
        const slider = screen.getByLabelText("Volume", { as: Gtk.Scale });
        await userEvent.drag(slider, 200, 0, { startX: 10, startY: 10 });
        expect(slider.getValue()).toBeGreaterThan(25);
        expect(onSave).toHaveBeenCalledExactlyOnceWith(slider.getValue());
    });

    it("rejects a slider that the display's pointer cannot drag as given", async () => {
        await render(<GtkScale accessibleLabel="Volume" adjustment={<GtkAdjustment upper={100} />} />);
        const slider = screen.getByLabelText("Volume", { as: Gtk.Scale });
        await userEvent.keyboard(slider, "{Control>}");
        await expect(userEvent.drag(slider, 200, 0, { startX: 10, startY: 10 })).rejects.toThrow();
        await userEvent.keyboard(slider, "{/Control}");
        await userEvent.pointer(slider, "[MouseRight>]");
        await expect(userEvent.drag(slider, 200, 0, { startX: 10, startY: 10 })).rejects.toThrow();
        expect(slider.getValue()).toBe(0);
    });

    it("drags with the back button of a mouse", async () => {
        const log = await renderInDragged(<GtkEntry text={TEXT} />, BACK_BUTTON);
        const entry = screen.getByRole(TEXT_BOX);
        await userEvent.click(entry);
        await userEvent.drag(entry, 20, 0, { startX: 20, startY: 15, button: BACK_BUTTON });
        expect(log.signals[0]).toBe("drag-begin");
    });
});
