import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwToolbarView, type AdwToolbarViewProps } from "@gtkx/jsx/adw";
import { Component, createRef, type ReactNode } from "react";

type DrawerPaneProps = Pick<AdwToolbarViewProps, "top" | "children"> & {
    screenKey: string;
    title: string;
    isAnnounced: boolean;
};

const findFocusedRoot = (pane: Gtk.Widget): Gtk.Root | null => {
    const root = pane.getRoot();
    const focus = root?.getFocus() ?? null;

    return focus !== null && focus.hasFocus() && focus.isAncestor(pane) ? root : null;
};

class DrawerPane extends Component<DrawerPaneProps> {
    readonly #ref = createRef<Adw.ToolbarView>();

    override getSnapshotBeforeUpdate(previous: DrawerPaneProps): Gtk.Root | null {
        const { screenKey, isAnnounced } = this.props;
        const pane = this.#ref.current;

        return isAnnounced && pane !== null && previous.screenKey !== screenKey ? findFocusedRoot(pane) : null;
    }

    override componentDidUpdate(_previous: DrawerPaneProps, _state: unknown, root: Gtk.Root | null): void {
        root?.announce(this.props.title, Gtk.AccessibleAnnouncementPriority.MEDIUM);
    }

    override render(): ReactNode {
        const { title, top, children } = this.props;

        return (
            <AdwToolbarView ref={this.#ref} accessibleLabel={title} top={top}>
                {children}
            </AdwToolbarView>
        );
    }
}

export { DrawerPane };
