import { defineStatics } from "@gtkx/runtime/internal";
import type { Error as GLibError } from "../../glib/overrides/error.js";
import { DialogError as GeneratedDialogError } from "../gtk.js";

type DialogError = GeneratedDialogError;

type DialogErrorDomain = typeof GeneratedDialogError & {
    /**
     * Returns whether `error` reports a dialog that ended without a result: one the user dismissed
     * (`DISMISSED`) or one cancelled through its `Gio.Cancellable` (`CANCELLED`). A dialog promise rejects
     * with these as it does with a failure, so check for them before reporting the error.
     *
     * @param error a value caught from a dialog call
     * @returns whether `error` is a `Gtk.DialogError` with the code `DISMISSED` or `CANCELLED`
     */
    isDismissal: (error: unknown) => error is GLibError;
};

const isDismissal = (error: unknown): error is GLibError =>
    error instanceof GeneratedDialogError &&
    (error.code === GeneratedDialogError.DISMISSED || error.code === GeneratedDialogError.CANCELLED);

const DialogError: DialogErrorDomain = /* @__PURE__ */ defineStatics(GeneratedDialogError, { isDismissal });

export { DialogError };
