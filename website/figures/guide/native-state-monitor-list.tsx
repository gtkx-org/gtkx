import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { useListModelItems, useProperty } from "@gtkx/react";

const MonitorLabel = ({ monitor }: { monitor: Gdk.Monitor }) => {
    const description = useProperty(monitor, "description");

    return <GtkLabel label={description ?? ""} />;
};

export const MonitorList = ({ display }: { display: Gdk.Display }) => {
    const monitors = useListModelItems(display.getMonitors(), Gdk.Monitor);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            {monitors.map((monitor, index) => (
                <MonitorLabel key={index} monitor={monitor} />
            ))}
        </GtkBox>
    );
};
