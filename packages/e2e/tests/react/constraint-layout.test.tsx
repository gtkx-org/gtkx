import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, type GtkBoxProps, GtkConstraintLayout, GtkWindow } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { cleanup, render } from "@gtkx/testing";
import { createRef, type ReactElement, type RefObject } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type LayoutManager = GtkBoxProps["layoutManager"];
type BuildView = (ref: RefObject<Gtk.Widget | null>, layoutManager: LayoutManager) => ReactElement;

type Mounted = {
    widget: Gtk.Widget;
    layout: Gtk.ConstraintLayout;
    update: (layoutManager: LayoutManager) => Promise<void>;
};

type Loss = {
    name: string;
    build: BuildView;
    createLayoutManager: () => LayoutManager;
    lose?: (mounted: Mounted) => Promise<void> | void;
};

const WIDTH = 123;

const boxView: BuildView = (ref, layoutManager) => (
    <GtkBox ref={ref as RefObject<Gtk.Box | null>} layoutManager={layoutManager} />
);

const windowView: BuildView = (ref, layoutManager) => (
    <GtkWindow ref={ref as RefObject<Gtk.Window | null>} layoutManager={layoutManager} />
);

const createLayout = (): LayoutManager => new Gtk.ConstraintLayout();
const createLayoutElement = (): LayoutManager => <GtkConstraintLayout />;

const LOSSES: Loss[] = [
    {
        name: "its element is removed",
        build: boxView,
        createLayoutManager: createLayoutElement,
        lose: ({ update }) => update(undefined),
    },
    {
        name: "its prop becomes null",
        build: boxView,
        createLayoutManager: createLayout,
        lose: ({ update }) => update(null),
    },
    {
        name: "another layout manager replaces it",
        build: boxView,
        createLayoutManager: createLayout,
        lose: ({ update }) => update(new Gtk.BoxLayout()),
    },
    {
        name: "setLayoutManager(null) is called",
        build: boxView,
        createLayoutManager: createLayout,
        lose: ({ widget }) => {
            widget.setLayoutManager(null);
        },
    },
    { name: "its box unmounts", build: boxView, createLayoutManager: createLayoutElement },
    { name: "its window unmounts with its element", build: windowView, createLayoutManager: createLayoutElement },
    { name: "its window unmounts", build: windowView, createLayoutManager: createLayout },
];

const createConstraint = (attribute: Gtk.ConstraintAttribute): Gtk.Constraint =>
    Gtk.Constraint.newConstant(null, attribute, Gtk.ConstraintRelation.EQ, WIDTH, Gtk.ConstraintStrength.REQUIRED);

const mount = async (build: BuildView, layoutManager: LayoutManager): Promise<Mounted> => {
    const ref = createRef<Gtk.Widget>();
    const { rerender } = await render(build(ref, layoutManager));
    const widget = ref.current;
    const layout = widget?.getLayoutManager();

    if (widget === null || !(layout instanceof Gtk.ConstraintLayout)) {
        throw new Error("The constraint layout is not mounted");
    }

    return { widget, layout, update: (next) => rerender(build(ref, next)) };
};

const measureWidth = ({ widget }: Mounted): number => widget.measure(Gtk.Orientation.HORIZONTAL, -1)[0];

describe("a constraint layout whose constraints are still set", () => {
    it.each(LOSSES)("is released without criticals when $name", async ({ build, createLayoutManager, lose }) => {
        const held = new Set<Gtk.ConstraintLayout>();

        const mountAndLose = async (): Promise<{ window: NativeHandle; layout: NativeHandle }> => {
            const mounted = await mount(build, createLayoutManager());
            const window = mounted.widget.getRoot();

            if (!(window instanceof Gtk.Window)) {
                throw new Error("The widget is not in a window");
            }

            mounted.layout.addConstraint(createConstraint(Gtk.ConstraintAttribute.WIDTH));
            held.add(mounted.layout);
            await lose?.(mounted);

            return { window: finalizationWitness(window), layout: finalizationWitness(mounted.layout) };
        };

        const criticals = await collectCriticals(async () => {
            const { window, layout } = await mountAndLose();
            await cleanup();
            await gcUntil(() => !isNativeHandleAlive(window));
            expect(isNativeHandleAlive(window)).toBe(false);
            expect(isNativeHandleAlive(layout)).toBe(true);
            held.clear();
            await gcUntil(() => !isNativeHandleAlive(layout));
            expect(isNativeHandleAlive(layout)).toBe(false);
        });

        expect(criticals).toEqual([]);
    });

    it("lays out the same widget again", async () => {
        const mounted = await mount(boxView, new Gtk.ConstraintLayout());
        mounted.layout.addConstraint(createConstraint(Gtk.ConstraintAttribute.WIDTH));
        expect(measureWidth(mounted)).toBe(WIDTH);
        await mounted.update(null);
        expect(measureWidth(mounted)).toBe(0);
        await mounted.update(mounted.layout);
        expect(measureWidth(mounted)).toBe(WIDTH);
    });

    it("lays out a widget in another window", async () => {
        const first = await mount(boxView, new Gtk.ConstraintLayout());
        first.layout.addConstraint(createConstraint(Gtk.ConstraintAttribute.WIDTH));
        await first.update(null);
        expect(measureWidth(await mount(boxView, first.layout))).toBe(WIDTH);
    });

    it("can lose a constraint after its widget", async () => {
        const width = createConstraint(Gtk.ConstraintAttribute.WIDTH);
        const height = createConstraint(Gtk.ConstraintAttribute.HEIGHT);

        const criticals = await collectCriticals(async () => {
            const { layout, update } = await mount(boxView, new Gtk.ConstraintLayout());
            layout.addConstraint(width);
            layout.addConstraint(height);
            await update(null);
            layout.removeConstraint(width);
            expect([...layout.observeConstraints()]).toEqual([height]);
        });

        expect(criticals).toEqual([]);
    });
});
