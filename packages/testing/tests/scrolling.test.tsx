import type * as GObject from "@gtkx/gi/gobject";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkDrawingArea,
    GtkEventControllerScroll,
    GtkGridView,
    GtkLabel,
    GtkLevelBar,
    GtkListView,
    GtkNoSelection,
    GtkPaned,
    GtkProgressBar,
    GtkScale,
    GtkScaleButton,
    GtkScrollbar,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
    GtkSpinButton,
    GtkStringList,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { fireEvent, getWidgetText, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";

type ScrolledFixture = {
    window: Gtk.ScrolledWindow;
    adjustment: Gtk.Adjustment;
    count: number;
};

type ScrollProbe = {
    phase?: Gtk.PropagationPhase;
    flags?: Gtk.EventControllerScrollFlags;
    handles?: () => boolean;
};

const SEEK_END = 100;
const ROW_COUNT = 400;
const UNSCROLLED_ROW_COUNT = 10_000;
const GRID_ROW_COUNT = 4000;
const ROW_PREFIX = "row ";
const ROW_PATTERN = /^row \d+$/;

const makeStrings = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => `${ROW_PREFIX}${String(index)}`);

const setupRow = (object: GObject.Object) => {
    if (object instanceof Gtk.ListItem) {
        object.setChild(Gtk.Label.new(""));
    }
};

const bindRow = (object: GObject.Object) => {
    const item = object instanceof Gtk.ListItem ? object : null;
    const child = item?.getChild();
    const value = item?.getItem();

    if (child instanceof Gtk.Label && value instanceof Gtk.StringObject) {
        child.setText(value.getString() ?? "");
    }
};

const rowFactory = () => <GtkSignalListItemFactory onSetup={setupRow} onBind={bindRow} />;
const rowModel = (count: number) => <GtkNoSelection model={<GtkStringList strings={makeStrings(count)} />} />;

const traverseWidgets = function* (root: Gtk.Widget): Generator<Gtk.Widget> {
    yield root;
    let child = root.getFirstChild();

    while (child) {
        yield* traverseWidgets(child);
        child = child.getNextSibling();
    }
};

const isInView = (widget: Gtk.Widget, root: Gtk.Widget): boolean => {
    const [, bounds] = widget.computeBounds(root);

    return bounds.getY() + bounds.getHeight() > 0 && bounds.getY() < root.getHeight();
};

const getMappedRows = (root: Gtk.Widget, isIncluded = (_label: Gtk.Label) => true): number[] => {
    const indexes: number[] = [];

    for (const node of traverseWidgets(root)) {
        if (
            node instanceof Gtk.Label &&
            node.getMapped() &&
            node.getText().startsWith(ROW_PREFIX) &&
            isIncluded(node)
        ) {
            indexes.push(Number(node.getText().slice(ROW_PREFIX.length)));
        }
    }

    return indexes.toSorted((left, right) => left - right);
};

const getRowsInView = (root: Gtk.Widget): number[] =>
    getMappedRows(root, (label) => isInView(label.getParent() ?? label, root));

const renderScrolled = async (view: ReactNode, count: number): Promise<ScrolledFixture> => {
    const ref = createRef<Gtk.ScrolledWindow>();

    await render(
        <GtkScrolledWindow ref={ref} minContentHeight={400} minContentWidth={300}>
            {view}
        </GtkScrolledWindow>,
    );

    const window = ref.current as Gtk.ScrolledWindow;
    const adjustment = window.getVadjustment();

    await waitFor(() => {
        expect(adjustment.getUpper()).toBeGreaterThan(adjustment.getPageSize());
        expect(getMappedRows(window)).toContain(0);
    });

    return { window, adjustment, count };
};

const getFindableRows = (): number[] =>
    screen
        .queryAllByText(ROW_PATTERN)
        .map((widget) => Number(getWidgetText(widget)?.slice(ROW_PREFIX.length)))
        .toSorted((left, right) => left - right);

const renderListView = (): Promise<ScrolledFixture> =>
    renderScrolled(<GtkListView model={rowModel(ROW_COUNT)} factory={rowFactory()} />, ROW_COUNT);

