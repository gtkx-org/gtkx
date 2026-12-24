import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";
import { act } from "@gtkx/testing";
import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert, describe, expect, it } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";
import { createTypeNameFactory } from "../helpers/unique-name.js";

const uniqueName = createTypeNameFactory("_");

type Started = { cancellable: Gio.Cancellable | null; task: Gio.Task };

const started: Started[] = [];

const DeferredInit = registerClass(
    class extends GObject.Object implements Gio.AsyncInitableImpl {
        vfuncInitAsync(
            _ioPriority: number,
            cancellable: Gio.Cancellable | null,
            callback: Gio.AsyncReadyCallback | null,
        ): void {
            started.push({ cancellable, task: Gio.Task.new(this, cancellable, callback) });
        }

        vfuncInitFinish(result: Gio.AsyncResult): boolean {
            if (!(result instanceof Gio.Task)) {
                throw new TypeError("Expected the task the operation returned");
            }

            return result.propagateBoolean();
        }
    },
    { typeName: uniqueName("GtkxAbortableInit"), implements: [Gio.AsyncInitable] },
);

const startInit = (cancellable: AbortSignal | Gio.Cancellable): { pending: Promise<boolean>; operation: Started } => {
    const pending = new DeferredInit().initAsync(GLib.PRIORITY_DEFAULT, cancellable);
    const operation = started.pop();
    assert(operation);

    return { pending, operation };
};

const isCancelled = (error: unknown): boolean =>
    error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);

describe("cancelling a promisified method with an AbortSignal", () => {
    afterEach(() => {
        started.length = 0;
    });

    it("rejects with the reason and starts nothing when the signal has already aborted", async () => {
        const reason = new Error("stopped before the call");

        await expect(new DeferredInit().initAsync(GLib.PRIORITY_DEFAULT, AbortSignal.abort(reason))).rejects.toBe(
            reason,
        );
        expect(started).toEqual([]);
    });

    it("cancels the native operation when the signal aborts and rejects with the signal's reason", async () => {
        const controller = new AbortController();
        const { pending, operation } = startInit(controller.signal);
        expect(operation.cancellable?.isCancelled()).toBe(false);

        controller.abort();
        expect(operation.cancellable?.isCancelled()).toBe(true);
        operation.task.returnBoolean(true);

        await expect(pending).rejects.toBe(controller.signal.reason);
        expect(controller.signal.reason).toBeInstanceOf(DOMException);
    });

    it("rejects with the reason when the operation succeeds after the signal aborted", async () => {
        const controller = new AbortController();
        const { pending, operation } = startInit(controller.signal);
        operation.task.setCheckCancellable(false);

        controller.abort("late");
        operation.task.returnBoolean(true);

        await expect(pending).rejects.toBe("late");
    });

    it("ignores an abort after the operation settled and releases its listener and cancellable", async () => {
        const controller = new AbortController();
        const references = (() => {
            const { pending, operation } = startInit(controller.signal);
            assert(operation.cancellable);
            operation.task.returnBoolean(true);

            return { pending, cancellable: new WeakRef(operation.cancellable) };
        })();

        await expect(references.pending).resolves.toBe(true);
        expect(getEventListeners(controller.signal, "abort")).toEqual([]);
        controller.abort();
        await gcUntil(() => references.cancellable.deref() === undefined);
        expect(references.cancellable.deref()).toBeUndefined();
    });

    it("keeps rejecting with CANCELLED for a Gio.Cancellable", async () => {
        const cancellable = new Gio.Cancellable();
        const { pending, operation } = startInit(cancellable);
        expect(operation.cancellable).toBe(cancellable);

        cancellable.cancel();
        operation.task.returnBoolean(true);

        await expect(pending).rejects.toSatisfy(isCancelled);
    });

    describe("on files", () => {
        let directory = "";

        afterEach(() => {
            rmSync(directory, { recursive: true, force: true });
        });

        it("aborts a directory listing", async () => {
            directory = mkdtempSync(join(tmpdir(), "gtkx-abort-"));
            const controller = new AbortController();
            const pending = Gio.File.newForPath(directory).enumerateChildrenAsync(
                "standard::name",
                Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT,
                controller.signal,
            );
            controller.abort();

            await expect(pending).rejects.toBe(controller.signal.reason);
        });

        it("aborts a copy that reports its progress", async () => {
            directory = mkdtempSync(join(tmpdir(), "gtkx-abort-"));
            writeFileSync(join(directory, "source"), new Uint8Array(1 << 20));
            const controller = new AbortController();
            const pending = Gio.File.newForPath(join(directory, "source")).copyAsync(
                Gio.File.newForPath(join(directory, "copy")),
                Gio.FileCopyFlags.NONE,
                GLib.PRIORITY_DEFAULT,
                controller.signal,
                () => {},
            );
            controller.abort();

            await expect(pending).rejects.toBe(controller.signal.reason);
        });
    });

    it("aborts a GTK dialog", async () => {
        const controller = new AbortController();
        const reason = new Error("stopped the dialog");
        const choice = new Gtk.ColorDialog().chooseRgba(null, null, controller.signal);

        await Promise.all([
            expect(choice).rejects.toBe(reason),
            act(() => {
                controller.abort(reason);
            }),
        ]);
    });
});
