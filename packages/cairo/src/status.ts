import { type ExternalObject, type Handle, releaseHandle, t } from "@gtkx/runtime/internal";
import { Status } from "./enums.js";
import { bindCairo, CONTEXT_FULL_T, CONTEXT_T, SURFACE_T } from "./lib.js";
import { statusToString } from "./version.js";

const cairoSurfaceStatus = bindCairo("cairo_surface_status", [SURFACE_T], t.int32);
const cairoCreate = bindCairo("cairo_create", [SURFACE_T], CONTEXT_FULL_T);
const cairoStatus = bindCairo("cairo_status", [CONTEXT_T], t.int32);

const checkStatus = (status: Status, subject: string): void => {
    if (status === Status.SUCCESS) {
        return;
    }

    throw new Error(`cairo error on ${subject}: "${statusToString(status)}" (${String(status)})`);
};

const checkSurface = (handle: ExternalObject<Handle>): ExternalObject<Handle> => {
    checkStatus(cairoSurfaceStatus(handle) as Status, "surface");

    return handle;
};

/* TODO: Cairo has no query for a finished surface, and `cairo_surface_status()` stays `SUCCESS` after
 * `cairo_surface_finish()` (https://gitlab.freedesktop.org/cairo/cairo/-/issues/406). Only a context created on
 * the surface reports `SURFACE_FINISHED`, so this creates one and throws when its status shows the surface finished
 * or in an error state. Remove once cairo reports a finished surface through `cairo_surface_status()` or a query of
 * its own, and GTKX requires that version.
 * https://github.com/gtkx-org/gtkx/issues/1808
 */
const checkUnfinished = (handle: ExternalObject<Handle>): void => {
    const context = cairoCreate(handle) as ExternalObject<Handle>;
    const status = cairoStatus(context) as Status;
    releaseHandle(context);
    checkStatus(status, "surface");
};

export { checkStatus, checkSurface, checkUnfinished };
