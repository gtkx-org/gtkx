import * as Gio from "@gtkx/gi/gio";
import { getHandle, t } from "@gtkx/runtime/internal";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";

type Finish<T> = (result: Gio.AsyncResult) => T;

const directory = mkdtempSync(join(tmpdir(), "gtkx-promise-results-"));
/** References from JavaScript to the results, so that none ends because JavaScript collected it. */
const heldResults: Gio.AsyncResult[] = [];
const notifyFinalized = t.bind(
    "libgobject-2.0.so.0",
    "g_object_weak_ref",
    [
        t.object(),
        t.callback([t.buffer, t.buffer], t.void, {
            scope: "async",
            hasUserData: true,
            userDataArgIndex: 2,
            userDataIndex: 0,
        }),
    ],
    t.void,
);

afterAll(() => {
    rmSync(directory, { recursive: true });
});

/**
 * Runs an operation whose finish function `watch` replaces, and returns true once its result has ended. The GLib thread
 * that ran the operation may give up its reference to the result only after the promise settles.
 */
const endsResult = async (run: (watch: <T>(finish: Finish<T>) => Finish<T>) => Promise<unknown>): Promise<boolean> => {
    const ended = Promise.withResolvers<boolean>();
    await run((finish) => (result) => {
        heldResults.push(result);
        notifyFinalized(getHandle(result), () => {
            ended.resolve(true);
        });

        return finish(result);
    });

    return ended.promise;
};

const createFile = (name: string, contents: string): Gio.File => {
    const file = Gio.File.newForPath(join(directory, name));
    file.replaceContents(new TextEncoder().encode(contents), null, false, Gio.FileCreateFlags.NONE, null);

    return file;
};

describe("the result of a promisified call", () => {
    test("ends once the promise settles", async () => {
        const file = createFile("loaded", "contents");
        const hasEnded = await endsResult((watch) => {
            file.loadContentsFinish = watch(file.loadContentsFinish.bind(file));

            return file.loadContentsAsync();
        });
        expect(hasEnded).toBe(true);
    });

    test("ends once the promise of a call that fails settles", async () => {
        const file = Gio.File.newForPath(join(directory, "missing"));
        const hasEnded = await endsResult(async (watch) => {
            file.loadContentsFinish = watch(file.loadContentsFinish.bind(file));
            await expect(file.loadContentsAsync()).rejects.toThrow();
        });
        expect(hasEnded).toBe(true);
    });

    test("ends for a function that also takes a ready callback, which keeps its result", async () => {
        const file = createFile("source", "contents");
        const target = Gio.File.newForPath(join(directory, "target"));
        const hasEnded = await endsResult((watch) => {
            file.copyFinish = watch(file.copyFinish.bind(file));

            return file.copyAsync(target, Gio.FileCopyFlags.NONE, 0);
        });
        expect(hasEnded).toBe(true);

        const result = await new Promise<Gio.AsyncResult>((resolve) => {
            file.copyAsync(target, Gio.FileCopyFlags.OVERWRITE, 0, null, null, (_source, value) => {
                resolve(value);
            });
        });
        expect(file.copyFinish(result)).toBe(true);
    });
});
