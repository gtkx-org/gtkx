import type { ComponentProps, ReactNode, Ref, RefObject } from "react";
import {
    animated,
    type AnimatedElementMap,
    type AnimatedProps,
    config,
    type FluidValue,
    Globals,
    SpringValue,
    to,
    useSpring,
} from "@gtkx/animated";
import { ParamFlags, paramSpecDouble } from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    type GtkButtonProps,
    type GtkCallbackActionProps,
    GtkCustomLayout,
    GtkDropDown,
    GtkFixed,
    GtkFixedLayoutChild,
    type GtkKeyvalTriggerProps,
    GtkLabel,
    GtkSpinButton,
    GtkStringList,
    type GtkStringListProps,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, screen, waitFor } from "@gtkx/testing";
import { createRef, useEffect } from "react";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import { paintedAfter } from "./helpers/painted-after.js";

type OpacityProps = { labelRef: RefObject<Gtk.Label | null>; to: number; duration?: number };
type SwitchProps = { labelRef: RefObject<Gtk.Label | null>; mode: "first" | "second" | "static" };
type ForwardingProps = { ref?: Ref<Gtk.Label | null>; opacity?: number; renders: number[] };
type OpaqueProps = { opacity?: number; renders: number[] };
type ForwardingTextProps = { ref?: Ref<Gtk.Label | null>; children?: ReactNode; renders: number[] };

type PulseProps = {
    labelRef: RefObject<Gtk.Label | null>;
    loop?: object;
    onRest?: () => void;
    onSpring?: (opacity: SpringValue<number>) => void;
};

type PanelProps = { meterRef: RefObject<Meter | null>; level: number; width?: number; title?: string };
type Writes = { level: number[]; peak: number[] };
type Meter = InstanceType<typeof Meter>;

const ANIMATED = { areAnimationsEnabled: true };
const SLOW = { duration: 400 };
const LONG = { duration: 1500 };
const SETTLE = { timeout: 3000 };
const NARROW = 100;
const WIDE = 200;

const translate = (x: number): Gsk.Transform | null => Gsk.Transform.new().translate(new Graphene.Point({ x, y: 0 }));

const Fade = ({ labelRef, to, duration = SLOW.duration }: OpacityProps): ReactNode => {
    const styles = useSpring({ from: { opacity: 0 }, to: { opacity: to }, config: { duration } });

    return <AnimatedLabel ref={labelRef} opacity={styles.opacity} label="fade" />;
};

const Pulse = ({ labelRef, loop = { reverse: true }, onRest, onSpring }: PulseProps): ReactNode => {
    const styles = useSpring({
        from: { opacity: 0.2 },
        to: { opacity: 1 },
        loop,
        onRest,
        config: { duration: 100 },
    });

    useEffect(() => {
        onSpring?.(styles.opacity);
    }, [onSpring, styles.opacity]);

    return <AnimatedLabel ref={labelRef} opacity={styles.opacity} label="pulse" />;
};

const Switching = ({ labelRef, mode }: SwitchProps): ReactNode => {
    const first = useSpring({ from: { opacity: 0 }, to: { opacity: 1 }, config: LONG });
    const second = useSpring({ from: { opacity: 0.5 }, to: { opacity: 0.5 } });
    const springs = { first: first.opacity, second: second.opacity, static: 0 };

    return <AnimatedLabel ref={labelRef} opacity={springs[mode]} label="switching" />;
};

const Unpinned = ({ fixedRef }: { fixedRef: RefObject<Gtk.Fixed | null> }): ReactNode => {
    const { x } = useSpring({ from: { x: 30 }, to: { x: 0 }, config: SLOW });

    return (
        <GtkFixed ref={fixedRef}>
            <AnimatedFixedLayoutChild transform={x.to((current) => (current === 0 ? null : translate(current)))}>
                <GtkLabel>unpinned</GtkLabel>
            </AnimatedFixedLayoutChild>
        </GtkFixed>
    );
};

const Truncated = ({ boxRef }: { boxRef: RefObject<Gtk.Box | null> }): ReactNode => {
    const { value } = useSpring({ from: { value: 12.7 }, to: { value: 12.7 } });

    return <AnimatedBox ref={boxRef} marginStart={value} />;
};

