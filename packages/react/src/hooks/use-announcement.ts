import * as Gtk from "@gtkx/gi/gtk";
import { useEffect, useRef } from "react";
import { useParentWindow } from "./use-parent-window.js";

/**
 * Lets a screen reader say a text each time it changes, wherever the focus is, such as the number of search results.
 * A screen reader says nothing by itself when the text of a label changes, whatever the label's role.
 *
 * The hook is silent on the first render, so the text of a window that just opened is not spoken. An error label that
 * mounts with its message is silent too: call the hook in a component that is mounted before the error, and give it
 * `null` until there is one. The same text is spoken again after `null`.
 *
 * It announces from the window around the component, because GTK drops the announcement of a widget that no screen
 * reader has read yet. Call it in a component inside the window: in the component that renders the window, it is silent.
 * A text that changes in a hidden `Activity` is spoken once the component is shown again.
 *
 * @param text The text to say, or `null` when there is nothing to say.
 * @param priority `Gtk.AccessibleAnnouncementPriority.HIGH` interrupts what the screen reader is saying; defaults to
 * `MEDIUM`, which waits for it.
 * @since 2.15
 * @example
 * const text = count === 1 ? "1 result" : `${count} results`;
 * useAnnouncement(text);
 *
 * return <GtkLabel label={text} />;
 */
function useAnnouncement(
    text: string | null,
    priority: Gtk.AccessibleAnnouncementPriority = Gtk.AccessibleAnnouncementPriority.MEDIUM,
): void {
    const window = useParentWindow();
    const previousTextRef = useRef(text);

    useEffect(() => {
        if (text !== null && text !== previousTextRef.current) {
            window?.announce(text, priority);
        }

        previousTextRef.current = text;
    }, [window, text, priority]);
}

export { useAnnouncement };
