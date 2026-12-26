import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu } from "@gtkx/jsx/gio";
import {
    GtkButton,
    GtkCallbackAction,
    GtkGestureClick,
    GtkPopoverMenu,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";
import { useState } from "react";

const menuKeys = "Menu|<Shift>F10";

export const NoteButton = ({
    title,
    onOpen,
}: {
    title: string;
    onOpen: () => void;
}) => {
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [point, setPoint] = useState<Gdk.Rectangle | null>(null);
    const openMenu = (at: Gdk.Rectangle | null) => {
        setPoint(at);
        setIsMenuOpen(true);
    };

    return (
        <GtkButton
            label={title}
            onClicked={onOpen}
            controllers={
                <>
                    <GtkGestureClick
                        button={Gdk.BUTTON_SECONDARY}
                        onPressed={(_count, x, y) =>
                            openMenu(
                                new Gdk.Rectangle({
                                    x: Math.round(x),
                                    y: Math.round(y),
                                }),
                            )
                        }
                    />
                    <GtkShortcutController
                        shortcuts={
                            <GtkShortcut
                                trigger={
                                    <GtkShortcutTrigger
                                        accelerator={menuKeys}
                                    />
                                }
                                action={
                                    <GtkCallbackAction
                                        callback={() => {
                                            openMenu(null);
                                            return true;
                                        }}
                                    />
                                }
                            />
                        }
                    />
                </>
            }
        >
            <GtkPopoverMenu
                visible={isMenuOpen}
                pointingTo={point}
                hasArrow={false}
                halign={Gtk.Align.START}
                onClosed={() => setIsMenuOpen(false)}
                menuModel={
                    <GMenu
                        items={[
                            { label: "Rename", action: "win.rename" },
                            { label: "Delete", action: "win.delete" },
                        ]}
                    />
                }
            />
        </GtkButton>
    );
};