const FadeCustom = ({ renders, isForwarding }: { renders: number[]; isForwarding: boolean }): ReactNode => {
    const styles = useSpring({ from: { opacity: 0 }, to: { opacity: 1 }, config: LONG });

    return isForwarding ? (
        <AnimatedForwarding opacity={styles.opacity} renders={renders} />
    ) : (
        <AnimatedOpaque opacity={styles.opacity} renders={renders} />
    );
};

const Counter = ({ labelRef }: { labelRef: RefObject<Gtk.Label | null> }): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 100 }, config: SLOW });

    return <AnimatedLabel ref={labelRef} label={value.to((current) => `${Math.round(current).toFixed(0)}%`)} />;
};

const TextCounter = (): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 50 }, config: SLOW });

    return <AnimatedLabel>{value.to((current) => Math.round(current).toFixed(0))}</AnimatedLabel>;
};

const MixedText = (): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 7 }, config: SLOW });

    return (
        <AnimatedLabel>
            {value.to((current) => Math.round(current).toFixed(0))}
            {" items"}
        </AnimatedLabel>
    );
};

const PlaceholderText = ({ renders }: { renders: number[] }): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 7 }, config: SLOW });

    return (
        <AnimatedForwardingText renders={renders}>
            {[false, undefined, value.to((current) => Math.round(current).toFixed(0)), null, 1n, " items"]}
        </AnimatedForwardingText>
    );
};

const WholeMargins = ({ boxRef, seen }: { boxRef: RefObject<Gtk.Box | null>; seen: number[] }): ReactNode => {
    const styles = useSpring({
        from: { marginStart: 0 },
        to: { marginStart: 40 },
        config: SLOW,
        onChange: () => {
            seen.push(boxRef.current?.marginStart ?? -1);
        },
    });

    return <AnimatedBox ref={boxRef} marginStart={styles.marginStart} />;
};

const Wobbly = ({ labelRef, to }: OpacityProps): ReactNode => {
    const styles = useSpring({
        from: { opacity: 1 - to, marginStart: 40 * (1 - to) },
        to: { opacity: to, marginStart: 40 * to },
        config: config.wobbly,
    });

    return <AnimatedLabel ref={labelRef} opacity={styles.opacity} marginStart={styles.marginStart} label="wobbly" />;
};

const NestedText = (): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 3 }, config: SLOW });

    return (
        <AnimatedLabel>
            {[value.to((current) => Math.round(current).toFixed(0)), " of "]}
            {["3", " done"]}
        </AnimatedLabel>
    );
};

const Controlled = ({ onValueChanged }: { onValueChanged: () => void }): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 50 }, config: SLOW });

    return (
        <AnimatedSpinButton
            adjustment={<AnimatedAdjustment lower={0} upper={100} stepIncrement={1} />}
            value={value}
            onValueChanged={onValueChanged}
        />
    );
};

const Margins = ({ boxRef }: { boxRef: RefObject<Gtk.Box | null> }): ReactNode => {
    const styles = useSpring({
        from: { marginStart: 0, marginTop: 0 },
        to: { marginStart: 40, marginTop: 8 },
        config: SLOW,
    });

    return <AnimatedBox ref={boxRef} marginStart={styles.marginStart} marginTop={styles.marginTop} />;
};

const Slide = ({ fixedRef }: { fixedRef: RefObject<Gtk.Fixed | null> }): ReactNode => {
    const { x } = useSpring({ from: { x: 0 }, to: { x: 60 }, config: SLOW });

    return (
        <GtkFixed ref={fixedRef}>
            <AnimatedFixedLayoutChild transform={x.to(translate)}>
                <GtkLabel>slide</GtkLabel>
            </AnimatedFixedLayoutChild>
        </GtkFixed>
    );
};

const Panel = ({ meterRef, level, width = NARROW, title = "panel" }: PanelProps): ReactNode => {
    const springs = useSpring({ level, peak: 0.8, width, config: LONG });

    return (
        <AnimatedMeter
            ref={meterRef}
            level={springs.level}
            peak={springs.peak}
            style={springs.width.to((current) => ({ minWidth: current }))}
            tooltipText={title}
        />
    );
};

