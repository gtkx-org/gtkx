import type * as Gtk from "@gtkx/gi/gtk";
import * as Gio from "@gtkx/gi/gio";
import { GtkApplication, GtkApplicationWindow, GtkBox } from "@gtkx/jsx/gtk";
import { createRoot, quit } from "@gtkx/react";
import { MODEL_OWNERS } from "../helpers/model-owners.js";

const Owner = MODEL_OWNERS[process.env.MODEL_OWNER ?? ""];

if (Owner === undefined) {
    throw new Error("The list owner quit fixture needs the name of an owner in MODEL_OWNER");
}

const quitOnceShown = (list: Gtk.ListView | null): (() => void) => {
    const timer = setInterval(() => {
        if (list?.getFirstChild()?.getMapped()) {
            clearInterval(timer);
            process.stdout.write("rows shown\n");
            quit();
        }
    }, 50);

    return () => {
        clearInterval(timer);
    };
};

process.on("exit", (code) => {
    process.stdout.write(`exit ${String(code)}\n`);
});
createRoot().render(
    <GtkApplication applicationId="org.gtkx.listownerquit" flags={Gio.ApplicationFlags.NON_UNIQUE}>
        <GtkApplicationWindow>
            <GtkBox>
                <Owner listRef={quitOnceShown} />
            </GtkBox>
        </GtkApplicationWindow>
    </GtkApplication>,
);
