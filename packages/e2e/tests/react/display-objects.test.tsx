import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow, AdwStyleManager } from "@gtkx/jsx/adw";
import { GtkSettings } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createElement } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const constructedStyleManager = () =>
    createPortal(<AdwStyleManager colorScheme={Adw.ColorScheme.FORCE_DARK} />, rootElement);

describe("elements of objects the display provides", () => {
    it("refuses a GtkSettings element, whose settings object no display reads", async () => {
        await expect(
            render(
                createPortal(
                    createElement(GtkSettings, { gtkInterfaceColorScheme: Gtk.InterfaceColorScheme.DARK }),
                    rootElement,
                ),
            ),
        ).rejects.toThrow();
    });

    it("configures the application's style manager without a warning", async () => {
        const stderr = observeStderr();

        await render(
            <AdwApplication
                flags={Gio.ApplicationFlags.NON_UNIQUE}
                styleManager={<AdwStyleManager colorScheme={Adw.ColorScheme.DEFAULT} />}
            >
                <AdwApplicationWindow />
            </AdwApplication>,
            { container: rootElement },
        );

        expect(stderr).not.toHaveBeenCalled();
    });
});

describe.skipIf(future.v3StyleManagerElementErrors)("a constructed AdwStyleManager element", () => {
    it("warns that libadwaita does not use it", async () => {
        const stderr = observeStderr();
        await render(constructedStyleManager());
        expect(stderr).toHaveBeenCalled();
    });
});

describe.runIf(future.v3StyleManagerElementErrors)(
    "a constructed AdwStyleManager element (future.v3StyleManagerElementErrors)",
    () => {
        it("throws", async () => {
            await expect(render(constructedStyleManager())).rejects.toThrow();
        });
    },
);
