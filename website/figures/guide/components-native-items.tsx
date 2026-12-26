import { ListView } from "@gtkx/components";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkDirectoryList, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import {
    createPortal,
    rootElement,
    useListModelItems,
    useProperty,
} from "@gtkx/react";
import { useState } from "react";

export function FolderList({ folder }: { folder: Gio.File }) {
    const [directory, setDirectory] = useState<Gtk.DirectoryList | null>(null);
    const files = useListModelItems(directory, Gio.FileInfo) ?? [];
    const isLoaded = useProperty(directory, "loading") === false;
    const [selectedIds, setSelectedIds] = useState(["notes.md"]);
    const items = files
        .map((info) => ({ id: info.getName(), value: info }))
        .toSorted((a, b) => a.id.localeCompare(b.id));

    return (
        <>
            {createPortal(
                <GtkDirectoryList
                    ref={setDirectory}
                    file={folder}
                    attributes="standard::name"
                />,
                rootElement,
            )}
            {isLoaded && (
                <GtkScrolledWindow vexpand>
                    <ListView<Gio.FileInfo>
                        items={items}
                        selectionMode={Gtk.SelectionMode.MULTIPLE}
                        selectedIds={selectedIds}
                        onSelectionChanged={setSelectedIds}
                        rowProps={({ item }) => ({
                            accessibleLabel: item.getName(),
                        })}
                        renderItem={({ item }) => (
                            <GtkLabel
                                halign={Gtk.Align.START}
                                marginStart={12}
                                marginEnd={12}
                                marginTop={12}
                                marginBottom={12}
                            >
                                {item.getName()}
                            </GtkLabel>
                        )}
                    />
                </GtkScrolledWindow>
            )}
        </>
    );
}