const Progress = (): ReactNode => {
    const { value } = useSpring({ from: { value: 0 }, to: { value: 100 }, config: SLOW });

    return <AnimatedButton accessibleLabel={value.to((current) => `Progress ${Math.round(current).toFixed(0)}`)} />;
};

function Forwarding({ ref, opacity, renders }: ForwardingProps): ReactNode {
    renders.push(opacity ?? -1);

    return <GtkLabel ref={ref} opacity={opacity} label="forwarding" />;
}

function Reading({ value }: { value: number }): ReactNode {
    return <GtkLabel name="reading" label={String(value)} />;
}

function Appearing({ value, onRealize }: { value: number; onRealize: () => void }): ReactNode {
    return value > 0 && <GtkLabel onRealize={onRealize} />;
}

function Opaque({ opacity, renders }: OpaqueProps): ReactNode {
    renders.push(opacity ?? -1);

    return <GtkLabel opacity={opacity} label="opaque" />;
}

function ForwardingText({ ref, children, renders }: ForwardingTextProps): ReactNode {
    renders.push(1);

    return <GtkLabel ref={ref}>{children}</GtkLabel>;
}

const defaultSettings = (): Gtk.Settings => {
    const settings = Gtk.Settings.getDefault();

    if (settings === null) {
        throw new Error("the default display has no Gtk.Settings");
    }

    return settings;
};

const recordWrites = ({ current: meter }: RefObject<Meter | null>): Writes => {
    const writes: Writes = { level: [], peak: [] };

    if (meter === null) {
        throw new Error("the meter is not mounted");
    }

    meter.connect("notify::level", () => {
        writes.level.push(meter.level);
    });

    meter.connect("notify::peak", () => {
        writes.peak.push(meter.peak);
    });

    return writes;
};

const expectLastWrite = (written: number[], value: number): Promise<void> =>
    waitFor(() => {
        expect(written.at(-1)).toBe(value);
    }, SETTLE);

const expectOpacity = (label: Gtk.Label | null, opacity: number): Promise<void> =>
    waitFor(() => {
        expect(label?.getOpacity()).toBeCloseTo(opacity, 2);
    }, SETTLE);

const expectInFlight = (label: Gtk.Label | null): Promise<void> =>
    waitFor(() => {
        const opacity = label?.getOpacity() ?? 0;
        expect(opacity).toBeGreaterThan(0);
        expect(opacity).toBeLessThan(1);
    });

class MeterBase extends Gtk.Widget {
    declare private storedLevel: number | undefined;
    declare private storedPeak: number | undefined;

    get level(): number {
        return this.storedLevel ?? 0;
    }

    set level(value: number) {
        this.storedLevel = value;
        this.notify("level");
    }

    get peak(): number {
        return this.storedPeak ?? 0;
    }

    set peak(value: number) {
        this.storedPeak = value;
        this.notify("peak");
    }
}

const Meter = registerClass(MeterBase, {
    typeName: "AnimatedTestMeter",
    properties: {
        level: paramSpecDouble("level", null, null, 0, 1, 0, ParamFlags.READWRITE),
        peak: paramSpecDouble("peak", null, null, 0, 1, 0, ParamFlags.READWRITE),
    },
});

const AnimatedAdjustment = animated(GtkAdjustment);
const AnimatedBox = animated(GtkBox);
const AnimatedButton = animated(GtkButton);
const AnimatedCustomLayout = animated(GtkCustomLayout);
const AnimatedFixedLayoutChild = animated(GtkFixedLayoutChild);
const AnimatedLabel: AnimatedElementMap["GtkLabel"] = animated(GtkLabel);
const AnimatedSpinButton = animated(GtkSpinButton);
const AnimatedStringList = animated(GtkStringList);
const AnimatedForwarding = animated(Forwarding);
const AnimatedOpaque = animated(Opaque);
const AnimatedReading = animated(Reading);
const AnimatedAppearing = animated(Appearing);
const AnimatedForwardingText = animated(ForwardingText);

