/// <reference types="@gtkx/react/env" />
import type { ReactNode, Ref } from "react";
import { animated, SpringValue } from "@gtkx/animated";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkFixed,
    GtkFixedLayoutChild,
    GtkLabel,
    GtkPaned,
    GtkProgressBar,
    GtkSpinButton,
    GtkToggleButton,
} from "@gtkx/jsx/gtk";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { createRef, useLayoutEffect, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { future } from "virtual:gtkx-config";

type FadingProps = { ref?: Ref<Gtk.Label | null>; opacity?: number };
type StatusProps = { status: string; content: ReactNode };
type Rerender = { run: (() => void) | null };

const ANIMATED = { areAnimationsEnabled: true };
const RUN = { duration: 1500 };
const SETTLE = { timeout: 5000 };
const AnimatedAdjustment = animated(GtkAdjustment);
const AnimatedButton = animated(GtkButton);
const AnimatedFixedLayoutChild = animated(GtkFixedLayoutChild);
const AnimatedLabel = animated(GtkLabel);
const AnimatedPaned = animated(GtkPaned);
const AnimatedProgressBar = animated(GtkProgressBar);
const AnimatedSpinButton = animated(GtkSpinButton);
const AnimatedToggleButton = animated(GtkToggleButton);
const AnimatedCounting = animated(Counting);
const AnimatedInverted = animated(Inverted);
const AnimatedReading = animated(Reading);
const rerenderInner: Rerender = { run: null };

const translate = (x: number): Gsk.Transform | null => Gsk.Transform.new().translate(new Graphene.Point({ x, y: 0 }));

const useInnerCount = (): number => {
    const [count, setCount] = useState(0);

    useLayoutEffect(() => {
        rerenderInner.run = () => {
            setCount((current) => current + 1);
        };
    }, []);

    return count;
};

function Counting({ ref, opacity }: FadingProps): ReactNode {
    return <GtkLabel ref={ref} name="counting" opacity={opacity} label={String(useInnerCount())} />;
}

function Inverted({ ref, opacity = 0 }: FadingProps): ReactNode {
    return <GtkLabel ref={ref} name="inverted" opacity={1 - opacity} label="inverted" />;
}

function Reading({ value }: { value: number }): ReactNode {
    return <GtkLabel name="reading" label={String(value)} />;
}

const Swapping = (): ReactNode => {
    const count = useInnerCount();

    return <GtkLabel key={count} name="swapping" />;
};

const Starting = ({ value }: { value: SpringValue<number> }): ReactNode => {
    useLayoutEffect(() => {
        value.set(40);
    }, [value]);

    return null;
};

/** Shows `status` beside `content`, which a render with another status leaves alone. */
const Status = ({ status, content }: StatusProps): ReactNode => (
    <GtkBox>
        <GtkLabel label={status} />
        {content}
    </GtkBox>
);

const Moving = ({ value }: { value: SpringValue<number> }): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <AnimatedPaned
            name="paned"
            widthRequest={600}
            position={value}
            startChild={<GtkLabel />}
            endChild={<GtkLabel />}
        />
        <AnimatedSpinButton
            name="spin"
            adjustment={<GtkAdjustment lower={0} upper={1000} stepIncrement={1} />}
            value={value.to(Math.round)}
        />
        <AnimatedLabel
            name="label"
            label={value.to((current) => current.toFixed(0))}
            cssClasses={value.to((current) => (current > 200 ? ["far"] : ["near"]))}
        />
    </GtkBox>
);

const readMoving = (): number[] => [
    screen.getByName("paned", { as: Gtk.Paned }).getPosition(),
    screen.getByName("spin", { as: Gtk.SpinButton }).getValue(),
    Number(screen.getByName("label", { as: Gtk.Label }).getLabel()),
];

/** Collects every value that the widgets of {@link Moving} report from now on, with the class of the label as a number. */
const recordMoving = (): Record<"positions" | "values" | "texts" | "classes", number[]> => {
    const paned = screen.getByName("paned", { as: Gtk.Paned });
    const spin = screen.getByName("spin", { as: Gtk.SpinButton });
    const label = screen.getByName("label", { as: Gtk.Label });
    const written = { positions: [100], values: [100], texts: [100], classes: [0] };

    paned.connect("notify::position", () => {
        written.positions.push(paned.getPosition());
    });
    spin.connect("value-changed", () => {
        written.values.push(spin.getValue());
    });
    label.connect("notify::label", () => {
        written.texts.push(Number(label.getLabel()));
    });
    label.connect("notify::css-classes", () => {
        written.classes.push(label.hasCssClass("near") ? 0 : 1);
    });

    return written;
};

