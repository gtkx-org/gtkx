import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkApplication, GtkApplicationWindow, GtkBox } from "@gtkx/jsx/gtk";
import { createRoot, quit } from "@gtkx/react";
import { CREATED_OWNERS } from "../helpers/created-owners.js";

const create = CREATED_OWNERS[process.env.MODEL_OWNER ?? ""];

if (create === undefined) {
    throw new Error("The created owner quit fixture needs the name of an owner in MODEL_OWNER");
}

const createList = (): Gtk.ListView => {
    const factory = new Gtk.SignalListItemFactory();

    factory.on("setup", (item) => {
        if (item instanceof Gtk.ListItem) {
            item.setChild(new Gtk.Label({ label: "Row" }));
        }
    });

    return new Gtk.ListView({ factory });
};

const quitOnceShown = (box: Gtk.Box | null): (() => void) | undefined => {
    if (box === null) {
        return undefined;
    }

    const list = createList();
    const parent = new Gtk.Box();
    box.append(list);
    box.append(parent);
    const { model, remove } = create(parent);
    list.setModel(model instanceof Gtk.SelectionModel ? model : new Gtk.NoSelection({ model }));

    const timer = setInterval(() => {
        if (list.getFirstChild()?.getMapped()) {
            clearInterval(timer);

            if (process.env.REMOVED === "parent") {
                box.remove(parent);
            } else {
                remove();
            }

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
    <GtkApplication applicationId="org.gtkx.createdownerquit" flags={Gio.ApplicationFlags.NON_UNIQUE}>
        <GtkApplicationWindow>
            <GtkBox ref={quitOnceShown} />
        </GtkApplicationWindow>
    </GtkApplication>,
);
