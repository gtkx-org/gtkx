import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";

export const InvitePanel = () => (
    <GtkBox
        orientation={Gtk.Orientation.VERTICAL}
        spacing={12}
        marginTop={24}
        marginBottom={24}
        marginStart={24}
        marginEnd={24}
    >
        <GtkLabel halign={Gtk.Align.START} cssClasses={["heading"]}>
            Invite someone
        </GtkLabel>
        <GtkBox spacing={6}>
            <GtkEntry
                hexpand
                placeholderText="Email address"
                accessibleLabel="Email address"
            />
            <GtkButton label="Add" />
        </GtkBox>
        <GtkButton
            label="Send Invites"
            halign={Gtk.Align.END}
            valign={Gtk.Align.END}
            vexpand
            cssClasses={["suggested-action"]}
        />
    </GtkBox>
);