const AnimatedMeter = animated(
    createElementComponent<GtkWidgetProps<Meter> & { level?: number; peak?: number }>("AnimatedTestMeter", Meter),
);

describe("animated - spring values on widgets", () => {
    it("jumps to the target when desktop animations are disabled", async () => {
        const labelRef = createRef<Gtk.Label>();
        await render(<Fade labelRef={labelRef} to={1} duration={10000} />);

        await waitFor(() => {
            expect(labelRef.current).toHaveObjectProperty("opacity", 1);
        });
    });

    it("settles a looping spring at its target when desktop animations are disabled", async () => {
        const labelRef = createRef<Gtk.Label>();
        await render(<Pulse labelRef={labelRef} />);
        await expectOpacity(labelRef.current, 1);
    });

    it("ends a running loop when desktop animations are turned off", async () => {
        const labelRef = createRef<Gtk.Label>();
        const springs: { opacity?: SpringValue<number> } = {};

        await render(
            <Pulse
                labelRef={labelRef}
                onSpring={(opacity) => {
                    springs.opacity = opacity;
                }}
            />,
            ANIMATED,
        );

        await expectInFlight(labelRef.current);
        defaultSettings().gtkEnableAnimations = false;

        await waitFor(() => {
            expect(springs.opacity?.idle).toBe(true);
        }, SETTLE);
    });

    it("ends a loop that restarts itself through its own loop override when animations are turned off", async () => {
        const labelRef = createRef<Gtk.Label>();
        const springs: { opacity?: SpringValue<number> } = {};
        let passes = 0;

        await render(
            <Pulse
                labelRef={labelRef}
                loop={{ reset: true, loop: true }}
                onRest={() => {
                    passes += 1;
                }}
                onSpring={(opacity) => {
                    springs.opacity = opacity;
                }}
            />,
            ANIMATED,
        );

        await waitFor(() => {
            expect(passes).toBeGreaterThan(1);
        }, SETTLE);

        defaultSettings().gtkEnableAnimations = false;

        await waitFor(() => {
            expect(springs.opacity?.idle).toBe(true);
        }, SETTLE);
    });

    it("keeps an application's skipAnimation while only reduced motion changes", async () => {
        const labelRef = createRef<Gtk.Label>();
        const settings = defaultSettings();
        const { rerender } = await render(<Fade labelRef={labelRef} to={0} />, ANIMATED);

        onTestFinished(() => {
            settings.gtkInterfaceReducedMotion = Gtk.ReducedMotion.NO_PREFERENCE;
            Globals.assign({ skipAnimation: false });
        });

        Globals.assign({ skipAnimation: true });
        settings.gtkInterfaceReducedMotion = Gtk.ReducedMotion.REDUCE;
        settings.gtkInterfaceReducedMotion = Gtk.ReducedMotion.NO_PREFERENCE;
        await rerender(<Fade labelRef={labelRef} to={1} duration={10000} />);
        await expectOpacity(labelRef.current, 1);
    });

    it("drives a widget property through its frames to the target", async () => {
        const labelRef = createRef<Gtk.Label>();
        await render(<Fade labelRef={labelRef} to={1} duration={LONG.duration} />, ANIMATED);
        await expectInFlight(labelRef.current);
        await expectOpacity(labelRef.current, 1);
    });

    it("writes frames onto the widget without re-rendering a ref-forwarding component", async () => {
        const renders: number[] = [];
        await render(<FadeCustom renders={renders} isForwarding />, ANIMATED);
        const label = screen.getByText("forwarding");
        await expectInFlight(label as Gtk.Label);
        await expectOpacity(label as Gtk.Label, 1);
        expect(renders).toEqual([0]);
    });

    it("re-renders a component that keeps its ref to itself until the value settles", async () => {
        const renders: number[] = [];
        await render(<FadeCustom renders={renders} isForwarding={false} />, ANIMATED);
        const label = screen.getByText("opaque");
        await expectOpacity(label as Gtk.Label, 1);

        await waitFor(() => {
            expect(renders.at(-1)).toBe(1);
        });

        expect(renders.length).toBeGreaterThan(1);
    });
});

