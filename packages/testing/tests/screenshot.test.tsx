import type { ReactNode, RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkGrid,
    GtkGridLayoutChild,
    GtkHeaderBar,
    GtkLabel,
    GtkMenuButton,
    GtkPopover,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen, screenshot, waitFor } from "@gtkx/testing";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { decodePng, decodePngSize } from "./png-helpers.js";

type CapturedImage = ReturnType<typeof decodePng>;
type Center = { x: number; y: number };

type AnchoredPopoverProps = {
    direction: Gtk.ArrowType;
    padding?: number | undefined;
    frameRef: RefObject<Gtk.Box | null>;
    popoverRef: RefObject<Gtk.Popover | null>;
    nestedPopoverRef?: RefObject<Gtk.Popover | null>;
};

type PopoverPlacement = {
    side: string;
    direction: Gtk.ArrowType;
    axis: keyof Center;
    swatch: number[];
    padding?: number;
};

const SETTLE_MS = 300;
const RGBA_CHANNELS = 4;
const WINDOW_BACKGROUND = [18, 52, 86, 255];
const FOREGROUND_BACKGROUND = [180, 40, 70, 255];
const TRANSLUCENT_ALPHA = 128;
const ABOVE_BUTTON = [20, 120, 220, 255];
const BESIDE_BUTTON = [20, 160, 90, 255];
const IN_POPOVER = [230, 150, 20, 255];
const IN_NESTED_POPOVER = [150, 60, 200, 255];
const PLACEMENT_TOLERANCE = 1;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const renderMenuButton = async (popoverRef: RefObject<Gtk.Popover | null>): Promise<Gtk.Widget> => {
    const { container } = await render(
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkMenuButton label="Open">
                <GtkPopover ref={popoverRef}>
                    <GtkLabel>Inside the popover</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>
        </GtkBox>,
    );

    return container;
};

const settle = async (action: () => void): Promise<void> => {
    await act(async () => {
        action();
        await Promise.resolve();
    });
};

const clearHover = async (widget: Gtk.Widget): Promise<void> => {
    await settle(() => {
        widget.unsetStateFlags(Gtk.StateFlags.PRELIGHT);
    });
};

const firstWindow = (): Gtk.Window => {
    const [toplevel] = Gtk.Window.listToplevels();

    if (!(toplevel instanceof Gtk.Window)) {
        throw new TypeError("No toplevel window was rendered");
    }

    return toplevel;
};

const stopPresenting = (window: Gtk.Window): void => {
    const surface = window.getNative()?.getSurface();

    if (!surface) {
        throw new TypeError("Window has no surface");
    }

    surface.hide();
};

const widgetFor = <T extends Gtk.Widget>(ref: RefObject<T | null>): T => {
    const { current } = ref;

    if (!current) {
        throw new TypeError("Ref was never attached");
    }

    return current;
};

const pixelAt = (pixels: Uint8Array, width: number, x: number, y: number): number[] => {
    const offset = (y * width + x) * RGBA_CHANNELS;

    return [...pixels.slice(offset, offset + RGBA_CHANNELS)];
};

const cssColor = ([red, green, blue]: number[]): string => `rgb(${String(red)}, ${String(green)}, ${String(blue)})`;

const getCenter = ({ pixels, width, height }: CapturedImage, color: number[]): Center => {
    const columns: number[] = [];
    const rows: number[] = [];

    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (pixelAt(pixels, width, x, y).every((channel, index) => channel === color[index])) {
                columns.push(x);
                rows.push(y);
            }
        }
    }

    if (columns.length === 0) {
        throw new Error(`The capture holds no ${cssColor(color)} pixel`);
    }

    return {
        x: (Math.min(...columns) + Math.max(...columns) + 1) / 2,
        y: (Math.min(...rows) + Math.max(...rows) + 1) / 2,
    };
};

const Swatch = ({ color, width = 6, height = 6 }: { color: number[]; width?: number; height?: number }) => (
    <GtkBox widthRequest={width} heightRequest={height} style={{ backgroundColor: cssColor(color) }} />
);

