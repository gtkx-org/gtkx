import type { ComponentProps, ReactNode, RefObject } from "react";
import { css, injectGlobal } from "@gtkx/css";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkFrame, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render, screen, waitFor } from "@gtkx/testing";
import { createRef, startTransition, Suspense, use, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

type LabelStyle = ComponentProps<typeof GtkLabel>["style"];

type PairProps = {
    plainRef: RefObject<Gtk.Label | null>;
    styledRef: RefObject<Gtk.Label | null>;
    style?: LabelStyle;
    classes?: string[] | null | undefined;
};

type Pair = {
    plain: Gtk.Label;
    styled: Gtk.Label;
    restyle: (style: LabelStyle, classes?: string[] | null) => Promise<void>;
};

const RED = [1, 0, 0];
const GREEN = [0, 1, 0];
const BLUE = [0, 0, 1];
const RED_CSS = "rgb(255, 0, 0)";
const GREEN_CSS = "rgb(0, 255, 0)";
const BLUE_CSS = "rgb(0, 0, 255)";
const NAMED_ALPHA = 0.4;
const WIDE = 200;
const ROWS = 300;
const SETTLE = { timeout: 20_000 };
const competing = css({ color: "rgb(0, 0, 255)" });

const Pair = ({ plainRef, styledRef, style, classes }: PairProps): ReactNode => (
    <GtkBox>
        <GtkLabel ref={plainRef}>plain</GtkLabel>
        <GtkLabel ref={styledRef} cssClasses={classes} style={style}>
            styled
        </GtkLabel>
    </GtkBox>
);

const LongList = (): ReactNode => {
    const [count, setCount] = useState(0);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton
                label="Show"
                onClicked={() => {
                    startTransition(() => {
                        setCount(ROWS);
                    });
                }}
            />
            <GtkScrolledWindow>
                <GtkBox name="list" orientation={Gtk.Orientation.VERTICAL}>
                    {Array.from({ length: count }, (_, index) => (
                        <GtkLabel key={index} label={`row ${index}`} style={{ minWidth: WIDE }} />
                    ))}
                </GtkBox>
            </GtkScrolledWindow>
        </GtkBox>
    );
};

const mounted = <T,>(widget: T | null): T => {
    if (widget === null) {
        throw new Error("expected the widget to be mounted");
    }

    return widget;
};

const getColor = (widget: Gtk.Widget | null): number[] => {
    const color = mounted(widget).getColor();

    return [color.red, color.green, color.blue];
};

const getAlpha = (widget: Gtk.Widget | null): number => mounted(widget).getColor().alpha;
const getMinWidth = (widget: Gtk.Widget | null): number => mounted(widget).measure(Gtk.Orientation.HORIZONTAL, -1)[0];

const renderPair = async (style: LabelStyle, classes?: string[] | null): Promise<Pair> => {
    const plainRef = createRef<Gtk.Label>();
    const styledRef = createRef<Gtk.Label>();

    const { rerender } = await render(
        <Pair plainRef={plainRef} styledRef={styledRef} style={style} classes={classes} />,
    );

    return {
        plain: mounted(plainRef.current),
        styled: mounted(styledRef.current),
        restyle: async (nextStyle, nextClasses) => {
            await rerender(<Pair plainRef={plainRef} styledRef={styledRef} style={nextStyle} classes={nextClasses} />);
        },
    };
};