describe("animated - frames", () => {
    it("paints components that re-render in the frame that computes their value", async () => {
        const x = new SpringValue(0);

        await render(
            <GtkBox>
                <AnimatedLabel name="reading" label={x.to(String)} />
                <AnimatedReading value={x} />
                <AnimatedReading value={x} />
            </GtkBox>,
            ANIMATED,
        );

        const labels = screen.getAllByName("reading", { as: Gtk.Label });

        const painted = await paintedAfter(
            labels[0] as Gtk.Label,
            () => {
                x.set(40);
            },
            () => labels.map((label) => label.getLabel()),
        );

        expect(painted).toEqual(["40", "40", "40"]);
    });

    it("leaves an error uncaught that a handler of a re-rendered component throws", async () => {
        const x = new SpringValue(0);
        const failure = new Error("the handler failed");
        const onUncaught = vi.fn<(error: unknown) => void>();
        process.setUncaughtExceptionCaptureCallback(onUncaught);

        onTestFinished(() => {
            process.setUncaughtExceptionCaptureCallback(null);
        });

        await render(
            <GtkBox>
                <AnimatedAppearing
                    value={x}
                    onRealize={() => {
                        throw failure;
                    }}
                />
            </GtkBox>,
            ANIMATED,
        );

        x.set(1);

        await waitFor(() => {
            expect(onUncaught).toHaveBeenCalledExactlyOnceWith(failure);
        });
    });
});

describe("animated - spring values across rerenders", () => {
    it("follows a new target after a rerender", async () => {
        const labelRef = createRef<Gtk.Label>();
        const { rerender } = await render(<Fade labelRef={labelRef} to={1} />, ANIMATED);
        await expectOpacity(labelRef.current, 1);
        await rerender(<Fade labelRef={labelRef} to={0.25} />);
        await expectOpacity(labelRef.current, 0.25);
    });

    it("takes a static value and a different spring that replace a running one", async () => {
        const labelRef = createRef<Gtk.Label>();
        const { rerender } = await render(<Switching labelRef={labelRef} mode="first" />, ANIMATED);
        await expectInFlight(labelRef.current);
        await rerender(<Switching labelRef={labelRef} mode="static" />);
        await expectOpacity(labelRef.current, 0);
        await rerender(<Switching labelRef={labelRef} mode="second" />);
        await expectOpacity(labelRef.current, 0.5);
    });
});

describe("animated - property writes", () => {
    it("writes no spring prop after a render that moves no spring", async () => {
        const meterRef = createRef<Meter>();
        const { rerender } = await render(<Panel meterRef={meterRef} level={0.5} title="a" />);
        const writes = recordWrites(meterRef);

        for (const title of ["b", "c", "d"]) {
            await rerender(<Panel meterRef={meterRef} level={0.5} title={title} />);
        }

        expect(meterRef.current?.getTooltipText()).toBe("d");
        expect(writes).toEqual({ level: [], peak: [] });
    });

    it("writes only the spring that moves on each frame, and its final value once", async () => {
        const meterRef = createRef<Meter>();
        const { rerender } = await render(<Panel meterRef={meterRef} level={0} />, ANIMATED);
        const writes = recordWrites(meterRef);
        await rerender(<Panel meterRef={meterRef} level={1} />);
        await expectLastWrite(writes.level, 1);
        expect(writes.peak).toEqual([]);
        expect(new Set(writes.level).size).toBe(writes.level.length);
    });

    it("ends a spring retargeted mid-flight and writes its final value once", async () => {
        const meterRef = createRef<Meter>();
        const { rerender } = await render(<Panel meterRef={meterRef} level={0} />, ANIMATED);
        const writes = recordWrites(meterRef);
        await rerender(<Panel meterRef={meterRef} level={1} />);

        await waitFor(() => {
            expect(writes.level.at(-1)).toBeGreaterThan(0.5);
        });

        await rerender(<Panel meterRef={meterRef} level={0.25} />);
        await expectLastWrite(writes.level, 0.25);
        expect(writes.level).not.toContain(1);
        expect(writes.level.filter((value) => value === 0.25)).toHaveLength(1);
        expect(writes.peak).toEqual([]);
    });

    it("writes no spring prop that holds still while a style animates", async () => {
        const meterRef = createRef<Meter>();
        const { rerender } = await render(<Panel meterRef={meterRef} level={0.5} />, ANIMATED);
        const writes = recordWrites(meterRef);
        await rerender(<Panel meterRef={meterRef} level={0.5} width={WIDE} />);

        await waitFor(() => {
            expect(meterRef.current?.measure(Gtk.Orientation.HORIZONTAL, -1)[0]).toBe(WIDE);
        }, SETTLE);

        expect(writes).toEqual({ level: [], peak: [] });
    });
});

