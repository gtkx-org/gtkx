import type { ReactNode } from "react";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel, GtkPicture, GtkStack, GtkStackPage, GtkSvg } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render, screen, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const PICTURE =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const slide = (to: number): Buffer =>
    Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">' +
            '<rect width="10" height="10" fill="red">' +
            `<animate attributeName="x" from="0" to="${String(to)}" dur="0.1s" fill="freeze"/>` +
            "</rect></svg>",
    );

const states = (width: number): Buffer =>
    Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:gpa="https://www.gtk.org/grappa" gpa:version="1" ' +
            'width="100" height="100" viewBox="0 0 100 100">' +
            `<rect width="${String(width)}" height="10" fill="red" gpa:states="0"/>` +
            '<rect width="40" height="10" fill="red" gpa:states="1"/>' +
            '<rect width="5" height="10" fill="red">' +
            '<animate id="drop" attributeName="y" from="0" to="50" dur="0.1s" fill="freeze"/>' +
            "</rect></svg>",
    );

const getDrawing = (svg: Gtk.Svg | null) => {
    const snapshot = new Gtk.Snapshot();
    svg?.snapshot(snapshot, 100, 100);
    const bounds = snapshot.toNode()?.getBounds();

    return bounds === undefined
        ? null
        : { left: bounds.getX(), width: bounds.getWidth(), bottom: bounds.getY() + bounds.getHeight() };
};

const expectPlayed = (svg: { current: Gtk.Svg | null }, left: number): Promise<void> =>
    waitFor(() => {
        expect(getDrawing(svg.current)).toEqual({ left, width: 10, bottom: 10 });
    });