const AnchoredPopover = ({ direction, padding = 0, frameRef, popoverRef, nestedPopoverRef }: AnchoredPopoverProps) => (
    <GtkWindow title="Popover placement" titlebar={<GtkHeaderBar />} defaultWidth={420} defaultHeight={320}>
        <GtkBox ref={frameRef}>
            <GtkGrid halign={Gtk.Align.CENTER} valign={Gtk.Align.START} hexpand marginTop={12}>
                <GtkGridLayoutChild column={1} row={0}>
                    <Swatch color={ABOVE_BUTTON} />
                </GtkGridLayoutChild>
                <GtkGridLayoutChild column={0} row={1}>
                    <Swatch color={BESIDE_BUTTON} />
                </GtkGridLayoutChild>
                <GtkGridLayoutChild column={1} row={1}>
                    <GtkMenuButton label="Open" direction={direction}>
                        <GtkPopover ref={popoverRef} hasArrow={false} style={{ padding }}>
                            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                                <Swatch color={IN_POPOVER} width={40} height={20} />
                                {nestedPopoverRef && (
                                    <GtkMenuButton label="More">
                                        <GtkPopover ref={nestedPopoverRef} hasArrow={false}>
                                            <Swatch color={IN_NESTED_POPOVER} width={40} height={20} />
                                        </GtkPopover>
                                    </GtkMenuButton>
                                )}
                            </GtkBox>
                        </GtkPopover>
                    </GtkMenuButton>
                </GtkGridLayoutChild>
            </GtkGrid>
        </GtkBox>
    </GtkWindow>
);

const open = async (popoverRef: RefObject<Gtk.Popover | null>): Promise<void> => {
    await settle(() => widgetFor(popoverRef).popup());

    await waitFor(() => {
        expect(widgetFor(popoverRef).getMapped()).toBe(true);
    });
};

const capture = async (target: Gtk.Widget): Promise<CapturedImage> => decodePng((await screenshot(target)).data);