describe("style prop", () => {
    it("paints a widget from a plain style object", async () => {
        const { styled } = await renderPair({ color: RED_CSS });
        expect(getColor(styled)).toEqual(RED);
    });

    it("repaints the same widget when the style changes on a rerender", async () => {
        const { styled, restyle } = await renderPair({ color: RED_CSS });
        expect(getColor(styled)).toEqual(RED);
        await restyle({ color: GREEN_CSS });
        expect(getColor(styled)).toEqual(GREEN);
    });

    it("appends pixels to a bare number", async () => {
        const { styled } = await renderPair({ minWidth: WIDE });
        expect(getMinWidth(styled)).toBeGreaterThanOrEqual(WIDE);
    });

    it("applies the per-side and font longhands GTK accepts", async () => {
        const { plain, styled } = await renderPair({
            borderLeftStyle: "solid",
            borderLeftWidth: WIDE,
            borderTopLeftRadius: 4,
            fontVariantNumeric: "tabular-nums",
        });

        expect(getMinWidth(styled)).toBeGreaterThanOrEqual(getMinWidth(plain) + WIDE);
    });

    it("resolves a GTK named color", async () => {
        const { plain, styled } = await renderPair({ color: "alpha(@theme_fg_color, 0.4)" });
        expect(getAlpha(styled)).toBeCloseTo(getAlpha(plain) * NAMED_ALPHA, 2);
    });

    it("preserves a font family whose name occurs on Object.prototype", async () => {
        const { styled } = await renderPair({ fontFamily: "constructor" });
        expect(styled.getPangoContext().getFontDescription()?.getFamily()).toBe("constructor");
    });

    it("nests a block under the selector its key derives", async () => {
        const { styled } = await renderPair({ color: RED_CSS, "&:hover": { color: GREEN_CSS } });
        expect(getColor(styled)).toEqual(RED);
        styled.setStateFlags(Gtk.StateFlags.PRELIGHT, false);
        expect(getColor(styled)).toEqual(GREEN);
    });

    it("sets a custom property that descendants read through var()", async () => {
        const ref = createRef<Gtk.Label>();
        const laneRef = createRef<Gtk.Box>();

        const Lane = ({ color }: { color: string }): ReactNode => (
            <GtkBox ref={laneRef} style={{ "--lane-color": color, "&:hover": { "--lane-color": BLUE_CSS } }}>
                <GtkLabel ref={ref} style={{ color: "var(--lane-color)" }}>
                    lane
                </GtkLabel>
            </GtkBox>
        );

        const { rerender } = await render(<Lane color={RED_CSS} />);
        expect(getColor(ref.current)).toEqual(RED);
        await rerender(<Lane color={GREEN_CSS} />);
        expect(getColor(ref.current)).toEqual(GREEN);
        mounted(laneRef.current).setStateFlags(Gtk.StateFlags.PRELIGHT, false);
        expect(getColor(ref.current)).toEqual(BLUE);
    });

    it("preserves valid selector text matching the named-color escape prefix", async () => {
        const className = "gtkx-named-color__theme_fg_color";
        const { styled } = await renderPair({ [`&.${className}`]: { color: GREEN_CSS } }, [className]);
        expect(getColor(styled)).toEqual(GREEN);
    });

    it("inserts a scoped rule after serializing the same styles globally", async () => {
        const styles = { ".gtkx-global-before-class &": { minWidth: 211 } };
        injectGlobal(styles);
        const className = css(styles);
        const ref = createRef<Gtk.Label>();

        await render(
            <GtkBox cssClasses={["gtkx-global-before-class"]}>
                <GtkLabel ref={ref} cssClasses={[className]}>
                    scoped
                </GtkLabel>
            </GtkBox>,
        );

        expect(getMinWidth(ref.current)).toBeGreaterThanOrEqual(211);
    });
});

describe("style prop reloads", () => {
    it("parses the rules of a changed style without those of every other styled widget", async () => {
        const first = createRef<Gtk.Label>();
        const LAST_WIDTH = 377;
        const CHANGED_WIDTH = 455;

        const Labels = ({ firstWidth }: { firstWidth: number }): ReactNode => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel ref={first} style={{ minWidth: firstWidth }}>
                    first
                </GtkLabel>
                {Array.from({ length: 300 }, (_, index) => (
                    <GtkLabel key={index} style={{ minWidth: index === 299 ? LAST_WIDTH : index + 2 }}>
                        {String(index)}
                    </GtkLabel>
                ))}
            </GtkBox>
        );

        const { rerender } = await render(<Labels firstWidth={1} />);
        const load = vi.spyOn(Gtk.CssProvider.prototype, "loadFromString");

        onTestFinished(() => {
            load.mockRestore();
        });

        await rerender(<Labels firstWidth={CHANGED_WIDTH} />);
        const parsed = load.mock.calls.map(([css]) => css).join("\n");
        expect(getMinWidth(first.current)).toBeGreaterThanOrEqual(CHANGED_WIDTH);
        expect(parsed).toContain(String(CHANGED_WIDTH));
        expect(parsed).not.toContain(String(LAST_WIDTH));
    });

    it("report a declaration GTK rejects once while the styles of other widgets change", async () => {
        const ref = createRef<Gtk.Label>();

        const Labels = ({ width }: { width: number }): ReactNode => (
            <GtkBox>
                <GtkLabel style={{ color: "gtkx-unknown" }}>rejected</GtkLabel>
                <GtkLabel ref={ref} style={{ minWidth: width }}>
                    changed
                </GtkLabel>
            </GtkBox>
        );

        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        const { rerender } = await render(<Labels width={1} />);
        await rerender(<Labels width={WIDE} />);
        await rerender(<Labels width={WIDE + 1} />);
        expect(getMinWidth(ref.current)).toBe(WIDE + 1);
        expect(stderr).toHaveBeenCalledOnce();
    });
});

