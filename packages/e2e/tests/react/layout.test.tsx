import type { ReactElement, ReactNode, Ref, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwLayout, AdwLayoutSlot, AdwMultiLayoutView } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkBoxLayout,
    type GtkBoxProps,
    GtkButton,
    GtkCalendar,
    GtkCenterBox,
    type GtkCenterBoxProps,
    GtkCenterLayout,
    GtkConstraint,
    GtkConstraintGuide,
    GtkConstraintLayout,
    GtkFixed,
    GtkFixedLayout,
    GtkFixedLayoutChild,
    GtkFrame,
    GtkGrid,
    GtkGridLayout,
    GtkGridLayoutChild,
    GtkLabel,
    GtkOverlay,
    GtkOverlayLayoutChild,
    type GtkOverlayLayoutChildProps,
    type GtkOverlayProps,
    GtkPopover,
    GtkSizeGroup,
    GtkSwitch,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { createRef, useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type Constructor<T> = abstract new (...args: never[]) => T;
type InsetChild = InstanceType<typeof InsetChild>;

type ConstrainedBoxProps = {
    boxRef: RefObject<Gtk.Box | null>;
    build: (button: Gtk.Button) => ReactNode;
    guides?: ReactNode;
};

type BoxRef = { boxRef: Ref<Gtk.Box | null> };
type RenderedView = { view: Adw.MultiLayoutView; rerender: (layoutName: string) => Promise<void> };

type GroupedLabelsProps = {
    count: 0 | 1 | 2;
    mode?: Gtk.SizeGroupMode;
};

type SizedLabelsProps = {
    mode: Gtk.SizeGroupMode;
};

type GuidedLabelBoxProps = { boxRef: RefObject<Gtk.Box | null>; margin: string | null; width: number };
type NotedBoxProps = { boxRef: RefObject<Gtk.Box | null>; width: number; hasNote: boolean };
type BuildLayout = (ref: RefObject<Gtk.Widget | null>, layoutManager?: GtkBoxProps["layoutManager"]) => ReactElement;

const A = Gtk.ConstraintAttribute;
const R = Gtk.ConstraintRelation;
const S = Gtk.ConstraintStrength;
const VFL_LINES = ["H:|-[a(==b)]-12-[b]-|", "V:|-[a]-|"];
const WIDER_VFL_LINES = [...VFL_LINES, "V:|-[b]-|"];

const LAYOUTS = (
    <>
        <AdwLayout name="wide">
            <GtkBox orientation={Gtk.Orientation.HORIZONTAL}>
                <AdwLayoutSlot id="sidebar" />
                <AdwLayoutSlot id="content" />
            </GtkBox>
        </AdwLayout>
        <AdwLayout name="narrow">
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <AdwLayoutSlot id="sidebar" />
                <AdwLayoutSlot id="content" />
            </GtkBox>
        </AdwLayout>
    </>
);

const NARROW_WIDTH = 24;
const WIDE_WIDTH = 160;
const SHORT_HEIGHT = 10;
const TALL_HEIGHT = 80;

const getInset = (child: Gtk.Widget): number => {
    const layoutChild = child.getParent()?.getLayoutManager()?.getLayoutChild(child);

    return layoutChild instanceof InsetChild ? layoutChild.inset : 0;
};

const grouped = (...widgets: (Gtk.Widget | null)[]): Gtk.Widget[] => widgets.filter((widget) => widget !== null);

const collectItems = <T extends GObject.Object>(model: Gio.ListModel, Type: Constructor<T>): T[] => {
    const items: T[] = [];

    for (let index = 0; index < model.getNItems(); index++) {
        const item = model.getItem(index);

        if (item instanceof Type) {
            items.push(item);
        }
    }

    return items;
};

const layoutFrom = (boxRef: RefObject<Gtk.Box | null>): Gtk.ConstraintLayout =>
    boxRef.current?.getLayoutManager() as Gtk.ConstraintLayout;

const collectConstraints = (layout: Gtk.ConstraintLayout): Gtk.Constraint[] =>
    collectItems(layout.observeConstraints(), Gtk.Constraint);

const collectGuides = (layout: Gtk.ConstraintLayout): Gtk.ConstraintGuide[] =>
    collectItems(layout.observeGuides(), Gtk.ConstraintGuide);

const renderEmptyLayout = async (): Promise<RefObject<Gtk.Box | null>> => {
    const boxRef = createRef<Gtk.Box>();
    await render(<GtkBox ref={boxRef} layoutManager={<GtkConstraintLayout />} />);

    return boxRef;
};

const onlyConstraint = (boxRef: RefObject<Gtk.Box | null>): Gtk.Constraint => {
    const constraints = collectConstraints(layoutFrom(boxRef));
    expect(constraints).toHaveLength(1);
    const [constraint] = constraints;

    if (!constraint) {
        throw new Error("expected exactly one constraint");
    }

    return constraint;
};

const widthConstraint = (button: Gtk.Button, constant: number): ReactNode => (
    <GtkConstraint key={constant} target={button} targetAttribute={A.WIDTH} relation={R.LE} constant={constant} />
);

const startConstraint = (button: Gtk.Button): ReactNode => (
    <GtkConstraint
        target={button}
        targetAttribute={A.START}
        sourceAttribute={A.START}
        constant={8}
        strength={S.STRONG}
    />
);

const guideSourceConstraint = (button: Gtk.Button, guide: Gtk.ConstraintGuide): ReactNode => (
    <GtkConstraint target={button} targetAttribute={A.END} source={guide} sourceAttribute={A.START} />
);

function ConstrainedBox({ boxRef, build, guides }: ConstrainedBoxProps) {
    const [button, setButton] = useState<Gtk.Button | null>(null);

    return (
        <GtkBox
            ref={boxRef}
            layoutManager={<GtkConstraintLayout guides={guides} constraints={button && build(button)} />}
        >
            <GtkButton ref={setButton} label="A" />
        </GtkBox>
    );
}

function WidthBox({ boxRef, constant }: { boxRef: RefObject<Gtk.Box | null>; constant: number }) {
    return <ConstrainedBox boxRef={boxRef} build={(button) => widthConstraint(button, constant)} />;
}

function ToggledConstraintBox({ boxRef, isShown }: { boxRef: RefObject<Gtk.Box | null>; isShown: boolean }) {
    return <ConstrainedBox boxRef={boxRef} build={(button) => isShown && startConstraint(button)} />;
}

function GuideSourceBox({ boxRef }: { boxRef: RefObject<Gtk.Box | null> }) {
    const [guide, setGuide] = useState<Gtk.ConstraintGuide | null>(null);

    return (
        <ConstrainedBox
            boxRef={boxRef}
            guides={<GtkConstraintGuide ref={setGuide} name="divider" minWidth={0} natWidth={0} maxWidth={0} />}
            build={(button) => guide && guideSourceConstraint(button, guide)}
        />
    );
}

function GuideBox({ boxRef, isShown }: { boxRef: RefObject<Gtk.Box | null>; isShown: boolean }) {
    return (
        <GtkBox
            ref={boxRef}
            layoutManager={
                <GtkConstraintLayout
                    guides={
                        isShown && (
                            <GtkConstraintGuide
                                name="space"
                                minWidth={10}
                                minHeight={10}
                                natWidth={100}
                                natHeight={20}
                                maxWidth={200}
                                maxHeight={30}
                                strength={S.STRONG}
                            />
                        )
                    }
                />
            }
        />
    );
}

function VflBox({
    boxRef,
    lines,
    hasDescription = true,
    constraints,
}: {
    boxRef: RefObject<Gtk.Box | null>;
    lines: string[];
    hasDescription?: boolean;
    constraints?: ReactNode;
}) {
    const [a, setA] = useState<Gtk.Button | null>(null);
    const [b, setB] = useState<Gtk.Button | null>(null);

    const views = useMemo(
        () =>
            a === null || b === null
                ? null
                : new Map<string, Gtk.ConstraintTarget>([
                      ["a", a],
                      ["b", b],
                  ]),
        [a, b],
    );

    return (
        <GtkBox
            ref={boxRef}
            layoutManager={
                <GtkConstraintLayout
                    constraints={constraints}
                    vfl={hasDescription && views ? [{ lines, hspacing: 8, vspacing: 8, views }] : undefined}
                />
            }
        >
            <GtkButton ref={setA} label="A" />
            <GtkButton ref={setB} label="B" />
        </GtkBox>
    );
}

function GuidedLabelBox({ boxRef, margin, width }: GuidedLabelBoxProps) {
    const [gap, setGap] = useState<Gtk.ConstraintGuide | null>(null);
    const [label, setLabel] = useState<Gtk.Label | null>(null);

    const guides = [
        margin !== null && <GtkConstraintGuide key={margin} />,
        <GtkConstraintGuide key="gap" ref={setGap} minWidth={width} natWidth={width} maxWidth={width} />,
    ];

    const constraints = gap &&
        label && [
            <GtkConstraint key="gap" target={gap} targetAttribute={A.START} sourceAttribute={A.START} />,
            <GtkConstraint key="label" target={label} targetAttribute={A.START} source={gap} sourceAttribute={A.END} />,
        ];

    return (
        <GtkBox
            ref={boxRef}
            widthRequest={500}
            layoutManager={<GtkConstraintLayout guides={guides} constraints={constraints} />}
        >
            <GtkLabel ref={setLabel} label="Chart" />
        </GtkBox>
    );
}

function NotedBox({ boxRef, width, hasNote }: NotedBoxProps) {
    const [title, setTitle] = useState<Gtk.Label | null>(null);
    const [note, setNote] = useState<Gtk.Label | null>(null);

    const constraints = [
        title && <GtkConstraint key={width} target={title} targetAttribute={A.WIDTH} constant={width} />,
        note && <GtkConstraint key="note" target={note} targetAttribute={A.WIDTH} constant={40} />,
    ];

    return (
        <GtkBox ref={boxRef} layoutManager={<GtkConstraintLayout constraints={constraints} />}>
            <GtkLabel ref={setTitle} label="Title" />
            {hasNote && <GtkLabel ref={setNote} label="Note" />}
        </GtkBox>
    );
}

const translate = (x: number, y: number): Gsk.Transform | null =>
    Gsk.Transform.new().translate(new Graphene.Point({ x, y }));

const expectPositionAt = (fixed: Gtk.Fixed, widget: Gtk.Widget, x: number, y: number): Promise<void> =>
    waitFor(() => {
        expect(fixed.getChildPosition(widget)).toEqual([x, y]);
    });

const countParentNotifications = (widget: Gtk.Widget): (() => number) => {
    let notifications = 0;

    widget.connect("notify::parent", () => {
        notifications += 1;
    });

    return () => notifications;
};

function MovableCellApp({ gridRef, column }: { gridRef: RefObject<Gtk.Grid | null>; column: number }) {
    return (
        <GtkGrid ref={gridRef}>
            <GtkGridLayoutChild column={column} row={0}>
                <GtkLabel>movable</GtkLabel>
            </GtkGridLayoutChild>
        </GtkGrid>
    );
}

function OptionalCellApp({ gridRef, shouldShow }: { gridRef: RefObject<Gtk.Grid | null>; shouldShow: boolean }) {
    return (
        <GtkGrid ref={gridRef}>
            {shouldShow && (
                <GtkGridLayoutChild column={0} row={0}>
                    <GtkLabel>A</GtkLabel>
                </GtkGridLayoutChild>
            )}
        </GtkGrid>
    );
}

function AnchoredApp({ fixedRef, x, y }: { fixedRef: RefObject<Gtk.Fixed | null>; x: number; y: number }) {
    return (
        <GtkFixed ref={fixedRef}>
            <GtkFixedLayoutChild transform={translate(x, y)}>
                <GtkLabel>anchored</GtkLabel>
            </GtkFixedLayoutChild>
        </GtkFixed>
    );
}

function ResetTransformApp({
    fixedRef,
    transform,
}: {
    fixedRef: RefObject<Gtk.Fixed | null>;
    transform: Gsk.Transform | null;
}) {
    return (
        <GtkFixed ref={fixedRef}>
            <GtkFixedLayoutChild transform={transform}>
                <GtkLabel>reset</GtkLabel>
            </GtkFixedLayoutChild>
        </GtkFixed>
    );
}

function ClippedOverlayApp({
    overlayRef,
    shouldClip,
}: {
    overlayRef: RefObject<Gtk.Overlay | null>;
    shouldClip: boolean;
}) {
    return (
        <GtkOverlay
            ref={overlayRef}
            overlay={[
                <GtkOverlayLayoutChild key="a" clipOverlay={shouldClip}>
                    <GtkButton label="Clipped" />
                </GtkOverlayLayoutChild>,
            ]}
        >
            <GtkLabel>Main</GtkLabel>
        </GtkOverlay>
    );
}

function TransientOverlayApp({ labelRef, shouldShow }: { labelRef: RefObject<Gtk.Label | null>; shouldShow: boolean }) {
    return (
        <GtkOverlay
            overlay={
                shouldShow && (
                    <GtkOverlayLayoutChild>
                        <GtkButton label="Transient" />
                    </GtkOverlayLayoutChild>
                )
            }
        >
            <GtkLabel ref={labelRef}>Main</GtkLabel>
        </GtkOverlay>
    );
}

function RemovableOverlayApp({
    overlayRef,
    shouldShow,
}: {
    overlayRef: RefObject<Gtk.Overlay | null>;
    shouldShow: boolean;
}) {
    return (
        <GtkOverlay
            ref={overlayRef}
            overlay={
                shouldShow
                    ? [
                          <GtkOverlayLayoutChild key="a">
                              <GtkButton label="Removable" />
                          </GtkOverlayLayoutChild>,
                      ]
                    : []
            }
        >
            <GtkLabel>Main</GtkLabel>
        </GtkOverlay>
    );
}

const SpacedBox = ({ boxRef, spacing }: BoxRef & { spacing: number }) => (
    <GtkBox ref={boxRef} layoutManager={<GtkBoxLayout spacing={spacing} />} />
);

const buildLabelBox: BuildLayout = (ref, layoutManager) => (
    <GtkBox ref={ref as Ref<Gtk.Box>} layoutManager={layoutManager}>
        <GtkLabel label="First" />
        <GtkLabel label="Second" />
    </GtkBox>
);

const OWN_LAYOUTS: { name: string; build: BuildLayout }[] = [
    { name: "GtkBox", build: buildLabelBox },
    {
        name: "GtkCalendar",
        build: (ref, layoutManager) => <GtkCalendar ref={ref as Ref<Gtk.Calendar>} layoutManager={layoutManager} />,
    },
    {
        name: "GtkSwitch",
        build: (ref, layoutManager) => <GtkSwitch ref={ref as Ref<Gtk.Switch>} layoutManager={layoutManager} />,
    },
];

const expectShown = (...labels: string[]): Promise<void> =>
    waitFor(() => {
        for (const label of labels) {
            expect(screen.getByText(label).getWidth()).toBeGreaterThan(0);
        }
    });

const measureNatural = (ref: RefObject<Gtk.Widget | null>): (number | undefined)[] =>
    [Gtk.Orientation.HORIZONTAL, Gtk.Orientation.VERTICAL].map(
        (orientation) => ref.current?.measure(orientation, -1)[1],
    );

const SwitchableLayoutBox = ({ boxRef, shouldUseGrid }: BoxRef & { shouldUseGrid: boolean }) => (
    <GtkBox ref={boxRef} layoutManager={shouldUseGrid ? <GtkGridLayout /> : <GtkBoxLayout spacing={4} />} />
);

const renderLayoutManager = async (layoutManager: ReactElement): Promise<Gtk.LayoutManager | null> => {
    const boxRef = createRef<Gtk.Box>();
    await render(<GtkBox ref={boxRef} layoutManager={layoutManager} />);

    return boxRef.current?.getLayoutManager() ?? null;
};

const buildView = (ref: RefObject<Adw.MultiLayoutView | null>, layoutName: string): ReactElement => (
    <AdwMultiLayoutView
        ref={ref}
        layoutName={layoutName}
        sidebarSlot={<GtkLabel>Side</GtkLabel>}
        contentSlot={<GtkLabel>Main</GtkLabel>}
    >
        {LAYOUTS}
    </AdwMultiLayoutView>
);

const renderView = async (layoutName: string): Promise<RenderedView> => {
    const ref = createRef<Adw.MultiLayoutView>();
    const { rerender } = await render(buildView(ref, layoutName));
    const { current } = ref;

    if (!current) {
        throw new TypeError("Expected a MultiLayoutView instance");
    }

    return { view: current, rerender: (next) => rerender(buildView(ref, next)) };
};

const naturalWidth = (widget: Gtk.Widget): number => widget.measure(Gtk.Orientation.HORIZONTAL, -1)[1];
const naturalHeight = (widget: Gtk.Widget): number => widget.measure(Gtk.Orientation.VERTICAL, -1)[1];

const useLabelPair = () => {
    const [a, setA] = useState<Gtk.Label | null>(null);
    const [b, setB] = useState<Gtk.Label | null>(null);

    return { a, b, setA, setB };
};

function GroupedLabels({ count, mode }: GroupedLabelsProps) {
    const { a, b, setA, setB } = useLabelPair();

    return (
        <GtkBox>
            <GtkSizeGroup mode={mode} widgets={grouped(count >= 1 ? a : null, count >= 2 ? b : null)} />
            {count >= 1 && (
                <GtkLabel ref={setA} widthRequest={NARROW_WIDTH}>
                    A
                </GtkLabel>
            )}
            {count >= 2 && (
                <GtkLabel ref={setB} widthRequest={WIDE_WIDTH}>
                    B
                </GtkLabel>
            )}
        </GtkBox>
    );
}

function SizedLabels({ mode }: SizedLabelsProps) {
    const { a, b, setA, setB } = useLabelPair();

    return (
        <GtkBox>
            <GtkSizeGroup mode={mode} widgets={grouped(a, b)} />
            <GtkLabel ref={setA} widthRequest={NARROW_WIDTH} heightRequest={TALL_HEIGHT}>
                A
            </GtkLabel>
            <GtkLabel ref={setB} widthRequest={WIDE_WIDTH} heightRequest={SHORT_HEIGHT}>
                B
            </GtkLabel>
        </GtkBox>
    );
}

function FramedLabels() {
    const { a, b, setA, setB } = useLabelPair();

    return (
        <GtkBox>
            <GtkSizeGroup mode={Gtk.SizeGroupMode.HORIZONTAL} widgets={grouped(a, b)} />
            <GtkFrame label="Frame A">
                <GtkLabel ref={setA} widthRequest={NARROW_WIDTH}>
                    A
                </GtkLabel>
            </GtkFrame>
            <GtkFrame label="Frame B">
                <GtkLabel ref={setB} widthRequest={WIDE_WIDTH}>
                    B
                </GtkLabel>
            </GtkFrame>
        </GtkBox>
    );
}

const expectGroupedWide = async (app: ReactElement) => {
    const result = await render(app);
    expect(naturalWidth(screen.getByText("A"))).toBe(WIDE_WIDTH);
    expect(naturalWidth(screen.getByText("B"))).toBe(WIDE_WIDTH);

    return result;
};

const expectGroupOfTwoIsWide = () => expectGroupedWide(<GroupedLabels count={2} mode={Gtk.SizeGroupMode.HORIZONTAL} />);

class InsetChildBase extends Gtk.LayoutChild {
    declare private value: number | undefined;

    get inset(): number {
        return this.value ?? 0;
    }

    set inset(inset: number) {
        this.value = inset;
        this.getLayoutManager()?.layoutChanged();
    }
}

const InsetChild = registerClass(InsetChildBase, {
    typeName: "GtkxInsetChild",
    properties: {
        inset: GObject.paramSpecDouble("inset", null, null, 0, 1000, 0, GObject.ParamFlags.READWRITE),
    },
});

class InsetLayoutBase extends Gtk.LayoutManager {
    protected override vfuncCreateLayoutChild(_widget: Gtk.Widget, forChild: Gtk.Widget): Gtk.LayoutChild {
        return new InsetChild({ layoutManager: this, childWidget: forChild });
    }

    protected override vfuncMeasure(
        widget: Gtk.Widget,
        orientation: Gtk.Orientation,
        forSize: number,
    ): [number, number, number, number] {
        const child = widget.getFirstChild();

        if (child === null) {
            return [0, 0, -1, -1];
        }

        const [minimum, natural] = child.measure(orientation, forSize);

        return [minimum + getInset(child) * 2, natural + getInset(child) * 2, -1, -1];
    }

    protected override vfuncAllocate(widget: Gtk.Widget, width: number, height: number): void {
        const child = widget.getFirstChild();

        if (child !== null) {
            child.allocate(width - getInset(child) * 2, height - getInset(child) * 2, -1, null);
        }
    }
}

const Panel = registerClass(class extends Gtk.Widget {}, { typeName: "GtkxPanel" });
const GtkxPanel = createElementComponent<GtkWidgetProps<Gtk.Widget>>("GtkxPanel", Panel);
const InsetLayout = registerClass(InsetLayoutBase, { typeName: "GtkxInsetLayout" });
const InsetLayoutElement = createElementComponent("GtkxInsetLayout", InsetLayout);

const InsetChildElement = createElementComponent<{ ref?: Ref<InsetChild | null>; children?: ReactNode }>(
    "GtkxInsetChild",
    InsetChild,
);

describe("render - GtkConstraintLayout attach", () => {
    it("installs the layout manager on the host widget", async () => {
        const boxRef = await renderEmptyLayout();
        expect(boxRef.current?.getLayoutManager()).toBeInstanceOf(Gtk.ConstraintLayout);
    });

    it("accepts a layout with no constraints or guides", async () => {
        const layout = layoutFrom(await renderEmptyLayout());
        expect(collectConstraints(layout)).toHaveLength(0);
        expect(collectGuides(layout)).toHaveLength(0);
    });
});

describe("render - GtkConstraint props", () => {
    it("allocates a child from its parent's width and follows window resizing", async () => {
        const boxRef = createRef<Gtk.Box>();

        await render(
            <ConstrainedBox
                boxRef={boxRef}
                build={(button) => (
                    <>
                        <GtkConstraint
                            target={button}
                            targetAttribute={A.START}
                            sourceAttribute={A.START}
                            constant={8}
                        />
                        <GtkConstraint target={button} targetAttribute={A.TOP} sourceAttribute={A.TOP} constant={8} />
                        <GtkConstraint
                            target={button}
                            targetAttribute={A.WIDTH}
                            sourceAttribute={A.WIDTH}
                            multiplier={0.5}
                        />
                    </>
                )}
            />,
        );

        const box = boxRef.current;
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "A" });
        const window = button.getRoot();

        if (box === null || !(window instanceof Gtk.Window)) {
            throw new Error("constraint layout has no window");
        }

        for (const width of [320, 480]) {
            window.setDefaultSize(width, 240);

            await waitFor(() => {
                const [wasComputed, bounds] = button.computeBounds(box);
                expect(wasComputed).toBe(true);
                expect(box.getWidth()).toBe(width);
                expect(bounds.getWidth()).toBe(width / 2);
                expect(bounds.getX()).toBe(8);
            });
        }
    });

    it("builds a constraint from a widget reference", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<WidthBox boxRef={boxRef} constant={100} />);
        const constraint = onlyConstraint(boxRef);
        expect(constraint).toHaveObjectProperty("target", boxRef.current?.getFirstChild());
        expect(constraint).toHaveObjectProperty("targetAttribute", A.WIDTH);
        expect(constraint).toHaveObjectProperty("relation", R.LE);
        expect(constraint).toHaveObjectProperty("constant", 100);
        expect(constraint).toHaveObjectProperty("multiplier", 1);
        expect(constraint).toHaveObjectProperty("strength", S.REQUIRED);
    });

    it("leaves an omitted source as the layout's own widget", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<ToggledConstraintBox boxRef={boxRef} isShown={true} />);
        const constraint = onlyConstraint(boxRef);
        expect(constraint.getSource()).toBeNull();
        expect(constraint).toHaveObjectProperty("sourceAttribute", A.START);
        expect(constraint).toHaveObjectProperty("constant", 8);
        expect(constraint).toHaveObjectProperty("strength", S.STRONG);
    });
});