const rerunInner = (): PromiseLike<void> =>
    act(() => {
        rerenderInner.run?.();
    });

describe("animated - commits elsewhere", () => {
    it("keeps the values a spring reached", async () => {
        const value = new SpringValue(100);
        const content = <Moving value={value} />;
        const { rerender } = await render(<Status status="Saving" content={content} />);
        value.set(300);

        await waitFor(() => {
            expect(readMoving()).toEqual([300, 300, 300]);
        });

        await rerender(<Status status="Saved" content={content} />);
        expect(readMoving()).toEqual([300, 300, 300]);
        expect(screen.getByName("label")).toHaveClass("far");
        expect(screen.getByName("label")).not.toHaveClass("near");
    });

    it("never takes back the values of a spring that runs", async () => {
        const value = new SpringValue(100);
        const content = <Moving value={value} />;
        const { rerender } = await render(<Status status="0" content={content} />, ANIMATED);
        const written = recordMoving();
        void value.start({ to: 300, config: RUN });

        for (const status of ["1", "2", "3"]) {
            const count = written.positions.length;

            await waitFor(() => {
                expect(written.positions.length).toBeGreaterThan(count + 2);
            }, SETTLE);

            await rerender(<Status status={status} content={content} />);
        }

        await waitFor(() => {
            expect(readMoving()).toEqual([300, 300, 300]);
        }, SETTLE);

        for (const values of Object.values(written)) {
            expect(values).toEqual(values.toSorted((a, b) => a - b));
        }
    });

    it("keeps the values when the component around the element renders itself again", async () => {
        const opacity = new SpringValue(0);
        await render(<AnimatedCounting opacity={opacity} />);
        opacity.set(1);
        const label = screen.getByName("counting", { as: Gtk.Label });

        await waitFor(() => {
            expect(label.getOpacity()).toBe(1);
        });

        await rerunInner();
        expect(label.getLabel()).toBe("1");
        expect(label.getOpacity()).toBe(1);
    });

    it("gives the values to the layout child of a widget that replaces another", async () => {
        const x = new SpringValue(0);
        const fixedRef = createRef<Gtk.Fixed>();
        await render(
            <GtkFixed ref={fixedRef}>
                <AnimatedFixedLayoutChild transform={x.to(translate)}>
                    <Swapping />
                </AnimatedFixedLayoutChild>
            </GtkFixed>,
        );
        const first = screen.getByName("swapping");
        x.set(60);

        await waitFor(() => {
            expect(fixedRef.current?.getChildPosition(first)).toEqual([60, 0]);
        });

        await rerunInner();
        const second = screen.getByName("swapping");
        expect(second).not.toBe(first);

        await waitFor(() => {
            expect(fixedRef.current?.getChildPosition(second)).toEqual([60, 0]);
        });
    });
});

describe("animated - changes made by the user", () => {
    const mountScrolled = async (): Promise<{
        adjustment: Gtk.Adjustment;
        rerender: (step: number) => Promise<void>;
    }> => {
        const value = new SpringValue(0);
        const ref = createRef<Gtk.Adjustment>();
        const getElement = (step: number): ReactNode => (
            <GtkSpinButton
                adjustment={<AnimatedAdjustment ref={ref} lower={0} upper={1000} stepIncrement={step} value={value} />}
            />
        );
        const { rerender } = await render(getElement(1));
        value.set(500);

        await waitFor(() => {
            expect(ref.current?.getValue()).toBe(500);
        });

        if (ref.current === null) {
            throw new Error("the adjustment is not mounted");
        }

        return {
            adjustment: ref.current,
            rerender: async (step) => {
                await rerender(getElement(step));
            },
        };
    };

    it.runIf(future.v3ControlledRestore)("return to the value the spring reached", async () => {
        const { adjustment } = await mountScrolled();

        await act(() => {
            adjustment.setValue(510);
        });

        expect(adjustment.getValue()).toBe(500);
    });

    it.skipIf(future.v3ControlledRestore)("stay when the component renders again", async () => {
        const { adjustment, rerender } = await mountScrolled();

        await act(() => {
            adjustment.setValue(510);
        });

        await rerender(2);
        expect(adjustment.getStepIncrement()).toBe(2);
        expect(adjustment.getValue()).toBe(510);
    });
});