describe("style prop of widgets with equal styles", () => {
    const Labels = ({ colors }: { colors: Record<string, string> }): ReactNode => (
        <GtkBox>
            {Object.entries(colors).map(([name, color]) => (
                <GtkLabel key={name} label={name} style={{ color }} />
            ))}
        </GtkBox>
    );

    it("loads no CSS for a widget that mounts with, changes to or gives up a style another widget has", async () => {
        const { rerender } = await render(<Labels colors={{ first: RED_CSS, second: GREEN_CSS, third: GREEN_CSS }} />);
        const load = vi.spyOn(Gtk.CssProvider.prototype, "loadFromString");

        onTestFinished(() => {
            load.mockRestore();
        });

        await rerender(<Labels colors={{ first: RED_CSS, second: GREEN_CSS, third: RED_CSS, fourth: GREEN_CSS }} />);
        expect(getColor(screen.getByText("third"))).toEqual(RED);
        expect(getColor(screen.getByText("fourth"))).toEqual(GREEN);
        await rerender(<Labels colors={{ third: RED_CSS, fourth: GREEN_CSS }} />);
        expect(getColor(screen.getByText("third"))).toEqual(RED);
        expect(getColor(screen.getByText("fourth"))).toEqual(GREEN);
        expect(load).not.toHaveBeenCalled();
    });

    it("keeps the paint of the others when one of them changes or loses its style", async () => {
        const { rerender } = await render(<Labels colors={{ first: RED_CSS, second: RED_CSS, third: RED_CSS }} />);
        await rerender(<Labels colors={{ first: GREEN_CSS, second: RED_CSS, third: RED_CSS }} />);
        expect(getColor(screen.getByText("first"))).toEqual(GREEN);
        expect(getColor(screen.getByText("second"))).toEqual(RED);
        expect(getColor(screen.getByText("third"))).toEqual(RED);
        await rerender(<Labels colors={{ first: GREEN_CSS, third: RED_CSS }} />);
        expect(getColor(screen.getByText("third"))).toEqual(RED);
        await rerender(<Labels colors={{ first: BLUE_CSS, third: GREEN_CSS }} />);
        expect(getColor(screen.getByText("first"))).toEqual(BLUE);
        expect(getColor(screen.getByText("third"))).toEqual(GREEN);
    });
});

describe("style prop of elements React has not committed", () => {
    it("loads the rules of elements a transition creates once React commits them", async () => {
        await render(<LongList />);
        const load = vi.spyOn(Gtk.CssProvider.prototype, "loadFromString");

        onTestFinished(() => {
            load.mockRestore();
        });

        const loadsAtFirstRow = vi.fn<(loads: number) => void>();
        const rows = screen.getByName("list").observeChildren();

        rows.once("items-changed", () => {
            loadsAtFirstRow(load.mock.calls.length);
        });

        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Show", as: Gtk.Button }).emit("clicked");
        const last = await screen.findByText(`row ${ROWS - 1}`, {}, SETTLE);
        expect(getMinWidth(last)).toBeGreaterThanOrEqual(WIDE);
        expect(loadsAtFirstRow).toHaveBeenCalledExactlyOnceWith(0);
    });

    it("never loads the rules of a render React discards", async () => {
        const DISCARDED_WIDTH = 391;
        const COMMITTED_WIDTH = 393;
        const pending = new Promise<string>(() => {});
        const Pending = (): ReactNode => <GtkLabel>{use(pending)}</GtkLabel>;
        const load = vi.spyOn(Gtk.CssProvider.prototype, "loadFromString");

        onTestFinished(() => {
            load.mockRestore();
        });

        const { rerender } = await render(
            <Suspense fallback={<GtkLabel label="loading" />}>
                <GtkLabel style={{ minWidth: DISCARDED_WIDTH }}>discarded</GtkLabel>
                <Pending />
            </Suspense>,
        );

        expect(screen.getByText("loading")).toBeVisible();
        await rerender(<GtkLabel style={{ minWidth: COMMITTED_WIDTH }}>committed</GtkLabel>);
        const loaded = load.mock.calls.map(([css]) => css).join("\n");
        expect(loaded).toContain(String(COMMITTED_WIDTH));
        expect(loaded).not.toContain(String(DISCARDED_WIDTH));
    });
});

