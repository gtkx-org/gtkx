import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkGLArea, GtkLabel, GtkWindow } from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it } from "vitest";

describe("flushSync", () => {
    it("commits the update a handler makes before it returns the handler's result", async () => {
        const label = createRef<Gtk.Label>();
        const seen: string[] = [];

        const Counter = () => {
            const [count, setCount] = useState(0);

            return (
                <GtkBox>
                    <GtkLabel ref={label} label={`Count ${count}`} />
                    <GtkButton
                        label="Add"
                        onClicked={() => {
                            const result = flushSync(() => {
                                setCount(count + 1);

                                return "flushed";
                            });

                            seen.push(result, label.current?.getLabel() ?? "");
                        }}
                    />
                </GtkBox>
            );
        };

        await render(<Counter />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Add" }));
        expect(seen).toEqual(["flushed", "Count 1"]);
    });

    it("gives a GL area's render handler the width its resize handler stored", async () => {
        const spacer = createRef<Gtk.Box>();
        const renders: { allocated: number; stored: number }[] = [];

        const Viewport = () => {
            const [width, setWidth] = useState(0);

            return (
                <GtkGLArea
                    hexpand
                    onResize={(newWidth) => {
                        flushSync(() => setWidth(newWidth));
                    }}
                    onRender={(_context, area) => {
                        renders.push({ allocated: area.getWidth(), stored: width });

                        return Gdk.EVENT_STOP;
                    }}
                />
            );
        };

        await render(
            <GtkWindow defaultWidth={400} defaultHeight={64}>
                <GtkBox>
                    <GtkBox ref={spacer} />
                    <Viewport />
                </GtkBox>
            </GtkWindow>,
        );

        await waitFor(() => {
            expect(renders.length).toBeGreaterThan(0);
        });

        spacer.current?.setSizeRequest(100, -1);

        await waitFor(() => {
            expect(renders.at(-1)?.allocated).toBe(300);
        });

        expect(renders.every(({ allocated, stored }) => allocated === stored)).toBe(true);
    });
});
