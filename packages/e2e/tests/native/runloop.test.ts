import * as GLib from "@gtkx/gi/glib";
import { t } from "@gtkx/runtime/internal";
import { closeSync, readSync, writeSync } from "node:fs";
import { expect, test } from "vitest";

const pipe = t.bind("libc.so.6", "pipe", [t.buffer], t.int32);

const createPipe = (): { input: number; output: number } => {
    const descriptors = new Int32Array(2);
    expect(pipe(descriptors)).toBe(0);
    const [input, output] = descriptors;

    if (input === undefined || output === undefined) {
        throw new Error("pipe() filled no descriptors");
    }

    return { input, output };
};

test("dispatches every ready descriptor while an idle source stays ready", async () => {
    const pipes = Array.from({ length: 24 }, createPipe);
    const read = new Set<number>();
    let idleCalls = 0;

    const idle = GLib.idleAdd(GLib.PRIORITY_LOW, () => {
        idleCalls += 1;

        return GLib.SOURCE_CONTINUE;
    });

    for (const { input } of pipes) {
        GLib.ioAddWatch(GLib.IOChannel.unixNew(input), GLib.PRIORITY_DEFAULT, GLib.IOCondition.IN, () => {
            readSync(input, Buffer.alloc(1));
            read.add(input);

            return GLib.SOURCE_REMOVE;
        });
    }

    for (const { output } of pipes) {
        writeSync(output, "a");
    }

    await expect.poll(() => read.size, { timeout: 5_000 }).toBe(pipes.length);
    await expect.poll(() => idleCalls, { timeout: 5_000 }).toBeGreaterThan(0);
    GLib.sourceRemove(idle);

    for (const { input, output } of pipes) {
        closeSync(input);
        closeSync(output);
    }
});