describe("style prop alongside cssClasses", () => {
    it("preserves authored classes while painting the widget", async () => {
        const { styled } = await renderPair({ color: RED_CSS }, ["heading"]);
        expect(styled).toHaveClass("heading");
        expect(getColor(styled)).toEqual(RED);
    });

    it("updates and removes only the classes declared through React", async () => {
        const { styled, restyle } = await renderPair(undefined, ["heading", "dim-label"]);
        await restyle(undefined, ["title-1"]);
        expect(styled).not.toHaveClass("heading");
        expect(styled).not.toHaveClass("dim-label");
        expect(styled).toHaveClass("title-1");
        await restyle(undefined, []);
        expect(styled).not.toHaveClass("title-1");
    });

    it("preserves a preexisting class that also appears in cssClasses", async () => {
        const { styled, restyle } = await renderPair(undefined);
        styled.addCssClass("toolkit-owned");
        await restyle(undefined, ["toolkit-owned", "react-owned"]);
        expect(styled).toHaveClass("toolkit-owned");
        expect(styled).toHaveClass("react-owned");
        await restyle(undefined, []);
        expect(styled).toHaveClass("toolkit-owned");
        expect(styled).not.toHaveClass("react-owned");
    });

    it("checks no class for a re-render that declares the same classes", async () => {
        const { styled, restyle } = await renderPair(undefined, ["heading", "dim-label"]);
        const check = vi.spyOn(Gtk.Widget.prototype, "hasCssClass");

        onTestFinished(() => {
            check.mockRestore();
        });

        await restyle(undefined, ["heading", "dim-label"]);
        expect(check).not.toHaveBeenCalled();
        expect(styled.getCssClasses()).toEqual(expect.arrayContaining(["heading", "dim-label"]));
    });

    it("puts back a declared class that app code removes", async () => {
        const { styled } = await renderPair(undefined, ["heading"]);
        styled.removeCssClass("heading");
        expect(styled).toHaveClass("heading");
    });

    it("puts back a declared class that GTK removes when another prop changes", async () => {
        const ref = createRef<Gtk.Button>();
        const { rerender } = await render(<GtkButton ref={ref} hasFrame={false} cssClasses={["flat"]} />);
        await rerender(<GtkButton ref={ref} hasFrame cssClasses={["flat"]} />);
        expect(ref.current).toHaveClass("flat");
    });

    it("leaves a class alone once cssClasses stops declaring it", async () => {
        const { styled, restyle } = await renderPair(undefined, ["heading"]);
        await restyle(undefined, []);
        styled.addCssClass("heading");
        styled.removeCssClass("heading");
        expect(styled).not.toHaveClass("heading");
    });

    it("ignores empty and duplicate class names", async () => {
        const { styled, restyle } = await renderPair(undefined, ["heading", "", "heading"]);
        expect(styled).toHaveClass("heading");
        expect(styled.getCssClasses().filter((name) => name === "heading")).toHaveLength(1);
        expect(styled.getCssClasses()).not.toContain("");
        await restyle(undefined, ["", "dim-label", "dim-label", ""]);
        expect(styled).not.toHaveClass("heading");
        expect(styled).toHaveClass("dim-label");
        expect(styled.getCssClasses()).not.toContain("");
        await restyle(undefined, [""]);
        expect(styled).not.toHaveClass("dim-label");
        expect(styled.getCssClasses()).not.toContain("");
    });

    it("keeps painting after cssClasses is set to null", async () => {
        const { styled, restyle } = await renderPair({ color: RED_CSS }, ["heading"]);
        await restyle({ color: RED_CSS }, null);
        expect(styled).not.toHaveClass("heading");
        expect(getColor(styled)).toEqual(RED);
        await restyle({ color: GREEN_CSS }, null);
        expect(getColor(styled)).toEqual(GREEN);
    });

    it("outranks a class the css helper generated", async () => {
        const { styled, restyle } = await renderPair(undefined, [competing]);

        await waitFor(() => {
            expect(getColor(styled)).toEqual(BLUE);
        });

        await restyle({ color: GREEN_CSS }, [competing]);
        expect(getColor(styled)).toEqual(GREEN);
    });
});

