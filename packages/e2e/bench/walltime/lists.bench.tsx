import { ListView } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { createRoot, flushSync } from "@gtkx/react";
import { afterAll, beforeAll, test } from "vitest";

type Row = { id: string; value: string };

const ROWS: Row[] = Array.from({ length: 10_000 }, (_, index) => ({
    id: String(index),
    value: `Row ${String(index)}`,
}));

const MORE_ROWS: Row[] = [...ROWS, { id: "more", value: "One more row" }];
const REVERSED_ROWS: Row[] = ROWS.toReversed();
const box = new Gtk.Box();
const window = new Gtk.Window({ child: box, defaultWidth: 400, defaultHeight: 800 });
const root = createRoot(box);

const nextPaint = async (): Promise<void> => {
    const clock = window.getFrameClock();

    if (clock === null) {
        throw new Error("Expected the window to be realized");
    }

    const { promise, resolve } = Promise.withResolvers<void>();
    clock.once("after-paint", () => resolve()).requestPhase(Gdk.FrameClockPhase.PAINT);
    await promise;
};

const draw = async (rows: Row[]): Promise<void> => {
    flushSync(() => {
        root.render(
            <GtkScrolledWindow hexpand>
                <ListView items={rows} renderItem={({ item }) => <GtkLabel label={item} />} />
            </GtkScrolledWindow>,
        );
    });

    await nextPaint();
};

const clear = async (): Promise<void> => {
    flushSync(() => root.render(null));
    await nextPaint();
};

const getAdjustment = (): Gtk.Adjustment => {
    const scrolled = box.getFirstChild();

    if (!(scrolled instanceof Gtk.ScrolledWindow)) {
        throw new TypeError("Expected the box to hold the scrolled list");
    }

    return scrolled.getVadjustment();
};

beforeAll(async () => {
    window.present();
    await nextPaint();
});

afterAll(() => window.destroy());

test("lists", async ({ bench }) => {
    await bench("show 10,000 rows", { afterEach: clear }, async () => {
        await draw(ROWS);
    }).run();

    await bench("append a row to 10,000", { beforeEach: () => draw(ROWS), afterAll: clear }, async () => {
        await draw(MORE_ROWS);
    }).run();

    await bench("reverse 10,000 rows", { beforeEach: () => draw(ROWS), afterAll: clear }, async () => {
        await draw(REVERSED_ROWS);
    }).run();

    let isFar = false;

    await bench("jump to distant rows", { beforeAll: () => draw(ROWS), afterAll: clear }, async () => {
        const adjustment = getAdjustment();
        isFar = !isFar;
        adjustment.setValue(isFar ? adjustment.getUpper() / 2 : 0);
        await nextPaint();
    }).run();
});