describe("render - GtkConstraint lifecycle", () => {
    it("removes constraints before unmounting their entire layout subtree", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { unmount } = await render(<WidthBox boxRef={boxRef} constant={100} />);
        const layout = layoutFrom(boxRef);
        const constraint = onlyConstraint(boxRef);
        await unmount();
        expect(collectConstraints(layout)).toHaveLength(0);
        expect(constraint.isAttached()).toBe(false);
    });

    it("recreates the constraint when its key changes with a construct-only prop", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<WidthBox boxRef={boxRef} constant={100} />);
        expect(onlyConstraint(boxRef)).toHaveObjectProperty("constant", 100);
        await rerender(<WidthBox boxRef={boxRef} constant={50} />);
        expect(onlyConstraint(boxRef)).toHaveObjectProperty("constant", 50);
    });

    it("removes the constraint from the layout when it unmounts", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<ToggledConstraintBox boxRef={boxRef} isShown={true} />);
        expect(collectConstraints(layoutFrom(boxRef))).toHaveLength(1);
        await rerender(<ToggledConstraintBox boxRef={boxRef} isShown={false} />);
        expect(collectConstraints(layoutFrom(boxRef))).toHaveLength(0);
    });

    it("drops the constraint of a widget that leaves while a constraint before it is replaced", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<NotedBox boxRef={boxRef} width={80} hasNote={true} />);
        expect(collectConstraints(layoutFrom(boxRef))).toHaveLength(2);

        const criticals = await collectCriticals(() =>
            rerender(<NotedBox boxRef={boxRef} width={90} hasNote={false} />),
        );

        expect(criticals).toEqual([]);
        expect(onlyConstraint(boxRef)).toHaveObjectProperty("constant", 90);
    });
});

