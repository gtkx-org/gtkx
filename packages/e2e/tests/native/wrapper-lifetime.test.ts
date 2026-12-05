import { onSignal } from "@gtkx/runtime";
import { expect, test } from "vitest";
import {
    callProbe,
    disposals,
    disposedProbe,
    emitDisposing,
    getId,
    isFinalized,
    newProbe,
    ProbeImpl,
} from "./helpers/lifetime-probe.js";

const PARENT_PROBE = -1;

test("a handler connected through a wrapper is disconnected once the wrapper is collected", async () => {
    let calls = 0;
    const id = (() => {
        const probe = newProbe();
        onSignal(probe, "disposing", () => {
            calls += 1;
        });
        emitDisposing(probe);
        return getId(probe);
    })();

    expect(calls).toBe(1);
    expect(await isFinalized(id)).toBe(true);
    expect(calls).toBe(1);
    expect(disposals(id)).toBe(1);
});

test("an override does not run for an instance whose wrapper was collected", async () => {
    const id = (() => {
        const probe = new ProbeImpl();
        expect(callProbe(probe)).toBe(7);
        return getId(probe);
    })();

    expect(await isFinalized(id)).toBe(true);
    expect(disposedProbe(id)).toBe(PARENT_PROBE);
    expect(disposals(id)).toBe(1);
});