const expectRowsAt = (fixture: ScrolledFixture, value: number): void => {
    const rowHeight = fixture.adjustment.getUpper() / fixture.count;
    const mapped = getRowsInView(fixture.window);
    expect(fixture.adjustment.getValue()).toBe(value);
    expect(mapped.length).toBeGreaterThan(0);
    expect(mapped[0]).toBeGreaterThanOrEqual(Math.floor(value / rowHeight) - 1);
    expect(mapped[0]).toBeLessThanOrEqual(Math.floor(value / rowHeight) + 1);
};

const Map = ({ onScroll }: { onScroll: (dy: number, ctrl: boolean) => void }) => (
    <GtkDrawingArea
        contentWidth={200}
        contentHeight={200}
        accessibleRole={Gtk.AccessibleRole.IMG}
        accessibleLabel="Map"
        controllers={
            <GtkEventControllerScroll
                flags={Gtk.EventControllerScrollFlags.VERTICAL}
                onScroll={(_dx, dy, self) => {
                    onScroll(dy, (self.getCurrentEventState() & Gdk.ModifierType.CONTROL_MASK) !== 0);

                    return true;
                }}
            />
        }
    />
);

const recordScrolls = (calls: string[]) =>
    function Probe(name: string, { phase, flags, handles = () => false }: ScrollProbe = {}): ReactNode {
        return (
            <GtkEventControllerScroll
                propagationPhase={phase ?? Gtk.PropagationPhase.BUBBLE}
                flags={flags ?? Gtk.EventControllerScrollFlags.BOTH_AXES}
                onScroll={(dx, dy, self) => {
                    calls.push(`${name} ${String(dx)},${String(dy)} unit ${String(self.getUnit())}`);

                    return handles();
                }}
                onScrollBegin={() => calls.push(`${name} begin`)}
                onScrollEnd={() => calls.push(`${name} end`)}
                onDecelerate={() => calls.push(`${name} decelerate`)}
            />
        );
    };

const renderInScrolledWindow = async (content: ReactNode): Promise<Gtk.ScrolledWindow> => {
    const ref = createRef<Gtk.ScrolledWindow>();

    await render(
        <GtkScrolledWindow ref={ref} minContentHeight={300} minContentWidth={300}>
            <GtkBox name="content" orientation={Gtk.Orientation.VERTICAL} heightRequest={3000} widthRequest={3000}>
                {content}
            </GtkBox>
        </GtkScrolledWindow>,
    );

    const window = ref.current as Gtk.ScrolledWindow;

    await waitFor(() => {
        expect(window.getVadjustment().getUpper()).toBeGreaterThan(window.getVadjustment().getPageSize());
    });

    return window;
};

const canvas = (controllers: ReactNode) => (
    <GtkDrawingArea
        contentWidth={120}
        contentHeight={120}
        accessibleRole={Gtk.AccessibleRole.IMG}
        accessibleLabel="Canvas"
        controllers={controllers}
    />
);

const findCanvas = () => screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" });

class SeekBarBase extends Gtk.Widget implements Gtk.AccessibleRangeImpl {
    position = 0;

    vfuncSetCurrentValue(value: number): boolean {
        if (value > SEEK_END) {
            return false;
        }

        this.position = value;

        return true;
    }
}

const SeekBarWidget = registerClass(SeekBarBase, {
    typeName: "TestingSeekBar",
    implements: [Gtk.AccessibleRange],
    classInit: (klass) => {
        klass.setAccessibleRole(Gtk.AccessibleRole.SLIDER);
    },
});

const SeekBar = createElementComponent<GtkWidgetProps>("TestingSeekBar", SeekBarWidget);

describe("render without a scrolled window", () => {
    it("clips a list taller than a window can be instead of crashing", async () => {
        const { container } = await render(
            <GtkListView accessibleLabel="Rows" model={rowModel(UNSCROLLED_ROW_COUNT)} factory={rowFactory()} />,
        );

        const list = await screen.findByRole(Gtk.AccessibleRole.LIST, { name: "Rows", as: Gtk.ListView });
        expect(list.getModel()?.getNItems()).toBe(UNSCROLLED_ROW_COUNT);
        expect(container.getHeight()).toBeLessThan(list.getHeight());
    });
});