describe("render - GtkConstraintGuide", () => {
    it("adds a guide with its size and strength props", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<GuideBox boxRef={boxRef} isShown={true} />);
        const guides = collectGuides(layoutFrom(boxRef));
        expect(guides).toHaveLength(1);
        const guide = guides[0] as Gtk.ConstraintGuide;
        expect(guide).toHaveObjectProperty("name", "space");
        expect(guide.getMinSize()).toEqual([10, 10]);
        expect(guide.getNatSize()).toEqual([100, 20]);
        expect(guide.getMaxSize()).toEqual([200, 30]);
        expect(guide).toHaveObjectProperty("strength", S.STRONG);
    });

    it("removes the guide from the layout when it unmounts", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<GuideBox boxRef={boxRef} isShown={true} />);
        expect(collectGuides(layoutFrom(boxRef))).toHaveLength(1);
        await rerender(<GuideBox boxRef={boxRef} isShown={false} />);
        expect(collectGuides(layoutFrom(boxRef))).toHaveLength(0);
    });

    it.each([
        ["inserted", null],
        ["replaced", "outer"],
    ])("keeps the constraints on a guide when one before it is %s", async (_change, margin) => {
        const boxRef = createRef<Gtk.Box>();

        const expectChartAt = (start: number): Promise<void> =>
            waitFor(() => {
                const [, bounds] = screen
                    .getByText("Chart", { as: Gtk.Label })
                    .computeBounds(boxRef.current as Gtk.Box);

                expect(bounds.getX()).toBe(start);
            });

        const { rerender } = await render(<GuidedLabelBox boxRef={boxRef} margin={margin} width={100} />);
        await expectChartAt(100);
        await rerender(<GuidedLabelBox boxRef={boxRef} margin="inner" width={120} />);
        await expectChartAt(120);
    });

    it("resolves a guide passed as a constraint source", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<GuideSourceBox boxRef={boxRef} />);
        const [guide] = collectGuides(layoutFrom(boxRef));
        const constraint = onlyConstraint(boxRef);
        expect(constraint).toHaveObjectProperty("source", guide);
        expect(constraint).toHaveObjectProperty("target", boxRef.current?.getFirstChild());
    });
});

