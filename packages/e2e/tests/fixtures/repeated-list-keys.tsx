import type { ReactNode } from "react";
import { type ItemFactoryRenderArgs, useItemFactory, useListModel } from "@gtkx/components";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { createRoot } from "@gtkx/react";
import { createRef, useEffect, useState } from "react";

type Note = { id: string; text: string };

const NOTES: Note[] = [
    { id: "a", text: "first" },
    { id: "a", text: "second" },
    { id: "b", text: "third" },
];

const viewRef = createRef<Gtk.ListView>();
const buttonRef = createRef<Gtk.Button>();
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const renderNote = ({ item }: ItemFactoryRenderArgs<Note>): ReactNode => <GtkLabel label={item.text} />;

const countItems = (): number => {
    const model = viewRef.current?.getModel();

    return new Set(Array.from({ length: model?.getNItems() ?? 0 }, (_, position) => model?.getItem(position))).size;
};

const Main = (): ReactNode => {
    const [notes, setNotes] = useState(NOTES);
    const model = useListModel(notes, { key: (note) => note.id });
    const [factory, cells] = useItemFactory(renderNote);

    useEffect(() => {
        const removeFocusedRow = async (): Promise<void> => {
            await pause(500);
            process.stdout.write(`${String(countItems())} items\n`);
            viewRef.current?.scrollTo(0, Gtk.ListScrollFlags.FOCUS, null);
            await pause(200);
            buttonRef.current?.grabFocus();
            await pause(200);
            setNotes(NOTES.slice(2));
            await pause(200);
            process.stdout.write(`${String(countItems())} item\n`);
            process.exit(0);
        };

        void removeFocusedRow();
    }, []);

    return (
        <GtkApplicationWindow defaultWidth={300} defaultHeight={300}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton ref={buttonRef} label="Notes" />
                <GtkScrolledWindow vexpand>
                    <GtkListView ref={viewRef} model={<GtkNoSelection model={model} />} factory={factory} />
                </GtkScrolledWindow>
                {cells}
            </GtkBox>
        </GtkApplicationWindow>
    );
};

createRoot().render(
    <GtkApplication applicationId="org.gtkx.repeatedlistkeys" flags={Gio.ApplicationFlags.NON_UNIQUE}>
        <Main />
    </GtkApplication>,
);
