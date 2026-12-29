import { signalAddEmissionHook, signalLookup, typeClassRef } from "@gtkx/gi/gobject";
import { type Widget, Window } from "@gtkx/gi/gtk";
import { deferFinalization, getHandle } from "@gtkx/runtime/internal";
import { Breakpoint, BreakpointBin } from "../adw.js";

const deferBinsAround = (focus: Widget): void => {
    for (
        let bin = focus.getAncestor(BreakpointBin);
        bin !== null;
        bin = bin.getParent()?.getAncestor(BreakpointBin) ?? null
    ) {
        deferFinalization(getHandle(bin), getHandle(focus));
    }
};

const deferFocusedBins = (): boolean => {
    for (const window of Window.listToplevels()) {
        const focus = window instanceof Window ? window.getFocus() : null;

        if (focus !== null) {
            deferBinsAround(focus);
        }
    }

    return true;
};

typeClassRef(Breakpoint);

for (const signal of ["apply", "unapply"]) {
    signalAddEmissionHook(signalLookup(signal, Breakpoint), 0, deferFocusedBins);
}
