import * as Gtk from "@gtkx/gi/gtk";
import { GMenu } from "@gtkx/jsx/gio";
import { GtkButton, GtkPopoverBin, GtkPopoverMenu } from "@gtkx/jsx/gtk";

export const NoteButton = ({
    title,
    onOpen,
}: {
    title: string;
    onOpen: () => void;
}) => (
    <GtkPopoverBin
        halign={Gtk.Align.CENTER}
        valign={Gtk.Align.CENTER}
        handleInput
        popover={
            <GtkPopoverMenu
                hasArrow={false}
                halign={Gtk.Align.START}
                menuModel={
                    <GMenu
                        items={[
                            { label: "Rename", action: "win.rename" },
                            { label: "Delete", action: "win.delete" },
                        ]}
                    />
                }
            />
        }
    >
        <GtkButton label={title} onClicked={onOpen} />
    </GtkPopoverBin>
);
