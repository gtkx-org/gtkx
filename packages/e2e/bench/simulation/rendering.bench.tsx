import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkEntry,
    GtkFrame,
    GtkImage,
    GtkLabel,
    GtkProgressBar,
    GtkSwitch,
} from "@gtkx/jsx/gtk";
import { createRoot, flushSync } from "@gtkx/react";
import { setImmediate } from "node:timers/promises";
import { test } from "vitest";

const ROWS = 20;

const Form = ({ isActive }: { isActive: boolean }): ReactNode =>
    Array.from({ length: ROWS }, (_, row) => (
        <GtkFrame key={row} label={`Row ${String(row)}`}>
            <GtkBox>
                <GtkImage iconName="dialog-information" visible={isActive} />
                <GtkLabel label={isActive ? "Active" : "Inactive"} />
                <GtkEntry editable={isActive} />
                <GtkCheckButton label="Check" active={isActive} />
                <GtkSwitch active={isActive} />
                <GtkProgressBar fraction={isActive ? 1 : 0} />
                <GtkButton label="Apply" sensitive={isActive} onClicked={() => undefined} />
            </GtkBox>
        </GtkFrame>
    ));

test("rendering", async ({ bench }) => {
    const root = createRoot(new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL }));
    let isActive = true;

    const draw = (): void => {
        flushSync(() => {
            root.render(<Form isActive={isActive} />);
        });
    };

    const clear = (): void => {
        flushSync(() => {
            root.render(null);
        });
    };

    /** GTKX releases collected widgets in a turn of the event loop, which a benchmark's iterations do not take. */
    const release = async (): Promise<void> => {
        await setImmediate();
    };

    const clearAndRelease = async (): Promise<void> => {
        clear();
        await release();
    };

    await bench("mount a form", { afterEach: clearAndRelease }, draw).run();
    await bench("unmount a form", { beforeEach: draw, afterEach: release }, clear).run();

    await bench("update every widget of a form", { beforeAll: draw, afterAll: clear }, () => {
        isActive = !isActive;
        draw();
    }).run();

    await bench("render a form without changes", { beforeAll: draw, afterAll: clear }, draw).run();
});
