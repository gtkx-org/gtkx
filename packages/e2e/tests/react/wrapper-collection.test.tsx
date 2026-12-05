import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { expect, it } from "vitest";

type Tagged<T> = T & { tag?: string };

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const collect = async (): Promise<void> => {
    if (globalThis.gc === undefined) {
        throw new Error("Wrapper collection tests require --expose-gc");
    }

    for (let round = 0; round < 6; round++) {
        await settle();
        globalThis.gc();
        await settle();
    }
};

const tagAdjustment = (window: Gtk.ScrolledWindow | null): void => {
    const adjustment: Tagged<Gtk.Adjustment> | undefined = window?.getVadjustment();

    if (adjustment !== undefined) {
        adjustment.tag = "top";
    }
};

it("keeps a property the app sets on an object GTK created and holds", async () => {
    const scrolled = createRef<Gtk.ScrolledWindow>();
    await render(
        <GtkScrolledWindow ref={scrolled}>
            <GtkLabel label="Content" />
        </GtkScrolledWindow>,
    );
    tagAdjustment(scrolled.current);

    await collect();
    const adjustment: Tagged<Gtk.Adjustment> | undefined = scrolled.current?.getVadjustment();
    expect(adjustment?.tag).toBe("top");
});

it("keeps the callbacks of a custom layout that a rendered widget owns", async () => {
    const box = createRef<Gtk.Box>();
    await render(<GtkBox ref={box} />);
    box.current?.setLayoutManager(
        Gtk.CustomLayout.new(
            null,
            () => [17, 29, -1, -1],
            () => undefined,
        ),
    );

    await collect();
    expect(box.current?.measure(Gtk.Orientation.HORIZONTAL, -1)).toEqual([17, 29, -1, -1]);
});
