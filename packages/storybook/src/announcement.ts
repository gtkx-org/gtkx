import * as Gtk from "@gtkx/gi/gtk";
import { useParentWindow } from "@gtkx/react";
import { useEffect } from "react";

type Failure = { title: string; error: Error };

const useFailureAnnouncement = (failures: Failure[]): void => {
    const window = useParentWindow();
    const message = failures.map(({ title, error }) => `${title}: ${error.message.split("\n", 1).join("")}`).join("\n");

    useEffect(() => {
        window?.announce(message, Gtk.AccessibleAnnouncementPriority.MEDIUM);
    }, [window, message]);
};

export { useFailureAnnouncement };
