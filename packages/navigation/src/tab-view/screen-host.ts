import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { useProperty } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { getSharedClass } from "@gtkx/runtime/internal";
import { useEffect } from "react";

const createScreenHost = (): Adw.Bin => new ScreenHostClass({ focusable: true });

const useWaitingFocus = (host: Adw.Bin): void => {
    const screen = useProperty(host, "child");

    useEffect(() => {
        if (screen !== null && host.isFocus()) {
            host.grabFocus();
        }
    }, [host, screen]);
};

class ScreenHost extends Adw.Bin {
    protected override vfuncGrabFocus(): boolean {
        const screen = this.getChild();

        if (screen === null || !screen.getCanFocus()) {
            return super.vfuncGrabFocus();
        }

        const focus = this.getRoot()?.getFocus() ?? null;
        const isWithin = focus !== null && (focus === screen || focus.isAncestor(screen));

        return (isWithin && focus.grabFocus()) || screen.childFocus(Gtk.DirectionType.TAB_FORWARD);
    }

    protected override vfuncFocus(direction: Gtk.DirectionType): boolean {
        return this.getChild() === null && !this.isFocus() ? this.grabFocus() : super.vfuncFocus(direction);
    }
}

const ScreenHostClass = getSharedClass(Symbol.for("gtkx.navigation.screen-host"), ScreenHost, () =>
    registerClass(ScreenHost, { typeName: "GtkxScreenHost" }),
);

export { createScreenHost, useWaitingFocus };