describe("screenshot", () => {
    it("returns a PNG whose declared size matches the encoded one and supersamples on request", async () => {
        const { container } = await render(<GtkLabel>Scaled</GtkLabel>);
        const base = await screenshot(container);
        const scaled = await screenshot(container, { scale: 2 });
        expect(base.mimeType).toBe("image/png");
        expect(base.width).toBeGreaterThan(0);
        expect(decodePngSize(base.data)).toEqual({ width: base.width, height: base.height });
        expect(scaled.width).toBe(base.width * 2);
        expect(scaled.height).toBe(base.height * 2);
        expect(decodePngSize(scaled.data)).toEqual({ width: scaled.width, height: scaled.height });
    });

    it("composites a window's resolved CSS background while leaving widget captures transparent", async () => {
        const windowRef = createRef<Gtk.Window>();
        const labelRef = createRef<Gtk.Label>();

        await render(
            <GtkWindow
                ref={windowRef}
                title="Painted window"
                decorated={false}
                defaultWidth={160}
                defaultHeight={100}
                style={{ backgroundColor: "rgb(18, 52, 86)" }}
            >
                <GtkBox halign={Gtk.Align.START} valign={Gtk.Align.START} orientation={Gtk.Orientation.VERTICAL}>
                    <GtkLabel style={{ backgroundColor: "rgb(180, 40, 70)", padding: 8 }}>Foreground</GtkLabel>
                    <GtkLabel ref={labelRef}>Transparent subtree</GtkLabel>
                </GtkBox>
            </GtkWindow>,
            { container: rootElement },
        );

        const window = widgetFor(windowRef);
        const label = widgetFor(labelRef);
        const windowScreenshot = await screenshot(window, { scale: 2 });
        const labelScreenshot = await screenshot(label);
        const capturedWindow = decodePng(windowScreenshot.data);
        const capturedLabel = decodePng(labelScreenshot.data);

        const backgroundPixel = pixelAt(
            capturedWindow.pixels,
            capturedWindow.width,
            capturedWindow.width - 4,
            capturedWindow.height - 4,
        );

        const foregroundPixel = pixelAt(capturedWindow.pixels, capturedWindow.width, 4, 4);

        const opaqueWindowPixels = capturedWindow.pixels.filter(
            (channel, index) => index % RGBA_CHANNELS === RGBA_CHANNELS - 1 && channel === 255,
        ).length;

        expect(backgroundPixel).toEqual(WINDOW_BACKGROUND);
        expect(foregroundPixel).toEqual(FOREGROUND_BACKGROUND);
        expect(opaqueWindowPixels).toBeGreaterThan(capturedWindow.width * capturedWindow.height * 0.9);

        expect(
            capturedLabel.pixels.some((channel, index) => index % RGBA_CHANNELS === RGBA_CHANNELS - 1 && channel === 0),
        ).toBe(true);
    });

    it("paints a translucent window background once", async () => {
        const windowRef = createRef<Gtk.Window>();

        await render(
            <GtkWindow
                ref={windowRef}
                title="Translucent window"
                decorated={false}
                defaultWidth={160}
                defaultHeight={100}
                style={{ backgroundColor: "rgba(0, 0, 255, 0.5)" }}
            >
                <GtkLabel halign={Gtk.Align.START} valign={Gtk.Align.START}>
                    Corner
                </GtkLabel>
            </GtkWindow>,
            { container: rootElement },
        );

        const result = await screenshot(widgetFor(windowRef));
        const captured = decodePng(result.data);
        const corner = pixelAt(captured.pixels, captured.width, captured.width - 4, captured.height - 4);
        expect(corner[0]).toBe(0);
        expect(corner[1]).toBe(0);
        expect(corner[2]).toBe(255);
        expect(corner[3]).toBeGreaterThanOrEqual(TRANSLUCENT_ALPHA - 2);
        expect(corner[3]).toBeLessThanOrEqual(TRANSLUCENT_ALPHA + 2);
    });

    it("writes the PNG to the requested file, creating missing directories", async () => {
        const { container } = await render(<GtkLabel>Saved</GtkLabel>);
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-screenshots-"));
        const path = join(directory.path, "nested", "shot.png");
        const result = await screenshot(container, { path });
        expect(readFileSync(path).toString("base64")).toBe(result.data);
    });

    it("composites an open popover in and clips one that spills outside the captured widget", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const window = await renderMenuButton(popoverRef);
        const button = await screen.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON);
        const closedWindow = await screenshot(window);
        const closedButton = await screenshot(button);
        const reread = await screenshot(window);
        expect(reread.data).toBe(closedWindow.data);
        await settle(() => popoverRef.current?.popup());
        expect(popoverRef.current?.getMapped()).toBe(true);
        const openedWindow = await screenshot(window);
        const openedButton = await screenshot(button);
        expect(openedWindow.data).not.toBe(closedWindow.data);
        expect(openedButton.width).toBe(closedButton.width);
        expect(openedButton.height).toBe(closedButton.height);
        await settle(() => popoverRef.current?.popdown());

        await waitFor(() => {
            expect(popoverRef.current?.getMapped()).toBe(false);
        });

        await clearHover(button);
        const reclosed = await screenshot(window);
        expect(reclosed.data).toBe(closedWindow.data);
    });

    it.each<PopoverPlacement>([
        { side: "below", direction: Gtk.ArrowType.DOWN, axis: "x", swatch: ABOVE_BUTTON },
        { side: "beside", direction: Gtk.ArrowType.RIGHT, axis: "y", swatch: BESIDE_BUTTON },
        { side: "with padding below", direction: Gtk.ArrowType.DOWN, axis: "x", swatch: ABOVE_BUTTON, padding: 20 },
    ])("draws a popover that opens $side its button in line with it", async ({ direction, axis, swatch, padding }) => {
        const frameRef = createRef<Gtk.Box>();
        const popoverRef = createRef<Gtk.Popover>();

        await render(
            <AnchoredPopover direction={direction} padding={padding} frameRef={frameRef} popoverRef={popoverRef} />,
            { container: rootElement },
        );

        await open(popoverRef);

        await waitFor(async () => {
            const captured = await capture(firstWindow());
            const offset = getCenter(captured, IN_POPOVER)[axis] - getCenter(captured, swatch)[axis];
            expect(Math.abs(offset)).toBeLessThanOrEqual(PLACEMENT_TOLERANCE);
        });
    });

    it("draws a nested popover under its own button, in a window capture and in a widget capture", async () => {
        const frameRef = createRef<Gtk.Box>();
        const popoverRef = createRef<Gtk.Popover>();
        const nestedPopoverRef = createRef<Gtk.Popover>();

        await render(
            <AnchoredPopover
                direction={Gtk.ArrowType.DOWN}
                frameRef={frameRef}
                popoverRef={popoverRef}
                nestedPopoverRef={nestedPopoverRef}
            />,
            { container: rootElement },
        );

        await open(popoverRef);
        await open(nestedPopoverRef);

        for (const target of [firstWindow(), widgetFor(frameRef)]) {
            await waitFor(async () => {
                const captured = await capture(target);
                const button = getCenter(captured, ABOVE_BUTTON).x;
                const popover = getCenter(captured, IN_POPOVER).x;
                const nested = getCenter(captured, IN_NESTED_POPOVER).x;
                expect(Math.abs(popover - button)).toBeLessThanOrEqual(PLACEMENT_TOLERANCE);
                expect(Math.abs(nested - popover)).toBeLessThanOrEqual(PLACEMENT_TOLERANCE);
            });
        }
    });

    it.each([
        { waiting: "the window waits", waits: { window: true, popover: false } },
        { waiting: "the popover waits", waits: { window: false, popover: true } },
        { waiting: "both wait", waits: { window: true, popover: true } },
    ])("captures a window and its open popover while $waiting for a frame", async ({ waits }) => {
        const frameRef = createRef<Gtk.Box>();
        const popoverRef = createRef<Gtk.Popover>();

        await render(<AnchoredPopover direction={Gtk.ArrowType.DOWN} frameRef={frameRef} popoverRef={popoverRef} />, {
            container: rootElement,
        });

        await open(popoverRef);

        const presented = await waitFor(async () => {
            const captured = await capture(firstWindow());
            getCenter(captured, IN_POPOVER);

            return captured;
        });

        if (waits.window) {
            widgetFor(frameRef).queueResize();
        }

        if (waits.popover) {
            widgetFor(popoverRef).getChild()?.queueResize();
        }

        const waiting = await capture(firstWindow());
        expect(getCenter(waiting, ABOVE_BUTTON)).toEqual(getCenter(presented, ABOVE_BUTTON));
        expect(getCenter(waiting, IN_POPOVER)).toEqual(getCenter(presented, IN_POPOVER));
    });

    it("captures a widget and a popover open on it while the widget waits for a frame", async () => {
        const labelRef = createRef<Gtk.Label>();
        const popoverRef = createRef<Gtk.Popover>();

        await render(
            <GtkBox>
                <GtkLabel ref={labelRef} label="Before" style={{ backgroundColor: cssColor(FOREGROUND_BACKGROUND) }}>
                    <GtkPopover ref={popoverRef} autohide={false}>
                        <Swatch color={IN_POPOVER} />
                    </GtkPopover>
                </GtkLabel>
            </GtkBox>,
        );

        await open(popoverRef);
        await capture(firstWindow());
        widgetFor(labelRef).setLabel("After");
        const { pixels, width } = await capture(widgetFor(labelRef));
        expect(pixelAt(pixels, width, 0, 0)).toEqual(FOREGROUND_BACKGROUND);
    });

    it("captures an open popover whose content changes more often than frames are drawn", async () => {
        const frameRef = createRef<Gtk.Box>();
        const popoverRef = createRef<Gtk.Popover>();

        await render(<AnchoredPopover direction={Gtk.ArrowType.DOWN} frameRef={frameRef} popoverRef={popoverRef} />, {
            container: rootElement,
        });

        await open(popoverRef);
        const changes = setInterval(() => widgetFor(popoverRef).getChild()?.queueResize(), 1);

        try {
            for (let shot = 0; shot < 5; shot += 1) {
                expect(getCenter(await capture(firstWindow()), IN_POPOVER)).toBeDefined();
            }
        } finally {
            clearInterval(changes);
        }
    });

    it("captures a popover with its arrow while its content waits for a frame", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        await renderMenuButton(popoverRef);
        await open(popoverRef);
        const presented = await screenshot(widgetFor(popoverRef));
        widgetFor(popoverRef).getChild()?.queueResize();
        const waiting = await screenshot(widgetFor(popoverRef));
        expect(waiting.data).toBe(presented.data);
    });

    it("captures a window whose open popover paints nothing", async () => {
        const popoverRef = createRef<Gtk.Popover>();

        await render(
            <GtkMenuButton label="Open">
                <GtkPopover ref={popoverRef} opacity={0}>
                    <GtkLabel>Out of sight</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>,
        );

        const window = firstWindow();
        const closed = await screenshot(window);
        await open(popoverRef);
        const opened = await screenshot(window);
        expect(opened).toMatchObject({ width: closed.width, height: closed.height });
    });

    it("captures a padded window that waits for a frame as it was drawn, and leaves its size alone", async () => {
        const windowRef = createRef<Gtk.Window>();
        const boxRef = createRef<Gtk.Box>();

        await render(
            <GtkWindow
                ref={windowRef}
                title="Padded"
                decorated={false}
                defaultWidth={160}
                defaultHeight={100}
                style={{ padding: 20 }}
            >
                <GtkBox ref={boxRef}>
                    <Swatch color={ABOVE_BUTTON} />
                </GtkBox>
            </GtkWindow>,
            { container: rootElement },
        );

        const window = widgetFor(windowRef);
        const presented = await capture(window);
        widgetFor(boxRef).queueResize();
        const waiting = await capture(window);
        expect(getCenter(waiting, ABOVE_BUTTON)).toEqual(getCenter(presented, ABOVE_BUTTON));
        await wait(SETTLE_MS);
        const drawn = await capture(window);
        expect(drawn).toMatchObject({ width: presented.width, height: presented.height });
    });

    it.runIf(process.env.GSK_RENDERER === "gl")("captures a 3D transform as the window draws it", async () => {
        const windowRef = createRef<Gtk.Window>();
        const style = { backgroundColor: cssColor(IN_POPOVER), transform: "perspective(400px) rotateY(40deg)" };

        await render(
            <GtkWindow ref={windowRef} title="Perspective" decorated={false} defaultWidth={200} defaultHeight={200}>
                <GtkBox style={style} />
            </GtkWindow>,
            { container: rootElement },
        );

        const { pixels, width, height } = await capture(widgetFor(windowRef));
        expect(pixelAt(pixels, width, width / 2, height / 2)).toEqual(IN_POPOVER);
    });

    it("captures content the compositor never presented", async () => {
        const { rerender } = await render(
            <GtkBox>
                <GtkLabel>Before the reload</GtkLabel>
            </GtkBox>,
        );

        const window = firstWindow();
        const presented = await screenshot(window);
        stopPresenting(window);

        await rerender(
            <GtkBox>
                <GtkLabel>After the reload, with much longer text</GtkLabel>
            </GtkBox>,
        );

        await wait(SETTLE_MS);
        const reloaded = await screenshot(window, { timeout: 1000 });

        await rerender(
            <GtkBox>
                <GtkLabel>Before the reload</GtkLabel>
            </GtkBox>,
        );

        await wait(SETTLE_MS);
        const reverted = await screenshot(window, { timeout: 1000 });
        expect(reloaded.width).toBe(presented.width);
        expect(reloaded.height).toBe(presented.height);
        expect(reloaded.data).not.toBe(reverted.data);
    });

    it("throws for a non-positive scale, an unpresented window and a widget with nothing painted", async () => {
        const boxRef = createRef<Gtk.Box>();
        const { container } = await render(<GtkBox ref={boxRef} widthRequest={40} heightRequest={20} />);
        await expect(screenshot(container, { scale: 0 })).rejects.toThrow();
        await expect(screenshot(widgetFor(boxRef), { timeout: 600 })).rejects.toThrow();
        const window = new Gtk.Window({ defaultWidth: 120, defaultHeight: 80 });
        window.setChild(new Gtk.Label({ label: "Never presented" }));
        window.realize();

        try {
            await expect(screenshot(window, { timeout: 5000 })).rejects.toThrow();
        } finally {
            window.destroy();
        }
    });
});