describe("render - GtkConstraintLayout vfl", () => {
    it("allocates equal buttons with the gaps described by VFL", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<VflBox boxRef={boxRef} lines={WIDER_VFL_LINES} />);
        const box = boxRef.current;
        const a = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "A" });
        const b = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "B" });

        if (box === null) {
            throw new Error("VFL layout was not mounted");
        }

        await waitFor(() => {
            const [aComputed, aBounds] = a.computeBounds(box);
            const [bComputed, bBounds] = b.computeBounds(box);
            expect(aComputed && bComputed).toBe(true);
            expect(aBounds.getWidth()).toBeGreaterThan(0);
            expect(aBounds.getWidth()).toBe(bBounds.getWidth());
            expect(aBounds.getX()).toBe(8);
            expect(bBounds.getX() - aBounds.getX() - aBounds.getWidth()).toBe(12);
            expect(bBounds.getX() + bBounds.getWidth()).toBe(box.getWidth() - 8);
        });
    });

    it("re-parses the description when the lines change", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<VflBox boxRef={boxRef} lines={VFL_LINES} />);
        const initial = collectConstraints(layoutFrom(boxRef)).length;
        expect(initial).toBeGreaterThanOrEqual(5);
        await rerender(<VflBox boxRef={boxRef} lines={WIDER_VFL_LINES} />);
        expect(collectConstraints(layoutFrom(boxRef)).length).toBeGreaterThan(initial);
    });

    it("removes only its described constraints when the prop goes away", async () => {
        const boxRef = createRef<Gtk.Box>();
        const constraintRef = createRef<Gtk.Constraint>();

        const constraints = (
            <GtkConstraint
                ref={constraintRef}
                targetAttribute={A.WIDTH}
                relation={R.GE}
                constant={0}
                strength={S.REQUIRED}
            />
        );

        const { rerender } = await render(<VflBox boxRef={boxRef} lines={VFL_LINES} constraints={constraints} />);
        const layout = layoutFrom(boxRef);
        const independent = constraintRef.current;
        expect(independent?.isAttached()).toBe(true);
        expect(collectConstraints(layout).length).toBeGreaterThan(1);
        expect(collectConstraints(layout)).toContain(independent);
        await rerender(<VflBox boxRef={boxRef} lines={VFL_LINES} constraints={constraints} hasDescription={false} />);
        const remaining = onlyConstraint(boxRef);
        expect(remaining).toBe(independent);
        expect(remaining.isAttached()).toBe(true);
    });

    it("releases described constraints when the entire layout subtree unmounts", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { unmount } = await render(<VflBox boxRef={boxRef} lines={VFL_LINES} />);
        const layout = layoutFrom(boxRef);
        expect(collectConstraints(layout).length).toBeGreaterThan(0);
        await unmount();
        expect(collectConstraints(layout)).toEqual([]);
    });

    it("rejects a description that refers to an unknown view", async () => {
        const boxRef = createRef<Gtk.Box>();
        await expect(render(<VflBox boxRef={boxRef} lines={["H:|-[ghost]-|"]} />)).rejects.toThrow();
    });
});

describe("render - GtkGridLayoutChild", () => {
    it("attaches children at their cells", async () => {
        const gridRef = createRef<Gtk.Grid>();

        await render(
            <GtkGrid ref={gridRef} columnSpacing={6} rowSpacing={4}>
                <GtkGridLayoutChild column={0} row={0}>
                    <GtkLabel>A</GtkLabel>
                </GtkGridLayoutChild>
                <GtkGridLayoutChild column={1} row={1}>
                    <GtkLabel>B</GtkLabel>
                </GtkGridLayoutChild>
            </GtkGrid>,
        );

        const grid = gridRef.current as Gtk.Grid;
        expect(grid).toHaveObjectProperty("columnSpacing", 6);
        expect(grid.getChildAt(0, 0)).toHaveTextContent(/^A$/);
        expect(grid.getChildAt(1, 1)).toHaveTextContent(/^B$/);
    });

    it("spans columns and rows", async () => {
        const gridRef = createRef<Gtk.Grid>();

        await render(
            <GtkGrid ref={gridRef}>
                <GtkGridLayoutChild column={0} row={0} columnSpan={2} rowSpan={2}>
                    <GtkLabel>wide</GtkLabel>
                </GtkGridLayoutChild>
            </GtkGrid>,
        );

        const grid = gridRef.current as Gtk.Grid;
        const label = grid.getChildAt(0, 0) as Gtk.Label;
        expect(label).toHaveTextContent(/^wide$/);
        expect(grid.getChildAt(1, 1)).toBe(label);
    });

    it("moves a child in place when its cell changes", async () => {
        const gridRef = createRef<Gtk.Grid>();
        const { rerender } = await render(<MovableCellApp gridRef={gridRef} column={0} />);
        const label = gridRef.current?.getChildAt(0, 0) as Gtk.Widget;
        const parentNotifications = countParentNotifications(label);
        await rerender(<MovableCellApp gridRef={gridRef} column={2} />);
        expect(gridRef.current?.getChildAt(0, 0)).toBeNull();
        expect(gridRef.current?.getChildAt(2, 0)).toBe(label);
        expect(parentNotifications()).toBe(0);
    });

    it("exposes the real Gtk.GridLayoutChild through ref", async () => {
        const cellRef = createRef<Gtk.GridLayoutChild>();
        const labelRef = createRef<Gtk.Label>();

        await render(
            <GtkGrid>
                <GtkGridLayoutChild ref={cellRef} column={3} row={1}>
                    <GtkLabel ref={labelRef}>cell</GtkLabel>
                </GtkGridLayoutChild>
            </GtkGrid>,
        );

        expect(cellRef.current).toBeInstanceOf(Gtk.GridLayoutChild);
        expect(cellRef.current).toHaveObjectProperty("column", 3);
        expect(cellRef.current).toHaveObjectProperty("childWidget", labelRef.current);
    });

    it("removes a child when it unmounts", async () => {
        const gridRef = createRef<Gtk.Grid>();
        const { rerender } = await render(<OptionalCellApp gridRef={gridRef} shouldShow={true} />);
        expect(gridRef.current?.getChildAt(0, 0)).not.toBeNull();
        await rerender(<OptionalCellApp gridRef={gridRef} shouldShow={false} />);
        expect(gridRef.current?.getChildAt(0, 0)).toBeNull();
    });
});

