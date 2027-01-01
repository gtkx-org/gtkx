import type * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkEntry, GtkWindow } from "@gtkx/jsx/gtk";
import { render, waitFor } from "@gtkx/testing";
import { connectWayland } from "@gtkx/utils";
import { join } from "node:path";
import { createRef, type ReactNode, useLayoutEffect, useState } from "react";
import { expect, it } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

const GET_INPUT_METHOD = 0;

const startInputMethod = async (): Promise<Disposable> => {
    const { WAYLAND_DISPLAY = "", XDG_RUNTIME_DIR = "" } = process.env;

    const client = await connectWayland(join(XDG_RUNTIME_DIR, WAYLAND_DISPLAY), () =>
        Promise.resolve(new Error("The compositor closed the connection")),
    );

    const seat = client.bind("wl_seat", 1);
    const manager = client.bind("zwp_input_method_manager_v2", 1);
    client.request(manager, GET_INPUT_METHOD, [seat, client.newId()]);
    await client.roundtrip();

    return { [Symbol.dispose]: client.close };
};

const ClosedAtOnce = (): ReactNode => {
    const [isOpen, setIsOpen] = useState(true);

    useLayoutEffect(() => {
        setIsOpen(false);
    }, []);

    return isOpen ? (
        <GtkWindow title="Rename">
            <GtkEntry />
        </GtkWindow>
    ) : null;
};

it("keeps the app running when the first window with a text field closes as it opens", async () => {
    using _inputMethod = await startInputMethod();
    const { rerender } = await render(<ClosedAtOnce />, { wrapper: null });
    await gcUntil(() => false, 5);

    const board = createRef<Gtk.Window>();

    await rerender(
        <GtkWindow ref={board} title="Board">
            <GtkButton label="Add card" />
        </GtkWindow>,
    );

    await waitFor(() => {
        expect(board.current?.isActive()).toBe(true);
    });
});
