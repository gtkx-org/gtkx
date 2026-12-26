import { ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkButton,
    GtkLabel,
    GtkPopoverMenu,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { useState } from "react";

type Document = { id: string; title: string };

const documents: Document[] = [
    { id: "budget", title: "Budget" },
    { id: "itinerary", title: "Itinerary" },
    { id: "recipes", title: "Recipes" },
    { id: "reading", title: "Reading list" },
];

function DocumentMenuButton({ document }: { document: Document }) {
    const [isOpen, setIsOpen] = useState(false);

    return (
        <GtkButton
            iconName="view-more-symbolic"
            tooltipText={`Actions for ${document.title}`}
            accessibleHasPopup
            accessibleExpanded={isOpen}
            onClicked={() => setIsOpen(true)}
        >
            {isOpen && (
                <GtkPopoverMenu
                    visible
                    halign={Gtk.Align.END}
                    onClosed={() => setIsOpen(false)}
                    menuModel={
                        <GMenu
                            items={[
                                {
                                    label: "Rename",
                                    action: `win.rename::${document.id}`,
                                },
                                {
                                    label: "Delete",
                                    action: `win.delete::${document.id}`,
                                },
                            ]}
                        />
                    }
                />
            )}
        </GtkButton>
    );
}

export function DocumentList() {
    return (
        <GtkScrolledWindow vexpand>
            <ListView<Document>
                items={documents.map((document) => ({
                    id: document.id,
                    value: document,
                }))}
                rowProps={({ item }) => ({ accessibleLabel: item.title })}
                renderItem={({ item }) => (
                    <GtkBox marginStart={12} marginEnd={12}>
                        <GtkLabel hexpand halign={Gtk.Align.START}>
                            {item.title}
                        </GtkLabel>
                        <DocumentMenuButton document={item} />
                    </GtkBox>
                )}
            />
        </GtkScrolledWindow>
    );
}