describe("render - layout children of any layout manager", () => {
    it("applies a grid layout child's props to a child of any widget with a grid layout", async () => {
        const buttonRef = createRef<Gtk.Button>();

        await render(
            <GtkBox layoutManager={<GtkGridLayout />}>
                <GtkGridLayoutChild column={2} row={1}>
                    <GtkButton ref={buttonRef} label="Cell" />
                </GtkGridLayoutChild>
            </GtkBox>,
        );

        const button = buttonRef.current as Gtk.Button;
        const cell = button.getParent()?.getLayoutManager()?.getLayoutChild(button);
        expect(cell).toHaveObjectProperty("column", 2);
        expect(cell).toHaveObjectProperty("row", 1);
    });

    it("applies and updates a registered layout child's props and passes it to the ref", async () => {
        const boxRef = createRef<Gtk.Box>();
        const buttonRef = createRef<Gtk.Button>();
        const childRef = createRef<InsetChild>();

        const inset = (value: number) => (
            <GtkBox ref={boxRef} layoutManager={<InsetLayoutElement />}>
                <InsetChildElement ref={childRef} inset={value}>
                    <GtkButton ref={buttonRef} label="Inset" />
                </InsetChildElement>
            </GtkBox>
        );

        const naturalWidth = (widget: Gtk.Widget | null) => widget?.measure(Gtk.Orientation.HORIZONTAL, -1)[1] ?? 0;
        const insetWidth = () => naturalWidth(boxRef.current) - naturalWidth(buttonRef.current);
        const { rerender } = await render(inset(12));
        const button = buttonRef.current as Gtk.Button;
        expect(childRef.current).toBe(button.getParent()?.getLayoutManager()?.getLayoutChild(button));
        expect(insetWidth()).toBe(24);
        await rerender(inset(20));
        expect(childRef.current?.inset).toBe(20);
        expect(insetWidth()).toBe(40);
    });

    it("configures the layout child of a layout manager passed as an instance on the first render", async () => {
        const buttonRef = createRef<Gtk.Button>();
        const childRef = createRef<Gtk.GridLayoutChild>();

        const criticals = await collectCriticals(async () => {
            await render(
                <GtkBox layoutManager={new Gtk.GridLayout()}>
                    <GtkGridLayoutChild ref={childRef} column={2} row={1}>
                        <GtkButton ref={buttonRef} label="Cell" />
                    </GtkGridLayoutChild>
                </GtkBox>,
            );
        });

        const button = buttonRef.current as Gtk.Button;
        const cell = button.getParent()?.getLayoutManager()?.getLayoutChild(button);
        expect(criticals).toEqual([]);
        expect(cell).toHaveObjectProperty("column", 2);
        expect(cell).toHaveObjectProperty("row", 1);
        expect(childRef.current).toBe(cell);
    });

    it("applies and updates a layout child's props in a registered widget that mounts with it", async () => {
        const buttonRef = createRef<Gtk.Button>();
        const childRef = createRef<Gtk.GridLayoutChild>();

        const panel = (column: number) => (
            <GtkxPanel layoutManager={<GtkGridLayout />}>
                <GtkGridLayoutChild ref={childRef} column={column}>
                    <GtkButton ref={buttonRef} label="Cell" />
                </GtkGridLayoutChild>
            </GtkxPanel>
        );

        const { rerender } = await render(panel(2));
        const button = buttonRef.current as Gtk.Button;
        const cell = button.getParent()?.getLayoutManager()?.getLayoutChild(button);
        expect(cell).toHaveObjectProperty("column", 2);
        expect(childRef.current).toBe(cell);
        await rerender(panel(3));
        expect(cell).toHaveObjectProperty("column", 3);
    });

    const first = new Gtk.GridLayout();
    const second = new Gtk.GridLayout();

    it.each([
        { name: "an element", manager: (spacing: number) => <GtkGridLayout key={spacing} columnSpacing={spacing} /> },
        { name: "an instance", manager: (spacing: number) => (spacing === 4 ? first : second) },
    ])(
        "configures the layout child of a layout manager passed as $name that replaces the widget's",
        async ({ manager }) => {
            const buttonRef = createRef<Gtk.Button>();
            const childRef = createRef<Gtk.GridLayoutChild>();

            const grid = (spacing: number) => (
                <GtkBox layoutManager={manager(spacing)}>
                    <GtkGridLayoutChild ref={childRef} column={2} row={1}>
                        <GtkButton ref={buttonRef} label="Cell" />
                    </GtkGridLayoutChild>
                </GtkBox>
            );

            const cell = () => {
                const button = buttonRef.current as Gtk.Button;

                return button.getParent()?.getLayoutManager()?.getLayoutChild(button);
            };

            const { rerender } = await render(grid(4));
            await rerender(grid(8));
            expect(cell()).toHaveObjectProperty("column", 2);
            expect(cell()).toHaveObjectProperty("row", 1);
            expect(childRef.current).toBe(cell());
        },
    );
});

describe("render - GtkFixedLayoutChild", () => {
    it("pins a child at a transform", async () => {
        const fixedRef = createRef<Gtk.Fixed>();

        await render(
            <GtkFixed ref={fixedRef}>
                <GtkFixedLayoutChild transform={translate(10, 20)}>
                    <GtkLabel>pinned</GtkLabel>
                </GtkFixedLayoutChild>
            </GtkFixed>,
        );

        await expectPositionAt(fixedRef.current as Gtk.Fixed, screen.getByText("pinned"), 10, 20);
    });

    it("repositions in place without reparenting the child", async () => {
        const fixedRef = createRef<Gtk.Fixed>();
        const { rerender } = await render(<AnchoredApp fixedRef={fixedRef} x={0} y={0} />);
        const fixed = fixedRef.current as Gtk.Fixed;
        const label = screen.getByText("anchored");
        const parentNotifications = countParentNotifications(label);
        await rerender(<AnchoredApp fixedRef={fixedRef} x={30} y={40} />);
        await expectPositionAt(fixed, label, 30, 40);
        expect(parentNotifications()).toBe(0);
        expect(label).toHaveObjectProperty("parent", fixed);
    });

    it("clears the transform when the prop is removed", async () => {
        const fixedRef = createRef<Gtk.Fixed>();
        const { rerender } = await render(<ResetTransformApp fixedRef={fixedRef} transform={translate(15, 25)} />);
        const fixed = fixedRef.current as Gtk.Fixed;
        const label = screen.getByText("reset");
        await expectPositionAt(fixed, label, 15, 25);
        await rerender(<ResetTransformApp fixedRef={fixedRef} transform={null} />);

        await waitFor(() => {
            expect(fixed.getChildTransform(label)).toBeNull();
        });

        await expectPositionAt(fixed, label, 0, 0);
    });
});

describe("render - GtkOverlayLayoutChild", () => {
    it("keeps the main child and stacks overlays on top", async () => {
        const overlayRef = createRef<Gtk.Overlay>();
        const mainRef = createRef<Gtk.Label>();

        await render(
            <GtkOverlay
                ref={overlayRef}
                overlay={[
                    <GtkOverlayLayoutChild key="a" measure>
                        <GtkButton label="Overlay Button" />
                    </GtkOverlayLayoutChild>,
                ]}
            >
                <GtkLabel ref={mainRef}>Main Content</GtkLabel>
            </GtkOverlay>,
        );

        const overlay = overlayRef.current as Gtk.Overlay;
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Overlay Button" });
        expect(overlay).toHaveObjectProperty("child", mainRef.current);
        expect(overlay.getMeasureOverlay(button)).toBe(true);
        expect(button).toHaveObjectProperty("parent", overlay);
    });

    it("toggles clipOverlay while preserving the button and its parent", async () => {
        const overlayRef = createRef<Gtk.Overlay>();
        const { rerender } = await render(<ClippedOverlayApp overlayRef={overlayRef} shouldClip={false} />);
        const overlay = overlayRef.current as Gtk.Overlay;
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Clipped" });
        expect(button).toHaveObjectProperty("parent", overlay);
        expect(overlay.getClipOverlay(button)).toBe(false);
        await rerender(<ClippedOverlayApp overlayRef={overlayRef} shouldClip={true} />);
        expect(overlayRef.current).toBe(overlay);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Clipped" })).toBe(button);
        expect(button).toHaveObjectProperty("parent", overlay);
        expect(overlay.getClipOverlay(button)).toBe(true);
    });

    it("keeps the main child mounted when an overlay appears and disappears", async () => {
        const labelRef = createRef<Gtk.Label>();
        const { rerender } = await render(<TransientOverlayApp labelRef={labelRef} shouldShow={false} />);
        const label = labelRef.current;
        expect(label).not.toBeNull();
        await rerender(<TransientOverlayApp labelRef={labelRef} shouldShow={true} />);
        expect(labelRef.current).toBe(label);
        await rerender(<TransientOverlayApp labelRef={labelRef} shouldShow={false} />);
        expect(labelRef.current).toBe(label);
    });

    it("removes an overlay when it unmounts", async () => {
        const overlayRef = createRef<Gtk.Overlay>();
        const { rerender } = await render(<RemovableOverlayApp overlayRef={overlayRef} shouldShow={true} />);
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Removable" })).not.toBeNull();
        await rerender(<RemovableOverlayApp overlayRef={overlayRef} shouldShow={false} />);
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Removable" })).toBeNull();
    });
});