describe("userEvent.slide", () => {
    it("sets a Gtk.Scale to an exact value and clamps it to the adjustment's range", async () => {
        await render(
            <GtkScale
                adjustment={<GtkAdjustment value={10} lower={0} upper={100} stepIncrement={1} pageIncrement={10} />}
            />,
        );

        const scale = await screen.findByRole(Gtk.AccessibleRole.SLIDER, { as: Gtk.Scale });
        await userEvent.slide(scale, 45);
        expect(scale.getValue()).toBe(45);
        await userEvent.slide(scale, 999);
        expect(scale.getValue()).toBe(100);
    });

    it("sets GTK's other widgets that implement Gtk.AccessibleRange", async () => {
        const scrollbar = createRef<Gtk.Scrollbar>();
        const spinButton = createRef<Gtk.SpinButton>();
        const scaleButton = createRef<Gtk.ScaleButton>();
        const paned = createRef<Gtk.Paned>();
        const handleValueChanged = vi.fn();
        const adjustment = <GtkAdjustment lower={0} upper={100} stepIncrement={1} />;

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkScrollbar ref={scrollbar} adjustment={<GtkAdjustment lower={0} upper={100} pageSize={10} />} />
                <GtkSpinButton ref={spinButton} adjustment={adjustment} onValueChanged={handleValueChanged} />
                <GtkScaleButton ref={scaleButton} adjustment={adjustment} />
                <GtkPaned ref={paned} widthRequest={300} startChild={<GtkLabel>a</GtkLabel>} endChild={<GtkBox />} />
            </GtkBox>,
        );

        await userEvent.slide(scrollbar.current as Gtk.Scrollbar, 30);
        await userEvent.slide(spinButton.current as Gtk.SpinButton, 40);
        await userEvent.slide(scaleButton.current as Gtk.ScaleButton, 50);
        await userEvent.slide(paned.current as Gtk.Paned, 120);
        expect(scrollbar.current?.getAdjustment().getValue()).toBe(30);
        expect(spinButton.current?.getValue()).toBe(40);
        expect(handleValueChanged).toHaveBeenCalledTimes(1);
        expect(scaleButton.current?.getValue()).toBe(50);
        expect(paned.current?.getPosition()).toBe(120);
    });

    it("sets a registered slider, and rejects when the slider refuses the value", async () => {
        await render(<SeekBar />);
        const slider = await screen.findByRole(Gtk.AccessibleRole.SLIDER, { as: SeekBarWidget });
        await userEvent.slide(slider, 40);
        expect(slider.position).toBe(40);
        await expect(userEvent.slide(slider, SEEK_END + 1)).rejects.toThrow();
        expect(slider.position).toBe(40);
    });

    it("throws when the target has no value a user can set", async () => {
        const progressBar = createRef<Gtk.ProgressBar>();
        const levelBar = createRef<Gtk.LevelBar>();

        await render(
            <GtkBox>
                <GtkButton label="nope" />
                <GtkProgressBar ref={progressBar} />
                <GtkLevelBar ref={levelBar} />
            </GtkBox>,
        );

        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "nope" });

        for (const widget of [button, progressBar.current as Gtk.ProgressBar, levelBar.current as Gtk.LevelBar]) {
            await expect(userEvent.slide(widget, 0.5)).rejects.toThrow();
        }
    });
});

describe("userEvent.scroll", () => {
    it("drives a Gtk.ScrolledWindow's adjustments, including from a descendant", async () => {
        const ref = createRef<Gtk.ScrolledWindow>();

        await render(
            <GtkScrolledWindow ref={ref} minContentHeight={200}>
                <GtkBox orientation={Gtk.Orientation.VERTICAL} heightRequest={2000} widthRequest={2000}>
                    <GtkLabel>top</GtkLabel>
                </GtkBox>
            </GtkScrolledWindow>,
        );

        const scrolled = ref.current as Gtk.ScrolledWindow;
        const vadjustment = scrolled.getVadjustment();

        await waitFor(() => {
            expect(vadjustment.getUpper()).toBeGreaterThan(vadjustment.getPageSize());
        });

        await userEvent.scroll(scrolled, { y: 100 });
        expect(vadjustment.getValue()).toBe(100);
        await userEvent.scroll(await screen.findByText("top"), { y: 50 });
        expect(vadjustment.getValue()).toBe(150);
        await userEvent.scroll(scrolled, { x: 40 });
        expect(scrolled.getHadjustment().getValue()).toBe(40);
    });

    it("throws when there is no scrollable ancestor", async () => {
        await render(<GtkButton label="plain" />);
        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "plain" });
        await expect(userEvent.scroll(button, { y: 10 })).rejects.toThrow();
    });
});

