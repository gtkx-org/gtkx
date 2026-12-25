import * as Gtk from "@gtkx/gi/gtk";
import { AdwButtonRow } from "@gtkx/jsx/adw";
import { GtkBox, GtkEntry, GtkListBox } from "@gtkx/jsx/gtk";
import { useState } from "react";

const commands = [
    { title: "New Note", actionName: "win.new" },
    { title: "Clear Notes", actionName: "win.clear" },
    { title: "Quit", actionName: "app.quit" },
];

export function CommandPalette() {
    const [query, setQuery] = useState("");
    const matches = commands.filter(({ title }) =>
        title.toLowerCase().includes(query.toLowerCase()),
    );

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={6}>
            <GtkEntry
                placeholderText="Run a command"
                onChanged={(entry) => setQuery(entry.getText())}
                onActivate={(entry) => {
                    const [first] = matches;
                    if (first) entry.activateAction(first.actionName, null);
                }}
            />
            <GtkListBox selectionMode={Gtk.SelectionMode.NONE}>
                {matches.map(({ title, actionName }) => (
                    <AdwButtonRow
                        key={actionName}
                        title={title}
                        actionName={actionName}
                    />
                ))}
            </GtkListBox>
        </GtkBox>
    );
}