describe("screen.screenshot", () => {
    it("captures the active toplevel rather than the render's own container", async () => {
        const tree = (isForegroundOpen: boolean): ReactNode => (
            <>
                <GtkWindow title="Background" defaultWidth={120} defaultHeight={80}>
                    <GtkLabel>Behind everything</GtkLabel>
                </GtkWindow>
                {isForegroundOpen && (
                    <GtkWindow title="Foreground" defaultWidth={200} defaultHeight={140}>
                        <GtkLabel>In front of everything</GtkLabel>
                    </GtkWindow>
                )}
            </>
        );

        const { rerender } = await render(tree(false), { container: rootElement });
        await rerender(tree(true));
        const foreground = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Foreground", as: Gtk.Window });

        await waitFor(() => {
            expect(foreground.isActive()).toBe(true);
        });

        const background = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Background", as: Gtk.Window });
        const captured = await screen.screenshot();
        const direct = await screenshot(foreground);
        expect(captured.data).toBe(direct.data);
        const behind = await screenshot(background);
        expect(captured.data).not.toBe(behind.data);
    });

    it("throws once every toplevel is hidden", async () => {
        await render(
            <GtkWindow title="Hidden" defaultWidth={120} defaultHeight={80}>
                <GtkLabel>Out of sight</GtkLabel>
            </GtkWindow>,
            { container: rootElement },
        );

        const window = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Hidden", as: Gtk.Window });

        await act(() => {
            window.setVisible(false);
        });

        await expect(screen.screenshot()).rejects.toThrow();
    });
});