describe("render - GtkOverlayLayoutChild position", () => {
    type Position = GtkOverlayLayoutChildProps["position"];

    type SheetProps = {
        position?: Position;
        width?: number;
        label?: string;
        onGetChildPosition?: GtkOverlayProps["onGetChildPosition"];
    };

    const Sheet = ({ position, width = 400, label = "pin", onGetChildPosition }: SheetProps): ReactNode => (
        <GtkBox>
            <GtkOverlay
                name="sheet"
                widthRequest={width}
                heightRequest={300}
                onGetChildPosition={onGetChildPosition}
                overlay={
                    <GtkOverlayLayoutChild position={position}>
                        <GtkLabel name="pin" label={label} wrap halign={Gtk.Align.START} valign={Gtk.Align.START} />
                    </GtkOverlayLayoutChild>
                }
            >
                <GtkLabel label="Photo" />
            </GtkOverlay>
        </GtkBox>
    );

    const getBoundsIn = (name: string, widget: Gtk.Widget): number[] => {
        const [, bounds] = widget.computeBounds(screen.getByName(name, { as: Gtk.Overlay }));

        return [bounds.getX(), bounds.getY(), bounds.getWidth(), bounds.getHeight()];
    };

    const expectPinAt = (x: number, y: number): Promise<void> =>
        waitFor(() => {
            const pin = screen.getByName("pin");
            expect(pin.getWidth()).toBeGreaterThan(0);
            expect(getBoundsIn("sheet", pin).slice(0, 2)).toEqual([x, y]);
        });

    const center: Position = (area, natural) => ({
        x: area.width / 2 - natural.width / 2,
        y: area.height / 2 - natural.height / 2,
    });

    const expectPinCentered = (width: number): Promise<void> => {
        const [, natural] = screen.getByName("pin").getPreferredSize();

        return expectPinAt(Math.round(width / 2 - natural.width / 2), Math.round(150 - natural.height / 2));
    };

    it("places a child from the size of the overlay and its own, and follows both", async () => {
        const { rerender } = await render(<Sheet position={center} />);
        await expectPinCentered(400);
        await rerender(<Sheet position={center} width={600} />);
        await expectPinCentered(600);
        await rerender(<Sheet position={center} width={600} label="a longer pin" />);
        await expectPinCentered(600);
    });

    it("moves a child when its position changes, and returns it to its alignment without one", async () => {
        const { rerender } = await render(<Sheet position={() => ({ x: 30, y: 40 })} />);
        await expectPinAt(30, 40);
        await rerender(<Sheet position={() => ({ x: -10.4, y: -5.6 })} />);
        await expectPinAt(-10, -6);
        await rerender(<Sheet />);
        await expectPinAt(0, 0);
    });

    it("gives a child the size its position holds, and at least its minimum one", async () => {
        const chart = (width: number, height?: number) => (
            <GtkOverlay
                name="sheet"
                widthRequest={400}
                heightRequest={300}
                overlay={
                    <GtkOverlayLayoutChild position={() => ({ x: 10, y: 20, width, height })}>
                        <GtkLabel name="chart" label="a label that wraps" wrap widthRequest={60} />
                    </GtkOverlayLayoutChild>
                }
            >
                <GtkLabel label="Sheet" />
            </GtkOverlay>
        );

        const getSize = () => getBoundsIn("sheet", screen.getByName("chart")).slice(2);

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(chart(200, 100));

            await waitFor(() => {
                expect(getSize()).toEqual([200, 100]);
            });

            await rerender(chart(1));

            await waitFor(() => {
                const { width, height } = screen.getByName("chart").getPreferredSize()[0];
                expect(getSize()[0]).toBe(width);
                expect(getSize()[1]).toBeGreaterThanOrEqual(height);
            });

            await rerender(chart(1, 1));

            await waitFor(() => {
                const chartLabel = screen.getByName("chart");
                const [width = 0] = getSize();
                expect(getSize()[1]).toBe(chartLabel.measure(Gtk.Orientation.VERTICAL, width)[0]);
            });
        });

        expect(criticals).toEqual([]);
    });

    it("leaves a child where onGetChildPosition puts it, whichever of the two comes first", async () => {
        const placeAt100: GtkOverlayProps["onGetChildPosition"] = (_child, allocation) => {
            allocation.x = 100;
            allocation.y = 100;
            allocation.width = 80;
            allocation.height = 40;

            return true;
        };

        const position: Position = () => ({ x: 30, y: 40 });
        const { rerender } = await render(<Sheet position={position} />);
        await expectPinAt(30, 40);
        await rerender(<Sheet position={position} onGetChildPosition={placeAt100} />);
        await expectPinAt(100, 100);
        await rerender(<Sheet position={position} onGetChildPosition={() => false} />);
        await expectPinAt(30, 40);
        await rerender(<Sheet onGetChildPosition={placeAt100} />);
        await expectPinAt(100, 100);
        await rerender(<Sheet position={position} onGetChildPosition={placeAt100} />);
        await expectPinAt(100, 100);
        await rerender(<Sheet key="both" position={position} onGetChildPosition={placeAt100} />);
        await expectPinAt(100, 100);
    });
});

describe("render - GtkOverlay child alignment", () => {
    const getTop = (label: string): number => {
        const child = screen.getByText(label);
        const [, bounds] = child.computeBounds(child.getAncestor(Gtk.Overlay) ?? child);

        return bounds.getY();
    };

    it("moves an overlay child whose valign changes", async () => {
        const view = (valign: Gtk.Align) => (
            <GtkOverlay heightRequest={300} overlay={<GtkLabel label="badge" valign={valign} />}>
                <GtkLabel label="content" />
            </GtkOverlay>
        );

        const { rerender } = await render(view(Gtk.Align.START));

        await waitFor(() => {
            expect(screen.getByText("badge").getHeight()).toBeGreaterThan(0);
        });

        expect(getTop("badge")).toBe(0);
        await rerender(view(Gtk.Align.END));

        await waitFor(() => {
            expect(getTop("badge")).toBeGreaterThan(200);
        });
    });

    it("moves an overlay child whose halign is set on the widget", async () => {
        await render(
            <GtkOverlay widthRequest={400} overlay={<GtkLabel label="badge" halign={Gtk.Align.START} />}>
                <GtkLabel label="content" />
            </GtkOverlay>,
        );

        const badge = await screen.findByText("badge");
        const getLeft = (): number => badge.computeBounds(badge.getAncestor(Gtk.Overlay) ?? badge)[1].getX();

        await waitFor(() => {
            expect(badge.getWidth()).toBeGreaterThan(0);
        });

        expect(getLeft()).toBe(0);
        badge.halign = Gtk.Align.END;

        await waitFor(() => {
            expect(getLeft()).toBeGreaterThan(200);
        });
    });
});

describe("render - layoutManager prop wiring", () => {
    it("attaches a GtkBoxLayout to the host widget", async () => {
        const layout = await renderLayoutManager(<GtkBoxLayout orientation={Gtk.Orientation.VERTICAL} spacing={12} />);
        expect(layout).toBeInstanceOf(Gtk.BoxLayout);
        expect(layout).toHaveObjectProperty("orientation", Gtk.Orientation.VERTICAL);
        expect(layout).toHaveObjectProperty("spacing", 12);
    });

    it("attaches a GtkGridLayout to the host widget", async () => {
        const layout = await renderLayoutManager(<GtkGridLayout columnSpacing={6} rowSpacing={4} />);
        expect(layout).toBeInstanceOf(Gtk.GridLayout);
        expect(layout).toHaveObjectProperty("columnSpacing", 6);
        expect(layout).toHaveObjectProperty("rowSpacing", 4);
    });

    it("attaches a GtkFixedLayout to the host widget", async () => {
        expect(await renderLayoutManager(<GtkFixedLayout />)).toBeInstanceOf(Gtk.FixedLayout);
    });
});