describe("userEvent.scroll over virtualized views", () => {
    it("moves a Gtk.ColumnView past its realized band and back to the first row", async () => {
        const fixture = await renderScrolled(
            <GtkColumnView model={rowModel(ROW_COUNT)}>
                <GtkColumnViewColumn title="Name" expand factory={rowFactory()} />
            </GtkColumnView>,
            ROW_COUNT,
        );

        await userEvent.scroll(fixture.window, { y: 12_000 });
        expectRowsAt(fixture, 12_000);
        expect(getRowsInView(fixture.window)).not.toContain(0);
        await userEvent.scroll(fixture.window, { y: -12_000 });
        expectRowsAt(fixture, 0);
        expect(getRowsInView(fixture.window)[0]).toBe(0);
    });

    it("moves a Gtk.ListView past its realized band", async () => {
        const fixture = await renderListView();
        await userEvent.scroll(fixture.window, { y: 6000 });
        expectRowsAt(fixture, 6000);
        expect(getRowsInView(fixture.window)).not.toContain(0);
    });

    it("moves a Gtk.GridView past its realized band", async () => {
        const fixture = await renderScrolled(
            <GtkGridView model={rowModel(GRID_ROW_COUNT)} factory={rowFactory()} />,
            GRID_ROW_COUNT,
        );

        const before = getRowsInView(fixture.window);
        await userEvent.scroll(fixture.window, { y: 8000 });
        const after = getRowsInView(fixture.window);
        expect(fixture.adjustment.getValue()).toBe(8000);
        expect(after.length).toBeGreaterThan(0);
        expect(after[0]).toBeGreaterThan(before.at(-1) as number);
        expect(after).not.toContain(0);
    });

    it("stops at the end of the range instead of looping forever", async () => {
        const fixture = await renderListView();
        const limit = fixture.adjustment.getUpper() - fixture.adjustment.getPageSize();
        await userEvent.scroll(fixture.window, { y: 1_000_000 });
        expect(fixture.adjustment.getValue()).toBe(limit);
        expect(getRowsInView(fixture.window).at(-1)).toBe(ROW_COUNT - 1);
    });
});

describe("queries over a virtualized view", () => {
    it("matches exactly the rows a Gtk.ListView shows, never a recycled list item", async () => {
        const fixture = await renderListView();
        expect(screen.queryAllByText("row 1")).toHaveLength(1);
        await userEvent.scroll(fixture.window, { y: 6000 });

        await waitFor(() => {
            expect(getRowsInView(fixture.window)).not.toContain(0);
        });

        expect(getFindableRows()).toEqual(getMappedRows(fixture.window));
        expect(screen.queryAllByText("row 1")).toHaveLength(0);
    });

    it.runIf(future.v3UseGlitter)("match the row with the focus, also when it is scrolled out of view", async () => {
        const fixture = await renderListView();
        await userEvent.scroll(fixture.window, { y: 6000 });
        expect(getRowsInView(fixture.window)).not.toContain(0);
        expect(screen.getByText("row 0").getParent()).toHaveFocus();
    });

    it("brings a row back into reach once it is scrolled into view again", async () => {
        const fixture = await renderListView();
        await userEvent.scroll(fixture.window, { y: 6000 });

        await waitFor(() => {
            expect(getFindableRows()).not.toContain(1);
        });

        await userEvent.scroll(fixture.window, { y: -6000 });
        expect(getFindableRows()).toContain(1);
        await screen.findByText("row 1");
    });
});

