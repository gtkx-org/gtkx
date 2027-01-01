import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel, GtkListView, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { frames } from "../helpers/frames.js";
import { ItemFactory } from "../helpers/list-view-render.js";

type LogProps = { onActivate: (position: number) => void; onDelete: () => void };

const getText = (item: unknown): string => (item instanceof Gtk.StringObject ? item.getString() : "");

const Log = ({ onActivate, onDelete }: LogProps): ReactNode => {
    const [button, setButton] = useState<Gtk.Button | null>(null);

    const [names] = useState(() =>
        Gtk.StringList.new(Array.from({ length: 600 }, (_, index) => `Row ${String(index)}`)),
    );

    const [model] = useState(() => Gtk.SingleSelection.new(names));

    return (
        <GtkWindow defaultHeight={300} defaultWidget={button}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkScrolledWindow name="scrolled" vexpand>
                    <GtkListView
                        name="log"
                        model={model}
                        factory={<ItemFactory renderItem={(item) => <GtkLabel label={getText(item)} />} />}
                        onActivate={onActivate}
                    />
                </GtkScrolledWindow>
                <GtkButton ref={setButton} label="Delete All" onClicked={onDelete} />
            </GtkBox>
        </GtkWindow>
    );
};

const renderScrolledAway = async () => {
    const onActivate = vi.fn<(position: number) => void>();
    const onDelete = vi.fn();
    await render(<Log onActivate={onActivate} onDelete={onDelete} />, { container: rootElement });
    const log = screen.getByName("log");
    await act(() => log.grabFocus());
    await act(() => screen.getByName("scrolled", { as: Gtk.ScrolledWindow }).getVadjustment().setValue(5000));
    await frames(log, 3);

    return { log, onActivate, onDelete };
};

describe.runIf(future.v3UseGlitter)("the focused row of a list view that is scrolled out of view", () => {
    it("is activated by Enter, not the default button of the window", async () => {
        const { log, onActivate, onDelete } = await renderScrolledAway();
        await userEvent.keyboard(log, "{Enter}");
        expect(onDelete).not.toHaveBeenCalled();
        expect(onActivate).toHaveBeenCalledExactlyOnceWith(0, expect.anything());
    });
});
