import { ToastOverlay, ToastProvider, useToast } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton } from "@gtkx/jsx/gtk";

const NotifyButton = () => {
    const toast = useToast();

    return (
        <GtkButton
            label="Show notification"
            halign={Gtk.Align.CENTER}
            valign={Gtk.Align.CENTER}
            onClicked={() =>
                toast.show({ title: "Task saved", useMarkup: false })
            }
        />
    );
};

export const Notifications = () => (
    <ToastProvider>
        <ToastOverlay>
            <NotifyButton />
        </ToastOverlay>
    </ToastProvider>
);
