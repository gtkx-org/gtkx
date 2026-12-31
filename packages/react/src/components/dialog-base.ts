import type * as Gtk from "@gtkx/gi/gtk";
import { type Context, createContext } from "react";

type DialogBase = { window: Gtk.Window | null; isOpen: boolean; waiting: Set<() => void> };

const DialogBaseContext: Context<DialogBase | null> = createContext<DialogBase | null>(null);

const createDialogBase = (): DialogBase => ({ window: null, isOpen: false, waiting: new Set() });

const openDialogBase = (base: DialogBase, window: Gtk.Window | null): void => {
    base.window = window;
    base.isOpen = true;
    const waiting = [...base.waiting];
    base.waiting.clear();

    for (const open of waiting) {
        open();
    }
};

const closeDialogBase = (base: DialogBase): void => {
    base.isOpen = false;
};

const onceOpen = (base: DialogBase | null, open: () => void): (() => void) => {
    if (base === null || base.isOpen) {
        open();
    } else {
        base.waiting.add(open);
    }

    return () => {
        base?.waiting.delete(open);
    };
};

export { closeDialogBase, createDialogBase, type DialogBase, DialogBaseContext, onceOpen, openDialogBase };