describe("userEvent.scroll on scroll controllers", () => {
    it("userEvent.scroll reaches a GtkEventControllerScroll, with held modifiers", async () => {
        const onScroll = vi.fn();
        await render(<Map onScroll={onScroll} />);
        const map = screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Map" });
        await userEvent.keyboard(map, "{Control>}");
        await userEvent.scroll(map, { y: -1 });
        expect(onScroll).toHaveBeenCalledWith(-1, true);
    });

    it("userEvent.scroll turns the wheel over the given point", async () => {
        const scrolled: string[] = [];

        const half = (name: string) => (
            <GtkDrawingArea
                contentWidth={60}
                contentHeight={40}
                controllers={
                    <GtkEventControllerScroll
                        flags={Gtk.EventControllerScrollFlags.VERTICAL}
                        onScroll={() => {
                            scrolled.push(name);

                            return true;
                        }}
                    />
                }
            />
        );

        await render(
            <GtkBox name="halves" halign={Gtk.Align.START}>
                {half("left")}
                {half("right")}
            </GtkBox>,
        );

        const halves = screen.getByName("halves");
        await userEvent.scroll(halves, { y: 1 }, { x: 10, y: 20 });
        await userEvent.scroll(halves, { y: 1 }, { x: 110 });
        expect(scrolled).toEqual(["left", "right"]);
    });

    it("fireEvent on a scroll controller obtained through a ref, with Control held", async () => {
        const onScroll = vi.fn();
        const controller = createRef<Gtk.EventControllerScroll>();

        await render(
            <GtkDrawingArea
                contentWidth={200}
                contentHeight={200}
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Map"
                controllers={
                    <GtkEventControllerScroll
                        ref={controller}
                        flags={Gtk.EventControllerScrollFlags.VERTICAL}
                        onScroll={(_dx, dy, self) => {
                            onScroll(dy, (self.getCurrentEventState() & Gdk.ModifierType.CONTROL_MASK) !== 0);

                            return true;
                        }}
                    />
                }
            />,
        );

        const map = screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Map" });
        await userEvent.keyboard(map, "{Control>}");

        if (controller.current === null) {
            throw new Error("no controller");
        }

        await fireEvent(controller.current, "scroll", 0, -1);
        expect(onScroll).toHaveBeenCalledWith(-1, true);
    });

    it("reaches the controllers of the target and its ancestors in GTK's order, then the scrolled window", async () => {
        const calls: string[] = [];
        const probe = recordScrolls(calls);

        const window = await renderInScrolledWindow(
            <GtkBox
                controllers={
                    <>
                        {probe("box capture", { phase: Gtk.PropagationPhase.CAPTURE })}
                        {probe("box bubble")}
                    </>
                }
            >
                {canvas(
                    <>
                        {probe("first", {
                            flags: Gtk.EventControllerScrollFlags.VERTICAL | Gtk.EventControllerScrollFlags.KINETIC,
                        })}
                        {probe("second")}
                        {probe("target", {
                            phase: Gtk.PropagationPhase.TARGET,
                            flags: Gtk.EventControllerScrollFlags.HORIZONTAL,
                        })}
                    </>,
                )}
            </GtkBox>,
        );

        const target = await findCanvas();
        await userEvent.scroll(target, { y: 1 });
        await userEvent.scroll(target, { x: 1 });

        expect(calls).toEqual([
            "box capture 0,1 unit 0",
            "second 0,1 unit 0",
            "first 0,1 unit 0",
            "box bubble 0,1 unit 0",
            "box capture 1,0 unit 0",
            "target 1,0 unit 0",
            "second 1,0 unit 0",
            "box bubble 1,0 unit 0",
        ]);

        expect(window.getVadjustment().getValue()).toBe(1);
        expect(window.getHadjustment().getValue()).toBe(1);
    });

    it("leaves the scrolled window still when a controller handles the scroll, and moves it by pixels otherwise", async () => {
        let isHandling = true;
        const onScroll = vi.fn(() => isHandling);

        const window = await renderInScrolledWindow(
            canvas(<GtkEventControllerScroll flags={Gtk.EventControllerScrollFlags.VERTICAL} onScroll={onScroll} />),
        );

        const target = await findCanvas();
        await userEvent.scroll(target, { y: 120 });
        expect(onScroll).toHaveBeenLastCalledWith(0, 120, expect.anything());
        expect(window.getVadjustment().getValue()).toBe(0);
        isHandling = false;
        await userEvent.scroll(target, { y: 120 });
        expect(window.getVadjustment().getValue()).toBe(120);
    });

    it("stops at an ancestor's capture-phase controller that handles the scroll", async () => {
        const calls: string[] = [];
        const probe = recordScrolls(calls);

        const window = await renderInScrolledWindow(
            <GtkBox controllers={probe("box capture", { phase: Gtk.PropagationPhase.CAPTURE, handles: () => true })}>
                {canvas(probe("canvas"))}
            </GtkBox>,
        );

        await userEvent.scroll(await findCanvas(), { y: 3 });
        expect(calls).toEqual(["box capture 0,3 unit 0"]);
        expect(window.getVadjustment().getValue()).toBe(0);
    });

    it("drops the axes a controller does not scroll and passes them on", async () => {
        const calls: string[] = [];
        const probe = recordScrolls(calls);

        const window = await renderInScrolledWindow(
            canvas(
                <>
                    {probe("both")}
                    {probe("vertical", { flags: Gtk.EventControllerScrollFlags.VERTICAL, handles: () => true })}
                </>,
            ),
        );

        const target = await findCanvas();
        await userEvent.scroll(target, { x: 40 });
        await userEvent.scroll(target, { x: -2, y: 3 });
        expect(calls).toEqual(["both 40,0 unit 0", "vertical 0,3 unit 0"]);
        expect(window.getHadjustment().getValue()).toBe(40);
        expect(window.getVadjustment().getValue()).toBe(0);
    });

    it("emits whole notches from a discrete controller and keeps the rest for later scrolls", async () => {
        const calls: string[] = [];
        const probe = recordScrolls(calls);

        const window = await renderInScrolledWindow(
            canvas(
                probe("discrete", {
                    flags: Gtk.EventControllerScrollFlags.VERTICAL | Gtk.EventControllerScrollFlags.DISCRETE,
                    handles: () => true,
                }),
            ),
        );

        const target = await findCanvas();
        await userEvent.scroll(target, { y: 0.25 });
        expect(window.getVadjustment().getValue()).toBe(0.25);
        await userEvent.scroll(target, { y: 0.25 });
        await userEvent.scroll(target, { y: 2.5 });
        await userEvent.scroll(target, { y: -0.5 });
        expect(calls).toEqual(["discrete 0,1 unit 0", "discrete 0,2 unit 0", "discrete 0,-1 unit 0"]);
        expect(window.getVadjustment().getValue()).toBe(0.25);
    });

    it("emits no scroll-begin, scroll-end or decelerate, as a wheel does, and fractions as given", async () => {
        const calls: string[] = [];
        const probe = recordScrolls(calls);

        await renderInScrolledWindow(
            canvas(
                probe("kinetic", {
                    flags: Gtk.EventControllerScrollFlags.BOTH_AXES | Gtk.EventControllerScrollFlags.KINETIC,
                    handles: () => true,
                }),
            ),
        );

        const target = await findCanvas();
        await userEvent.scroll(target, { y: 0.5 });
        await userEvent.scroll(target, { x: -1.5 });
        expect(calls).toEqual(["kinetic 0,0.5 unit 0", "kinetic -1.5,0 unit 0"]);
    });

    it("reports Shift and Control while they are held, and swaps a scrolled window's axes with Shift", async () => {
        const states: Gdk.ModifierType[] = [];

        const window = await renderInScrolledWindow(
            canvas(
                <GtkEventControllerScroll
                    flags={Gtk.EventControllerScrollFlags.VERTICAL}
                    onScroll={(_dx, _dy, self) => {
                        states.push(self.getCurrentEventState());

                        return false;
                    }}
                />,
            ),
        );

        const target = await findCanvas();
        await userEvent.keyboard(target, "{Control>}");
        await userEvent.scroll(target, { y: -1 });
        await userEvent.keyboard(target, "{/Control}{Shift>}");
        await userEvent.scroll(target, { y: 50 });
        await userEvent.keyboard(target, "{/Shift}");
        await userEvent.scroll(target, { y: 20 });
        expect(states).toEqual([Gdk.ModifierType.CONTROL_MASK, Gdk.ModifierType.SHIFT_MASK, 0]);
        expect(window.getHadjustment().getValue()).toBe(50);
        expect(window.getVadjustment().getValue()).toBe(20);
    });

    it("turns a spin button by the notches instead of scrolling the window around it", async () => {
        const spin = createRef<Gtk.SpinButton>();

        const window = await renderInScrolledWindow(
            <GtkSpinButton
                ref={spin}
                halign={Gtk.Align.START}
                adjustment={<GtkAdjustment value={5} lower={0} upper={100} stepIncrement={1} pageIncrement={10} />}
            />,
        );

        const spinButton = spin.current as Gtk.SpinButton;
        await userEvent.scroll(spinButton, { y: -2 });
        expect(spinButton.getValue()).toBe(7);
        expect(window.getVadjustment().getValue()).toBe(0);
    });

    it("passes the scroll to an outer scrolled window when an inner one cannot move that way", async () => {
        const outer = createRef<Gtk.ScrolledWindow>();
        const inner = createRef<Gtk.ScrolledWindow>();
        const fits = createRef<Gtk.ScrolledWindow>();

        const nested = (ref: typeof inner, name: string, height: number) => (
            <GtkScrolledWindow
                ref={ref}
                minContentHeight={100}
                maxContentHeight={100}
                propagateNaturalHeight
                hscrollbarPolicy={Gtk.PolicyType.NEVER}
            >
                <GtkLabel label={name} heightRequest={height} />
            </GtkScrolledWindow>
        );

        const outerScrolls = vi.fn(() => false);

        await render(
            <GtkScrolledWindow
                ref={outer}
                minContentHeight={300}
                hscrollbarPolicy={Gtk.PolicyType.NEVER}
                controllers={
                    <GtkEventControllerScroll
                        flags={Gtk.EventControllerScrollFlags.BOTH_AXES}
                        onScroll={outerScrolls}
                    />
                }
            >
                <GtkBox orientation={Gtk.Orientation.VERTICAL} heightRequest={3000}>
                    {nested(inner, "inner", 150)}
                    {nested(fits, "fits", 50)}
                </GtkBox>
            </GtkScrolledWindow>,
        );

        const outerAdjustment = (outer.current as Gtk.ScrolledWindow).getVadjustment();
        const innerAdjustment = (inner.current as Gtk.ScrolledWindow).getVadjustment();

        await waitFor(() => {
            expect(innerAdjustment.getUpper()).toBe(150);
        });

        await userEvent.scroll(await screen.findByText("fits"), { y: 30 });
        expect(outerAdjustment.getValue()).toBe(30);
        await userEvent.scroll(await screen.findByText("inner"), { x: 30 });
        expect(outerAdjustment.getValue()).toBe(30);
        await userEvent.scroll(await screen.findByText("inner"), { y: 100 });
        expect([innerAdjustment.getValue(), outerAdjustment.getValue()]).toEqual([50, 30]);
        await userEvent.scroll(await screen.findByText("inner"), { y: 10 });
        expect([innerAdjustment.getValue(), outerAdjustment.getValue()]).toEqual([50, 40]);
        expect(outerScrolls).toHaveBeenCalledTimes(3);
        await userEvent.keyboard(await screen.findByText("inner"), "{Shift>}");
        await userEvent.scroll(await screen.findByText("inner"), { y: -10 });
        await userEvent.keyboard(await screen.findByText("inner"), "{/Shift}");
        expect([innerAdjustment.getValue(), outerAdjustment.getValue()]).toEqual([50, 40]);
        expect(outerScrolls).toHaveBeenCalledTimes(3);
    });

    it("resolves when nothing handles the scroll", async () => {
        const onScroll = vi.fn(() => false);

        await render(
            canvas(<GtkEventControllerScroll flags={Gtk.EventControllerScrollFlags.VERTICAL} onScroll={onScroll} />),
        );

        await expect(userEvent.scroll(await findCanvas(), { y: 1 })).resolves.toBeUndefined();
        await expect(userEvent.scroll(await findCanvas(), { x: 1 })).resolves.toBeUndefined();
        expect(onScroll).toHaveBeenCalledTimes(1);
    });
});
