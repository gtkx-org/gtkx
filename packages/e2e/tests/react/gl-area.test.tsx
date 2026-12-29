import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import * as GLib from "@gtkx/gi/glib";
import { GtkBox, GtkGLArea } from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { render, waitFor } from "@gtkx/testing";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { describe, expect, it } from "vitest";

describe("a GL area rendered from React", () => {
    it("creates its context at once and realizes before rendering when added to a shown window", async () => {
        const log: string[] = [];
        const created: (Gdk.GLContext | undefined)[] = [];

        const Viewport = () => {
            useLayoutEffect(() => {
                log.push("layout effect");
            }, []);

            return (
                <GtkGLArea
                    widthRequest={64}
                    heightRequest={64}
                    onCreateContext={(area) => {
                        const context = area.getNative()?.getSurface()?.createGlContext();
                        context?.realize();
                        created.push(context);
                        log.push("create context");

                        return context;
                    }}
                    onRealize={(area) => {
                        log.push(`realize, own context ${String(area.getContext() === created[0])}`);
                    }}
                    onRender={() => {
                        log.push("render");

                        return true;
                    }}
                />
            );
        };

        const { rerender } = await render(<GtkBox />);

        await rerender(
            <GtkBox>
                <Viewport />
            </GtkBox>,
        );

        await waitFor(() => {
            expect(log).toContain("render");
        });

        expect(log.slice(0, 4)).toEqual(["create context", "layout effect", "realize, own context true", "render"]);
    });

    it("realizes before rendering when flushSync adds it during a frame", async () => {
        const log: string[] = [];

        const Toggle = () => {
            const [isShown, setIsShown] = useState(false);
            const box = useRef<Gtk.Box>(null);

            useEffect(() => {
                box.current?.addTickCallback(() => {
                    flushSync(() => {
                        setIsShown(true);
                    });

                    return GLib.SOURCE_REMOVE;
                });
            }, []);

            return (
                <GtkBox ref={box}>
                    {isShown && (
                        <GtkGLArea
                            widthRequest={64}
                            heightRequest={64}
                            onRealize={() => {
                                log.push("realize");
                            }}
                            onRender={() => {
                                log.push("render");

                                return true;
                            }}
                        />
                    )}
                </GtkBox>
            );
        };

        await render(<Toggle />);

        await waitFor(() => {
            expect(log).toContain("render");
        });

        expect(log.slice(0, 2)).toEqual(["realize", "render"]);
    });

    it.each([true, false])("renders with a new render handler when autoRender is %s", async (autoRender) => {
        const renders: string[] = [];

        const area = (handler: string) => (
            <GtkGLArea
                vexpand
                autoRender={autoRender}
                onRender={() => {
                    renders.push(handler);

                    return true;
                }}
            />
        );

        const { rerender } = await render(area("first"));

        await waitFor(() => {
            expect(renders).toContain("first");
        });

        await rerender(area("second"));

        await waitFor(() => {
            expect(renders).toContain("second");
        });
    });
});
