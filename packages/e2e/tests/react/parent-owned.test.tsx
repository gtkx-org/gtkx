import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import type * as GtkSource from "@gtkx/gi/gtksource";
import { AdwApplication, AdwApplicationWindow, AdwStyleManager } from "@gtkx/jsx/adw";
import { GtkSourceCompletion, GtkSourceSpaceDrawer, GtkSourceView } from "@gtkx/jsx/gtksource";
import { rootElement } from "@gtkx/react";
import { act, render } from "@gtkx/testing";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("parent-owned objects", () => {
    it("configures the object its parent owns instead of creating one", async () => {
        const view = createRef<GtkSource.View>();
        const completion = createRef<GtkSource.Completion>();
        const app = (pageSize: number) => (
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion ref={completion} pageSize={pageSize} showIcons={false} />}
            />
        );
        const { rerender } = await render(app(3));
        const owned = view.current?.getCompletion();
        expect(completion.current).toBe(owned);
        expect(owned?.getPageSize()).toBe(3);
        expect(owned).toHaveObjectProperty("showIcons", false);
        await rerender(app(8));
        expect(view.current?.getCompletion()).toBe(owned);
        expect(owned?.getPageSize()).toBe(8);
    });

    it("restores the default of a prop the element stops passing", async () => {
        const view = createRef<GtkSource.View>();
        const { rerender } = await render(
            <GtkSourceView ref={view} completion={<GtkSourceCompletion pageSize={3} />} />,
        );
        await rerender(<GtkSourceView ref={view} completion={<GtkSourceCompletion />} />);
        expect(view.current?.getCompletion().getPageSize()).toBe(5);
    });

    it("replaces handlers on rerender and disconnects them when the element is removed", async () => {
        const view = createRef<GtkSource.View>();
        const completion = createRef<GtkSource.Completion>();
        const first = vi.fn();
        const second = vi.fn();
        const app = (onNotifyPageSize: (pageSize: number) => void) => (
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion ref={completion} pageSize={3} onNotifyPageSize={onNotifyPageSize} />}
            />
        );
        const { rerender } = await render(app(first));
        const owned = view.current?.getCompletion();
        await act(() => owned?.setPageSize(4));
        expect(first).toHaveBeenLastCalledWith(4, owned);
        await rerender(app(second));
        await act(() => owned?.setPageSize(6));
        expect(second).toHaveBeenLastCalledWith(6, owned);
        expect(first).toHaveBeenCalledOnce();
        await rerender(<GtkSourceView ref={view} />);
        expect(completion.current).toBeNull();
        expect(view.current?.getCompletion()).toBe(owned);
        expect(owned?.getPageSize()).toBe(6);
        await act(() => owned?.setPageSize(7));
        expect(second).toHaveBeenCalledOnce();
    });

    it("disconnects handlers without touching the object when the parent unmounts", async () => {
        const view = createRef<GtkSource.View>();
        const onNotifyPageSize = vi.fn();
        const { unmount } = await render(
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion pageSize={3} onNotifyPageSize={onNotifyPageSize} />}
            />,
        );
        const owned = view.current?.getCompletion();
        await unmount();
        expect(owned?.getPageSize()).toBe(3);
        owned?.setPageSize(4);
        expect(onNotifyPageSize).not.toHaveBeenCalled();
    });

    it("adopts the same object again when the element's key changes", async () => {
        const view = createRef<GtkSource.View>();
        const completion = createRef<GtkSource.Completion>();
        const app = (key: string, pageSize: number) => (
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion key={key} ref={completion} pageSize={pageSize} />}
            />
        );
        const { rerender } = await render(app("first", 3));
        const owned = view.current?.getCompletion();
        await rerender(app("second", 9));
        expect(completion.current).toBe(owned);
        expect(owned?.getPageSize()).toBe(9);
    });

    it("rejects an element of a class the parent does not hold there", async () => {
        await expect(render(<GtkSourceView completion={<GtkSourceSpaceDrawer />} />)).rejects.toThrow();
    });

    describe("AdwApplication styleManager", () => {
        afterEach(() => {
            Adw.StyleManager.getDefault().setColorScheme(Adw.ColorScheme.DEFAULT);
        });

        it("sets the color scheme through the application's style manager", async () => {
            const styleManager = createRef<Adw.StyleManager>();
            const app = (colorScheme: Adw.ColorScheme) => (
                <AdwApplication
                    flags={Gio.ApplicationFlags.NON_UNIQUE}
                    styleManager={<AdwStyleManager ref={styleManager} colorScheme={colorScheme} />}
                >
                    <AdwApplicationWindow />
                </AdwApplication>
            );
            const { rerender } = await render(app(Adw.ColorScheme.FORCE_DARK), { container: rootElement });
            expect(styleManager.current).toBe(Adw.StyleManager.getDefault());
            expect(styleManager.current?.getDark()).toBe(true);
            await rerender(app(Adw.ColorScheme.FORCE_LIGHT));
            expect(styleManager.current?.getColorScheme()).toBe(Adw.ColorScheme.FORCE_LIGHT);
            expect(styleManager.current?.getDark()).toBe(false);
        });

        it("rejects a construct-only prop, which the existing object can no longer take", async () => {
            await expect(
                render(
                    <AdwApplication
                        flags={Gio.ApplicationFlags.NON_UNIQUE}
                        styleManager={<AdwStyleManager display={Gdk.Display.getDefault()} />}
                    />,
                    { container: rootElement },
                ),
            ).rejects.toThrow();
        });
    });
});