describe("render - layoutManager prop lifecycle", () => {
    it("updates layout manager props through prop diff", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<SpacedBox boxRef={boxRef} spacing={4} />);
        const box = boxRef.current;

        if (box === null) {
            throw new Error("expected the box ref to be assigned");
        }

        expect(box.getLayoutManager()).toHaveObjectProperty("spacing", 4);
        await rerender(<SpacedBox boxRef={boxRef} spacing={20} />);
        expect(box.getLayoutManager()).toHaveObjectProperty("spacing", 20);
    });

    it.each(OWN_LAYOUTS)("gives a $name its own layout manager back when the element is removed", async ({ build }) => {
        const ref = createRef<Gtk.Widget>();
        const { rerender } = await render(build(ref));
        const size = measureNatural(ref);
        const manager = ref.current?.getLayoutManager();
        await rerender(build(ref, <GtkBoxLayout spacing={40} />));
        expect(ref.current?.getLayoutManager()).toHaveObjectProperty("spacing", 40);
        const criticals = await collectCriticals(() => rerender(build(ref)));
        expect(criticals).toEqual([]);
        expect(ref.current?.getLayoutManager()).toBe(manager);
        expect(measureNatural(ref)).toEqual(size);
    });

    it("lays a widget out as without the element when it was built with one", async () => {
        const [first, second] = [createRef<Gtk.Widget>(), createRef<Gtk.Widget>()];

        const ui = (layoutManager?: ReactElement) => (
            <GtkBox>
                {buildLabelBox(first, layoutManager)}
                {buildLabelBox(second)}
            </GtkBox>
        );

        const { rerender } = await render(ui(<GtkBoxLayout spacing={40} />));
        await rerender(ui());
        expect(measureNatural(first)).toEqual(measureNatural(second));
        expect(measureNatural(first)[0]).toBeGreaterThan(0);
    });

    it("keeps the props of the widget when the element comes and goes, and those that change in between", async () => {
        const boxRef = createRef<Gtk.Box>();

        const ui = (spacing: number, layoutManager?: ReactElement) => (
            <GtkBox
                ref={boxRef}
                orientation={Gtk.Orientation.VERTICAL}
                spacing={spacing}
                layoutManager={layoutManager}
            />
        );

        const { rerender } = await render(ui(6));
        await rerender(ui(6, <GtkBoxLayout />));
        expect(boxRef.current).toHaveObjectProperty("spacing", 6);
        expect(boxRef.current).toHaveObjectProperty("orientation", Gtk.Orientation.VERTICAL);
        await rerender(ui(12, <GtkBoxLayout />));
        await rerender(ui(12));
        expect(boxRef.current).toHaveObjectProperty("spacing", 12);
        expect(boxRef.current).toHaveObjectProperty("orientation", Gtk.Orientation.VERTICAL);
    });

    it.each([
        { name: "a mounted box", isMounted: true },
        { name: "a new box", isMounted: false },
    ])("resets a prop that is removed while the element is on $name", async ({ isMounted }) => {
        const boxRef = createRef<Gtk.Box>();
        const onNotifySpacing = vi.fn();

        const ui = (props: Pick<GtkBoxProps, "spacing" | "orientation" | "layoutManager">) => (
            <GtkBox ref={boxRef} onNotifySpacing={onNotifySpacing} {...props} />
        );

        const rendered = { spacing: 6, orientation: Gtk.Orientation.VERTICAL };
        const { rerender } = await render(ui(isMounted ? rendered : { ...rendered, layoutManager: <GtkBoxLayout /> }));
        await rerender(ui({ ...rendered, layoutManager: <GtkBoxLayout /> }));
        await rerender(ui({ layoutManager: <GtkBoxLayout /> }));
        await rerender(ui({}));
        expect(boxRef.current).toHaveObjectProperty("spacing", 0);
        expect(boxRef.current).toHaveObjectProperty("orientation", Gtk.Orientation.HORIZONTAL);
        expect(onNotifySpacing).not.toHaveBeenCalled();
    });

    it.each([
        { name: "a layout manager element", createLayoutManager: () => <GtkCenterLayout /> },
        { name: "a layout manager", createLayoutManager: () => new Gtk.CenterLayout() },
    ])("lays out the widgets of a center box given $name", async ({ createLayoutManager }) => {
        const ref = createRef<Gtk.CenterBox>();

        const ui = (layoutManager?: GtkCenterBoxProps["layoutManager"]) => (
            <GtkCenterBox
                ref={ref}
                layoutManager={layoutManager}
                startWidget={<GtkLabel label="Start" />}
                endWidget={<GtkLabel label="End" />}
            />
        );

        const { rerender } = await render(ui());
        const size = measureNatural(ref);
        await rerender(ui(createLayoutManager()));
        expect(measureNatural(ref)).toEqual(size);
        expect(size[0]).toBeGreaterThan(0);
    });

    it("lays out the widgets of a center box that change while the element is there", async () => {
        const ref = createRef<Gtk.CenterBox>();

        const ui = (label: string, layoutManager?: ReactElement) => (
            <GtkCenterBox
                ref={ref}
                layoutManager={layoutManager}
                startWidget={<GtkLabel key={label} label={label} />}
                endWidget={<GtkLabel label="End" />}
            />
        );

        const { rerender } = await render(ui("Start"));
        const [width = 0] = measureNatural(ref);
        await rerender(ui("Start", <GtkCenterLayout />));
        expect(measureNatural(ref)[0]).toBe(width);
        await rerender(ui("A longer start", <GtkCenterLayout />));
        await rerender(ui("A longer start"));
        expect(measureNatural(ref)[0]).toBeGreaterThan(width);
    });

    it("places the children that a grid gets after its layout manager element is removed", async () => {
        const ref = createRef<Gtk.Grid>();

        const ui = (columns: string[], layoutManager?: ReactElement) => (
            <GtkGrid ref={ref} layoutManager={layoutManager} columnSpacing={columns.length}>
                {columns.map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
            </GtkGrid>
        );

        const { rerender } = await render(ui(["One"]));
        await rerender(ui(["One"], <GtkGridLayout />));
        await rerender(ui(["One"]));
        const criticals = await collectCriticals(() => rerender(ui(["One", "Two"])));
        expect(criticals).toEqual([]);
        expect(ref.current).toHaveObjectProperty("columnSpacing", 2);
    });

    it("moves the children that a fixed gets after its layout manager element is removed", async () => {
        const ref = createRef<Gtk.Fixed>();

        const ui = (labels: string[], layoutManager?: ReactElement) => (
            <GtkFixed ref={ref} layoutManager={layoutManager}>
                {labels.map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
            </GtkFixed>
        );

        const { rerender } = await render(ui(["One"]));
        await rerender(ui(["One"], <GtkFixedLayout />));
        await rerender(ui(["One"]));

        const criticals = await collectCriticals(async () => {
            await rerender(ui(["One", "Two"]));
            const child = screen.getByText<Gtk.Label>("Two");
            ref.current?.move(child, 30, 40);
            await expectPositionAt(ref.current as Gtk.Fixed, child, 30, 40);
        });

        expect(criticals).toEqual([]);
    });

    it("keeps placing the children of a grid that is given a layout manager", async () => {
        const ref = createRef<Gtk.Grid>();
        const manager = new Gtk.GridLayout();

        const ui = (labels: string[]) => (
            <GtkGrid ref={ref} layoutManager={manager} columnSpacing={labels.length}>
                {labels.map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
            </GtkGrid>
        );

        const { rerender } = await render(ui(["One"]));
        await collectCriticals(() => rerender(ui(["One", "Two"])));
        expect(ref.current).toHaveObjectProperty("columnSpacing", 2);
        expect(ref.current?.getLayoutManager()).toBe(manager);
        await expectShown("One", "Two");
    });

    it("keeps showing the children of a fixed that is given a layout manager", async () => {
        const manager = new Gtk.FixedLayout();
        const labels = Array.from({ length: 20 }, (_, index) => `Label ${String(index)}`);

        const ui = (shown: string[]) => (
            <GtkFixed layoutManager={manager}>
                {shown.map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
            </GtkFixed>
        );

        const { rerender } = await render(ui([]));
        await collectCriticals(() => rerender(ui(labels)));
        await expectShown(...labels);
    });

    it("gives a widget its own layout manager back when an element that replaced a layout manager is removed", async () => {
        const ref = createRef<Gtk.Widget>();
        const { rerender } = await render(buildLabelBox(ref));
        const own = ref.current?.getLayoutManager();
        await rerender(buildLabelBox(ref, new Gtk.BoxLayout()));
        await rerender(buildLabelBox(ref, <GtkBoxLayout />));
        await rerender(buildLabelBox(ref));
        expect(ref.current?.getLayoutManager()).toBe(own);
    });

    it("takes back the layout manager object that an element stood in for", async () => {
        const boxRef = createRef<Gtk.Box>();
        const manager = new Gtk.BoxLayout();

        const ui = (layoutManager?: Gtk.LayoutManager | ReactElement) => (
            <GtkBox ref={boxRef} layoutManager={layoutManager} />
        );

        const { rerender } = await render(ui(manager));
        await rerender(ui(<GtkBoxLayout />));
        expect(boxRef.current?.getLayoutManager()).not.toBe(manager);
        const criticals = await collectCriticals(() => rerender(ui(manager)));
        expect(criticals).toEqual([]);
        expect(boxRef.current?.getLayoutManager()).toBe(manager);
    });

    it("replaces an existing layout manager when a new one mounts", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { rerender } = await render(<SwitchableLayoutBox boxRef={boxRef} shouldUseGrid={false} />);
        expect(boxRef.current?.getLayoutManager()).toBeInstanceOf(Gtk.BoxLayout);
        await rerender(<SwitchableLayoutBox boxRef={boxRef} shouldUseGrid={true} />);
        expect(boxRef.current?.getLayoutManager()).toBeInstanceOf(Gtk.GridLayout);
    });
});

describe("render - AdwMultiLayoutView", () => {
    it("adds every layout declared in the layouts slot", async () => {
        const { view } = await renderView("wide");
        expect(view.getLayoutByName("wide")).not.toBeNull();
        expect(view.getLayoutByName("narrow")).not.toBeNull();
    });

    it("fills each AdwLayout with the content declared as its children", async () => {
        const { view } = await renderView("wide");

        expect(view.getLayoutByName("wide")?.getContent()).toHaveObjectProperty(
            "orientation",
            Gtk.Orientation.HORIZONTAL,
        );

        expect(view.getLayoutByName("narrow")?.getContent()).toHaveObjectProperty(
            "orientation",
            Gtk.Orientation.VERTICAL,
        );
    });

    it("places named slot children through the view", async () => {
        const { view } = await renderView("wide");
        expect(view.getChild("sidebar")).toHaveTextContent(/^Side$/);
        expect(view.getChild("content")).toHaveTextContent(/^Main$/);
        expect(await screen.findByText("Side")).toAppearBefore(screen.getByText("Main"));
    });

    it("applies layoutName once the named layout has attached", async () => {
        const { view } = await renderView("narrow");
        expect(view.getLayoutName()).toBe("narrow");
        expect(view.getLayout()).toBe(view.getLayoutByName("narrow"));
    });

    it("switches layout when layoutName changes", async () => {
        const { view, rerender } = await renderView("wide");
        expect(view.getLayoutName()).toBe("wide");
        await rerender("narrow");
        expect(view.getLayoutName()).toBe("narrow");
    });

    it("keeps showing the layout whose child is replaced", async () => {
        const ref = createRef<Adw.MultiLayoutView>();

        const view = (name: string) => (
            <AdwMultiLayoutView ref={ref}>
                <AdwLayout name="wide">
                    <GtkLabel>Wide</GtkLabel>
                </AdwLayout>
                <AdwLayout name="narrow">
                    <GtkLabel key={name}>{name}</GtkLabel>
                </AdwLayout>
            </AdwMultiLayoutView>
        );

        const { rerender } = await render(view("First"));

        await act(() => {
            ref.current?.setLayoutName("narrow");
        });

        await rerender(view("Second"));
        expect(ref.current?.getLayoutName()).toBe("narrow");
        expect(screen.queryByText("First")).toBeNull();
        expect(screen.getByText("Second")).toBeRooted();
    });

    it("takes its layouts from the deprecated layouts prop", async () => {
        const ref = createRef<Adw.MultiLayoutView>();
        await render(<AdwMultiLayoutView ref={ref} layoutName="narrow" layouts={LAYOUTS} />);
        expect(ref.current?.getLayoutName()).toBe("narrow");
    });

    it("rejects a widget child outside a layout", async () => {
        await expect(
            render(
                <AdwMultiLayoutView layoutName="wide">
                    {LAYOUTS}
                    <GtkLabel>Loose</GtkLabel>
                </AdwMultiLayoutView>,
            ),
        ).rejects.toThrow();
    });

    it("keeps a popover child out of its layouts", async () => {
        const ref = createRef<Adw.MultiLayoutView>();
        const popover = createRef<Gtk.Popover>();

        await render(
            <AdwMultiLayoutView ref={ref} layoutName="wide">
                {LAYOUTS}
                <GtkPopover ref={popover} />
            </AdwMultiLayoutView>,
        );

        expect(popover.current?.getParent()).toBe(ref.current);
        expect(ref.current?.getLayoutName()).toBe("wide");
    });

    it("takes a slot child back out of the view when its prop is dropped", async () => {
        const ref = createRef<Adw.MultiLayoutView>();
        const sidebar = <GtkLabel>Side</GtkLabel>;

        const { rerender } = await render(
            <AdwMultiLayoutView ref={ref} layoutName="wide" sidebarSlot={sidebar}>
                {LAYOUTS}
            </AdwMultiLayoutView>,
        );

        expect(await screen.findByText("Side")).toBeRooted();

        await rerender(
            <AdwMultiLayoutView ref={ref} layoutName="wide">
                {LAYOUTS}
            </AdwMultiLayoutView>,
        );

        expect(screen.queryByText("Side")).toBeNull();

        await rerender(
            <AdwMultiLayoutView ref={ref} layoutName="wide" sidebarSlot={sidebar}>
                {LAYOUTS}
            </AdwMultiLayoutView>,
        );

        expect(screen.getByText("Side")).toBeRooted();

        await rerender(
            <AdwMultiLayoutView ref={ref} layoutName="wide" sidebarSlot={false}>
                {LAYOUTS}
            </AdwMultiLayoutView>,
        );

        expect(screen.queryByText("Side")).toBeNull();
    });

    it.each([
        ["its layout shows it", "wide", "wide"],
        ["another layout is shown", "mainOnly", "mainOnly"],
        ["the layout changes with it", "wide", "mainOnly"],
    ])("keeps a slot child away that is removed while %s", async (_when, before, after) => {
        const view = (layoutName: string, sidebar: ReactNode) => (
            <AdwMultiLayoutView layoutName={layoutName} sidebarSlot={sidebar} contentSlot={<GtkLabel>Main</GtkLabel>}>
                {LAYOUTS}
                <AdwLayout name="mainOnly">
                    <AdwLayoutSlot id="content" />
                </AdwLayout>
            </AdwMultiLayoutView>
        );

        const { rerender } = await render(view(before, <GtkLabel>Side</GtkLabel>));
        await rerender(view(after, null));
        await rerender(view("mainOnly", null));
        await rerender(view("narrow", null));
        expect(screen.queryByText("Side")).toBeNull();
        expect(screen.getByText("Main")).toBeRooted();
        await rerender(view("narrow", <GtkLabel>Side again</GtkLabel>));
        expect(screen.getByText("Side again")).toBeRooted();
    });
});

describe("render - SizeGroup widgets", () => {
    it("replaces equally configured widget instances in a group", async () => {
        const first = createRef<Gtk.Label>();
        const second = createRef<Gtk.Label>();
        const group = createRef<Gtk.SizeGroup>();

        const view = (widgets: Gtk.Widget[]): ReactElement => (
            <GtkBox>
                <GtkSizeGroup ref={group} widgets={widgets} />
                <GtkLabel ref={first} label="Same" />
                <GtkLabel ref={second} label="Same" />
            </GtkBox>
        );

        const { rerender } = await render(view([]));
        const firstWidget = first.current;
        const secondWidget = second.current;

        if (firstWidget === null || secondWidget === null) {
            throw new Error("Labels did not mount");
        }

        for (const widget of [firstWidget, firstWidget, secondWidget]) {
            await rerender(view([widget]));
            expect(group.current?.getWidgets()).toHaveLength(1);
            expect(group.current?.getWidgets()[0]).toBe(widget);
        }

        await rerender(view([]));
        expect(group.current?.getWidgets()).toEqual([]);
    });

    it("stretches every member to the widest member's natural size", async () => {
        await expectGroupOfTwoIsWide();
    });

    it("stops sharing size with a widget once it leaves the group", async () => {
        const { rerender } = await expectGroupOfTwoIsWide();
        await rerender(<GroupedLabels count={1} mode={Gtk.SizeGroupMode.HORIZONTAL} />);
        expect(naturalWidth(screen.getByText("A"))).toBe(NARROW_WIDTH);
    });

    it("clears membership when the group empties", async () => {
        const { rerender } = await expectGroupOfTwoIsWide();
        await rerender(<GroupedLabels count={0} mode={Gtk.SizeGroupMode.HORIZONTAL} />);
        await rerender(<GroupedLabels count={1} mode={Gtk.SizeGroupMode.HORIZONTAL} />);
        expect(naturalWidth(screen.getByText("A"))).toBe(NARROW_WIDTH);
    });

    it("groups widgets living in separate containers", async () => {
        await expectGroupedWide(<FramedLabels />);
        expect(screen.getByLabelText(/Frame A/)).toContainOneByText("A");
        expect(screen.getByLabelText(/Frame B/)).toContainOneByText("B");
    });
});

describe("render - SizeGroup mode", () => {
    it("applies and updates the mode prop", async () => {
        const { rerender } = await render(<SizedLabels mode={Gtk.SizeGroupMode.HORIZONTAL} />);
        expect(naturalWidth(screen.getByText("A"))).toBe(WIDE_WIDTH);
        expect(naturalHeight(screen.getByText("A"))).toBe(TALL_HEIGHT);
        expect(naturalHeight(screen.getByText("B"))).not.toBe(naturalHeight(screen.getByText("A")));
        await rerender(<SizedLabels mode={Gtk.SizeGroupMode.BOTH} />);
        expect(naturalHeight(screen.getByText("A"))).toBe(TALL_HEIGHT);
        expect(naturalHeight(screen.getByText("B"))).toBe(TALL_HEIGHT);
    });
});