describe("render - GtkSvg", () => {
    it("plays the SVG text a picture shows", async () => {
        const svg = createRef<Gtk.Svg>();
        await render(<GtkPicture paintable={<GtkSvg ref={svg} bytes={slide(50)} playing />} />);
        await expectPlayed(svg, 50);
    });

    it("plays and pauses with its playing prop", async () => {
        const svg = createRef<Gtk.Svg>();

        const sketch = (isPlaying: boolean) => (
            <GtkPicture
                name="sketch"
                widthRequest={100}
                heightRequest={100}
                paintable={<GtkSvg ref={svg} bytes={slide(50)} playing={isPlaying} />}
            />
        );

        const { rerender } = await render(sketch(false));

        await waitFor(() => {
            expect(screen.getByName("sketch").getWidth()).toBeGreaterThan(0);
        });

        expect(svg.current).toHaveObjectProperty("playing", false);
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 10, bottom: 10 });
        await rerender(sketch(true));
        await expectPlayed(svg, 50);
        await rerender(sketch(false));
        expect(svg.current).toHaveObjectProperty("playing", false);
    });

    it("keeps its object while the bytes are the same, and plays other bytes from their start", async () => {
        const svg = createRef<Gtk.Svg>();

        const sketch = (bytes: GLib.Bytes | Uint8Array) => (
            <GtkPicture name="sketch" paintable={<GtkSvg ref={svg} bytes={bytes} playing />} />
        );

        const { rerender } = await render(sketch(slide(50)));
        await expectPlayed(svg, 50);
        const first = svg.current;
        await rerender(sketch(slide(50)));
        expect(svg.current).toBe(first);
        await rerender(sketch(slide(70)));
        expect(svg.current).not.toBe(first);
        expect(first).toHaveObjectProperty("playing", false);
        expect(screen.getByName("sketch")).toHaveObjectProperty("paintable", svg.current);
        await expectPlayed(svg, 70);
        await rerender(sketch(GLib.Bytes.new(slide(30))));
        await expectPlayed(svg, 30);
    });

    it("keeps playing when its resource changes, and shows its bytes in place of a resource", async () => {
        const svg = createRef<Gtk.Svg>();

        const icon = (name: string, bytes?: Uint8Array) => (
            <GtkPicture
                paintable={
                    <GtkSvg ref={svg} resource={`/org/gtk/libgtk/icons/${name}-symbolic.svg`} bytes={bytes} playing />
                }
            />
        );

        const { rerender } = await render(icon("bookmark-new"));
        const bookmark = getDrawing(svg.current);
        expect(bookmark).not.toBeNull();
        await rerender(icon("audio-volume-high"));

        await waitFor(() => {
            expect(svg.current).toHaveObjectProperty("playing", true);
        });

        expect(getDrawing(svg.current)).not.toBeNull();
        expect(getDrawing(svg.current)).not.toEqual(bookmark);
        await rerender(icon("audio-volume-high", slide(50)));
        await expectPlayed(svg, 50);
    });

    it.each([
        [true, 60],
        [false, 10],
    ])("shows its state in each SVG it loads when playing is %s", async (isPlaying, bottom) => {
        const svg = createRef<Gtk.Svg>();

        const icon = (bytes: Uint8Array, state: number) => (
            <GtkPicture paintable={<GtkSvg ref={svg} bytes={bytes} state={state} playing={isPlaying} />} />
        );

        const expectWidth = (width: number): Promise<void> =>
            waitFor(() => {
                expect(getDrawing(svg.current)).toEqual({ left: 0, width, bottom });
            });

        const { rerender } = await render(icon(states(20), 1));
        await expectWidth(40);
        await rerender(icon(states(30), 1));
        expect(svg.current).toHaveObjectProperty("state", 1);
        await expectWidth(40);
        await rerender(icon(states(30), 0));
        await expectWidth(30);
    });

    it("shows a state it was given while it was paused", async () => {
        const svg = createRef<Gtk.Svg>();

        const icon = (state: number, isPlaying: boolean) => (
            <GtkPicture paintable={<GtkSvg ref={svg} bytes={states(20)} state={state} playing={isPlaying} />} />
        );

        const { rerender } = await render(icon(0, false));
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 20, bottom: 10 });
        await rerender(icon(1, false));
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 40, bottom: 10 });
        await rerender(icon(1, true));

        await waitFor(() => {
            expect(getDrawing(svg.current)).toEqual({ left: 0, width: 40, bottom: 60 });
        });
    });

    it("loads with the features it is given", async () => {
        const svg = createRef<Gtk.Svg>();

        const icon = (features: Gtk.SvgFeatures) => (
            <GtkPicture paintable={<GtkSvg ref={svg} bytes={states(20)} features={features} />} />
        );

        const { rerender } = await render(icon(Gtk.SvgFeatures.EXTENSIONS));
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 20, bottom: 10 });
        await rerender(icon(Gtk.SvgFeatures.ANIMATIONS));
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 40, bottom: 10 });
    });

    it.each([
        ["a relative link", '<image href="picture.png" width="90" height="9"/>'],
        ["an XLink link", "<image width='90' height='9' xlink:href = 'picture.png'><title/></image>"],
        ["a link to an element", '<image href="#mark" width="90" height="9"/>'],
        ["a tag in a comment before it", '<!-- <image id="--><image href="picture.png" width="90" height="9"/>'],
        [
            "an animation of its link",
            `<image href="${PICTURE}" width="9" height="9"><set attributeName="href" to="picture.png"/></image>`,
        ],
    ])("reports an image with %s while external resources are off", async (_link, image) => {
        const svg = createRef<Gtk.Svg>();
        const onError = vi.fn();
        const mark = '<rect id="mark" width="10" height="10" fill="red"/>';

        const bytes = Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
                `width="100" height="100" viewBox="0 0 100 100">${mark}${image}</svg>`,
        );

        await render(
            <GtkPicture
                paintable={
                    <GtkSvg
                        ref={svg}
                        bytes={bytes}
                        features={Gtk.SvgFeatures.ANIMATIONS}
                        onError={() => {
                            onError();
                        }}
                    />
                }
            />,
        );

        expect(onError).toHaveBeenCalled();
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 10, bottom: 10 });
    });

    it("shows an embedded image while external resources are off", async () => {
        const svg = createRef<Gtk.Svg>();

        const bytes = Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">' +
                `<image href="${PICTURE}" width="30" height="30"/></svg>`,
        );

        await render(
            <GtkPicture paintable={<GtkSvg ref={svg} bytes={bytes} features={Gtk.SvgFeatures.ANIMATIONS} />} />,
        );

        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 30, bottom: 30 });
    });

    it("reports what it cannot parse to onError", async () => {
        const Sketch = ({ text }: { text: string }): ReactNode => {
            const [message, setMessage] = useState<string | null>(null);

            return (
                <GtkBox>
                    <GtkPicture
                        paintable={<GtkSvg bytes={Buffer.from(text)} onError={(error) => setMessage(error.message)} />}
                    />
                    {message !== null && <GtkLabel name="failure" label={message} />}
                </GtkBox>
            );
        };

        const { rerender } = await render(<Sketch text="<svg><rect></svg>" />);
        expect(await screen.findByName("failure")).toBeVisible();
        await rerender(<Sketch key="valid" text={slide(50).toString()} />);
        expect(screen.queryByName("failure")).toBeNull();
        await rerender(<Sketch key="valid" text="<svg><rect></svg>" />);
        expect(await screen.findByName("failure")).toBeVisible();
    });

    it.runIf(future.v3UseGlitter)("reports an image that its resource does not have, and shows the rest", async () => {
        const svg = createRef<Gtk.Svg>();
        const onError = vi.fn();

        const text =
            '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">' +
            '<image href="resource:/com/gtkx/missing.png" width="50" height="50"/>' +
            '<rect width="10" height="10" fill="red"/></svg>';

        await render(<GtkPicture paintable={<GtkSvg ref={svg} bytes={Buffer.from(text)} onError={onError} />} />);
        expect(onError).toHaveBeenCalled();
        expect(getDrawing(svg.current)).toEqual({ left: 0, width: 10, bottom: 10 });
    });

    it("plays only while the widget that shows it is on screen", async () => {
        const svg = createRef<Gtk.Svg>();
        const handleNotifyPlaying = vi.fn();

        const pages = (visibleChildName: string) => (
            <GtkStack visibleChildName={visibleChildName}>
                <GtkStackPage name="sketch">
                    <GtkPicture
                        paintable={<GtkSvg ref={svg} bytes={slide(50)} playing onNotifyPlaying={handleNotifyPlaying} />}
                    />
                </GtkStackPage>
                <GtkStackPage name="other">
                    <GtkLabel label="Other" />
                </GtkStackPage>
            </GtkStack>
        );

        const criticals = await collectCriticals(async () => {
            const { rerender, unmount } = await render(pages("other"));
            expect(svg.current).toHaveObjectProperty("playing", false);
            await rerender(pages("sketch"));
            await expectPlayed(svg, 50);
            await rerender(pages("other"));

            await waitFor(() => {
                expect(svg.current).toHaveObjectProperty("playing", false);
            });

            await rerender(pages("sketch"));

            await waitFor(() => {
                expect(svg.current).toHaveObjectProperty("playing", true);
            });

            const shown = svg.current;
            await unmount();
            expect(shown).toHaveObjectProperty("playing", false);
        });

        expect(criticals).toEqual([]);
        expect(handleNotifyPlaying).not.toHaveBeenCalled();
    });

    it("plays an SVG that a widget gets as an object once it has the widget's frame clock", async () => {
        const Sketch = (): ReactNode => {
            const [svg, setSvg] = useState<Gtk.Svg | null>(null);

            return (
                <>
                    {createPortal(<GtkSvg ref={setSvg} bytes={slide(50)} playing />, rootElement)}
                    <GtkPicture
                        name="sketch"
                        paintable={svg}
                        onRealize={(picture) => {
                            const clock = picture.getFrameClock();

                            if (clock !== null) {
                                svg?.setFrameClock(clock);
                            }
                        }}
                    />
                </>
            );
        };

        await render(<Sketch />);

        await waitFor(() => {
            const { paintable } = screen.getByName("sketch", { as: Gtk.Picture });
            expect(paintable instanceof Gtk.Svg && getDrawing(paintable)).toEqual({ left: 50, width: 10, bottom: 10 });
        });
    });
});
