import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { future } from "virtual:gtkx-config";
import { scheduleNextFrame } from "../frame-sync.js";
import { activateToplevel, isHeadlessDisplay } from "./display-pointer.js";
import { patchMethods } from "./pointer-sequence.js";

let lastActivation: Promise<void> = Promise.resolve();

const activateIfOpen = async (window: Gtk.Window): Promise<void> => {
    const surface = window.getSurface();

    if (window.getMapped() && !window.isActive() && surface instanceof Gdk.Toplevel) {
        await activateToplevel(surface);
        await scheduleNextFrame(window);
    }
};

const activateWindow = (window: Gtk.Window): Promise<void> => {
    if (isHeadlessDisplay()) {
        lastActivation = lastActivation.then(() => activateIfOpen(window));
    }

    return lastActivation;
};

const waitForActivation = (): Promise<void> => lastActivation;

const activatePresentedWindows = (): void => {
    const present = Reflect.get(Gtk.Window.prototype, "present");

    patchMethods<Gtk.Window>(Gtk.Window.prototype, {
        present(this: Gtk.Window): void {
            const isOpen = this.getMapped();
            present.call(this);

            if (isOpen) {
                void activateWindow(this);
            }
        },
    });
};

if (future.v3WindowActivation) {
    activatePresentedWindows();
}

export { activateWindow, waitForActivation };