describe("animated - interpolations and shorthands", () => {
    it("applies an interpolated label and text children", async () => {
        const labelRef = createRef<Gtk.Label>();
        await render(<Counter labelRef={labelRef} />, ANIMATED);

        await waitFor(() => {
            expect(labelRef.current).toHaveObjectProperty("label", "100%");
        });
    });

    it("animates a fluid text child", async () => {
        await render(<TextCounter />, ANIMATED);
        expect(await screen.findByText("50")).toBeVisible();
    });

    it("animates a fluid text child next to static text", async () => {
        await render(<MixedText />, ANIMATED);
        expect(await screen.findByText("7 items")).toBeVisible();
    });

    it("animates fluid text nested inside arrays of children", async () => {
        await render(<NestedText />, ANIMATED);
        expect(await screen.findByText("3 of 3 done")).toBeVisible();
    });

    it("writes React text placeholders without re-rendering a ref-forwarding component", async () => {
        const renders: number[] = [];
        await render(<PlaceholderText renders={renders} />, ANIMATED);
        expect(await screen.findByText("71 items")).toBeVisible();
        expect(renders).toEqual([1]);
    });

    it("animates several properties at once", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<Margins boxRef={boxRef} />, ANIMATED);

        await waitFor(() => {
            expect(boxRef.current).toHaveObjectProperty("marginStart", 40);
            expect(boxRef.current).toHaveObjectProperty("marginTop", 8);
        });
    });
});

describe("animated - transforms and wrappers", () => {
    it("moves a fixed child through an animated transform", async () => {
        const fixedRef = createRef<Gtk.Fixed>();
        await render(<Slide fixedRef={fixedRef} />, ANIMATED);
        const label = screen.getByText("slide");

        await waitFor(() => {
            expect(fixedRef.current?.getChildPosition(label)).toEqual([60, 0]);
        });
    });

    it("reuses one wrapper per component", () => {
        expect(animated(GtkLabel)).toBe(AnimatedLabel);
        expect(animated(Forwarding)).toBe(AnimatedForwarding);
        expect(AnimatedForwarding.displayName).toBe("Animated(Forwarding)");
    });

    it("accepts an interpolation that ends in a null transform", async () => {
        const fixedRef = createRef<Gtk.Fixed>();
        await render(<Unpinned fixedRef={fixedRef} />, ANIMATED);
        const label = screen.getByText("unpinned");

        await waitFor(() => {
            expect(fixedRef.current?.getChildTransform(label)).toBeNull();
        });

        expect(fixedRef.current?.getChildPosition(label)).toEqual([0, 0]);
    });
});

describe("animated - signal handlers", () => {
    it("does not echo animated writes through user-event handlers", async () => {
        let changeCount = 0;

        const onValueChanged = (): void => {
            changeCount += 1;
        };

        await render(<Controlled onValueChanged={onValueChanged} />, ANIMATED);

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON)).toHaveValue(50);
        });

        expect(changeCount).toBe(0);
    });

    it("does not echo animated text through property handlers", async () => {
        const count = new SpringValue(0);
        const onNotifyLabel = vi.fn();
        await render(<AnimatedLabel onNotifyLabel={onNotifyLabel}>{count.to(String)}</AnimatedLabel>);
        count.set(5);
        expect(await screen.findByText("5")).toBeVisible();
        expect(onNotifyLabel).not.toHaveBeenCalled();
    });
});