describe("animated - accessible props", () => {
    it("keeps the props that GTK replaces when a value changes", async () => {
        const count = new SpringValue(0);
        await render(
            <GtkBox>
                <AnimatedLabel label={count.to(String)} accessibleLabel="7 overdue cards" />
                <AnimatedLabel accessibleLabel="8 cards in total">{count.to((value) => value + 1)}</AnimatedLabel>
                <AnimatedProgressBar fraction={count.to((value) => value / 10)} accessibleValueText="7 of 10 cards" />
            </GtkBox>,
        );
        count.set(7);
        const bar = screen.getByRole(Gtk.AccessibleRole.PROGRESS_BAR);

        await waitFor(() => {
            expect(bar).toHaveProperty("fraction", 0.7);
        });

        expect(screen.getByText("7")).toHaveAccessibleName("7 overdue cards");
        expect(screen.getByText("8")).toHaveAccessibleName("8 cards in total");
        expect(bar).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "7 of 10 cards");
    });

    it("writes no accessible attribute when a spring moves a prop that changes none", async () => {
        const shown = new SpringValue(1);
        await render(<AnimatedButton name="card" opacity={shown} accessibleLabel="Card" accessibleDescription="Due" />);
        const card = screen.getByName("card");
        const update = vi.spyOn(Gtk.Widget.prototype, "updateProperty");
        onTestFinished(() => {
            update.mockRestore();
        });
        shown.set(0);

        await waitFor(() => {
            expect(card).toHaveObjectProperty("opacity", 0);
        });

        expect(update).not.toHaveBeenCalled();
        expect(card).toHaveAccessibleName("Card");
    });
});

describe("animated - CSS classes", () => {
    it("replaces only the classes the spring gave", async () => {
        const turn = new SpringValue(0);
        const getCard = (label: string): ReactNode => (
            <AnimatedButton
                name="card"
                label={label}
                style={{ color: "red" }}
                cssClasses={turn.to((value) => (value > 0.5 ? ["front"] : ["back"]))}
            />
        );
        const { rerender } = await render(getCard("Card"));
        const card = screen.getByName("card");
        const others = card.getCssClasses().filter((name) => name !== "back");
        expect(others).toContain("text-button");
        turn.set(1);

        await waitFor(() => {
            expect(card).toHaveClass("front");
        });

        expect(new Set(card.getCssClasses())).toEqual(new Set([...others, "front"]));
        await rerender(getCard("Renamed"));
        expect(new Set(card.getCssClasses())).toEqual(new Set([...others, "front"]));
    });
});

describe("animated - values React also renders", () => {
    it("returns to a value rendered before the spring moved", async () => {
        const count = new SpringValue(0);
        const getLabel = (unit: string): ReactNode => (
            <AnimatedLabel name="count">
                {count.to(String)} {unit}
            </AnimatedLabel>
        );
        const { rerender } = await render(getLabel("items"));
        const label = screen.getByName("count", { as: Gtk.Label });
        count.set(7);

        await waitFor(() => {
            expect(label.getLabel()).toBe("7 items");
        });

        count.set(0);
        await rerender(getLabel("items"));
        expect(label.getLabel()).toBe("0 items");
        count.set(7);

        await waitFor(() => {
            expect(label.getLabel()).toBe("7 items");
        });

        count.set(0);
        await rerender(getLabel("cards"));
        expect(label.getLabel()).toBe("0 cards");
    });

    it("renders a value set by a layout effect of the commit that mounts the component", async () => {
        const value = new SpringValue(0);
        await render(
            <GtkBox>
                <Starting value={value} />
                <AnimatedReading value={value} />
            </GtkBox>,
        );
        expect(screen.getByName("reading", { as: Gtk.Label }).getLabel()).toBe("40");
    });

    it("renders a component that gives the element another value of the same name", async () => {
        const opacity = new SpringValue(0);
        await render(<AnimatedInverted opacity={opacity} />);
        const label = screen.getByName("inverted");
        opacity.set(0.75);

        await waitFor(() => {
            expect(label.getOpacity()).toBeCloseTo(0.25, 2);
        });
    });

    it("moves a grouped button", async () => {
        const step = new SpringValue(0);
        const first = createRef<Gtk.ToggleButton>();
        const second = createRef<Gtk.ToggleButton>();
        await render(
            <GtkBox>
                <AnimatedToggleButton ref={first} active={step.to((value) => value < 1)} />
                <AnimatedToggleButton ref={second} group={first.current} active={step.to((value) => value >= 1)} />
            </GtkBox>,
        );
        step.set(1);

        await waitFor(() => {
            expect(second.current?.getActive()).toBe(true);
        });

        expect(first.current?.getActive()).toBe(false);
    });
});