describe("style prop removal", () => {
    it("restores the default paint when the prop goes away", async () => {
        const { plain, styled, restyle } = await renderPair({ color: RED_CSS });
        expect(getColor(styled)).toEqual(RED);
        await restyle(undefined);
        expect(getColor(styled)).toEqual(getColor(plain));
    });

    it("clears removed styles before a retained widget is attached again", async () => {
        const ref = createRef<Gtk.Label>();
        const frameRef = createRef<Gtk.Frame>();

        const { rerender } = await render(
            <GtkBox>
                <GtkLabel ref={ref} cssClasses={["heading"]} style={{ color: RED_CSS, minWidth: WIDE }}>
                    gone
                </GtkLabel>
            </GtkBox>,
        );

        const detached = mounted(ref.current);
        expect(getColor(detached)).toEqual(RED);
        expect(getMinWidth(detached)).toBeGreaterThanOrEqual(WIDE);
        expect(detached).toHaveClass("heading");
        await rerender(<GtkBox />);
        expect(detached).not.toBeRooted();
        expect(detached).not.toHaveClass("heading");
        await rerender(<GtkFrame ref={frameRef} labelWidget={detached} />);
        expect(frameRef.current?.getLabelWidget()).toBe(detached);
        expect(detached).toBeRooted();

        await waitFor(() => {
            expect(getMinWidth(detached)).toBeLessThan(WIDE);
        });
    });

    it("paints the next styled widget on its own after one is removed", async () => {
        const ref = createRef<Gtk.Label>();

        const { rerender } = await render(
            <GtkBox>
                <GtkLabel style={{ color: RED_CSS }}>gone</GtkLabel>
            </GtkBox>,
        );

        await rerender(<GtkBox />);

        await rerender(
            <GtkBox>
                <GtkLabel ref={ref} style={{ color: GREEN_CSS }}>
                    fresh
                </GtkLabel>
            </GtkBox>,
        );

        expect(getColor(ref.current)).toEqual(GREEN);
    });
});

describe("style prop edge cases", () => {
    it("treats null the same as removing the prop", async () => {
        const { plain, styled, restyle } = await renderPair({ color: RED_CSS });
        expect(getColor(styled)).toEqual(RED);
        await restyle(null);
        expect(getColor(styled)).toEqual(getColor(plain));
    });

    it("renders an empty style object with the paint it would have had", async () => {
        const { plain, styled } = await renderPair({});
        expect(getColor(styled)).toEqual(getColor(plain));
    });

    it("gives siblings their own paint", async () => {
        const first = createRef<Gtk.Label>();
        const second = createRef<Gtk.Label>();

        const { rerender } = await render(
            <GtkBox>
                <GtkLabel ref={first} style={{ color: RED_CSS }}>
                    first
                </GtkLabel>
                <GtkLabel ref={second} style={{ color: GREEN_CSS }}>
                    second
                </GtkLabel>
            </GtkBox>,
        );

        expect(getColor(first.current)).toEqual(RED);
        expect(getColor(second.current)).toEqual(GREEN);

        await rerender(
            <GtkBox>
                <GtkLabel ref={first} style={{ color: BLUE_CSS }}>
                    first
                </GtkLabel>
                <GtkLabel ref={second} style={{ color: RED_CSS }}>
                    second
                </GtkLabel>
            </GtkBox>,
        );

        expect(getColor(first.current)).toEqual(BLUE);
        expect(getColor(second.current)).toEqual(RED);
    });

    it("removes the declarative class when cssClasses goes away and the style stays", async () => {
        const { styled, restyle } = await renderPair({ color: RED_CSS }, ["heading"]);
        await restyle({ color: RED_CSS });
        expect(styled).not.toHaveClass("heading");
        expect(getColor(styled)).toEqual(RED);
    });
});