describe("animated - values the property cannot hold as written", () => {
    it("writes whole numbers to an integer property all along a spring", async () => {
        const boxRef = createRef<Gtk.Box>();
        const seen: number[] = [];
        await render(<WholeMargins boxRef={boxRef} seen={seen} />, ANIMATED);

        await waitFor(() => {
            expect(boxRef.current).toHaveObjectProperty("marginStart", 40);
        });

        const distinct = new Set(seen);
        expect(distinct.size).toBeGreaterThan(2);
        expect([...distinct].every((value) => Number.isSafeInteger(value))).toBe(true);
    });

    it("truncates toward zero the way JavaScript does", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<Truncated boxRef={boxRef} />, ANIMATED);

        await waitFor(() => {
            expect(boxRef.current).toHaveObjectProperty("marginStart", 12);
        });
    });

    it("clamps an overshooting spring to the range the property allows", async () => {
        const labelRef = createRef<Gtk.Label>();
        const { rerender } = await render(<Wobbly labelRef={labelRef} to={1} />, ANIMATED);
        await expectOpacity(labelRef.current, 1);
        await rerender(<Wobbly labelRef={labelRef} to={0} />);
        await expectOpacity(labelRef.current, 0);
        expect(labelRef.current).toHaveObjectProperty("marginStart", 0);
    });
});

describe("animated - props without a native setter", () => {
    it("falls back to rendering through React for accessible props", async () => {
        await render(<Progress />, ANIMATED);
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Progress 100" })).toBeVisible();
    });
});

describe("animated - generated prop contracts", () => {
    it("keeps construct-only props static while mutable props accept springs", async () => {
        type Strings = ComponentProps<typeof AnimatedStringList>["strings"];
        type NamedStrings = AnimatedProps<GtkStringListProps>["strings"];
        type InheritedCssName = AnimatedProps<GtkButtonProps>["cssName"];
        type Keyval = AnimatedProps<GtkKeyvalTriggerProps>["keyval"];
        type Opacity = ComponentProps<typeof AnimatedLabel>["opacity"];
        type ShortcutCallback = AnimatedProps<GtkCallbackActionProps>["callback"];
        const listRef = createRef<Gtk.StringList>();
        expectTypeOf<FluidValue<string[]>>().not.toExtend<Strings>();
        expectTypeOf<FluidValue<string[]>>().not.toExtend<NamedStrings>();
        expectTypeOf<FluidValue<string>>().not.toExtend<InheritedCssName>();
        expectTypeOf<FluidValue<number>>().not.toExtend<Keyval>();
        expectTypeOf<FluidValue<number>>().toExtend<Opacity>();
        expectTypeOf<FluidValue<Gtk.ShortcutFunc>>().toExtend<ShortcutCallback>();

        await render(
            <GtkDropDown model={<AnimatedStringList ref={listRef} strings={["First", "Second"]} />} />,
            ANIMATED,
        );

        expect(listRef.current?.getString(1)).toBe("Second");
    });
});

describe("animated - callbacks of a layout", () => {
    it("accepts springs for the callbacks and lays out the children with each new one", async () => {
        const allocateAt =
            (x: number): Gtk.CustomAllocateFunc =>
            (widget, width, height, baseline) => {
                widget.getFirstChild()?.allocate(width, height, baseline, translate(x));
            };

        const Sliding = (): ReactNode => {
            const { x } = useSpring({ from: { x: 0 }, to: { x: WIDE } });
            const layout = <AnimatedCustomLayout measure={() => [0, 0, -1, -1]} allocate={to([x], allocateAt)} />;

            return (
                <GtkBox layoutManager={layout}>
                    <GtkLabel label="moved" />
                </GtkBox>
            );
        };

        await render(<Sliding />, ANIMATED);
        const label = screen.getByText("moved");
        const box = label.getParent() as Gtk.Widget;

        await waitFor(() => {
            expect(label.computeBounds(box)[1].getX()).toBe(WIDE);
        }, SETTLE);
    });
});

describe("animated - error paths", () => {
    it("rejects a label that mixes an animated label prop with text children", async () => {
        await expect(render(<AnimatedLabel label="one">two</AnimatedLabel>)).rejects.toThrow();
    });
});
