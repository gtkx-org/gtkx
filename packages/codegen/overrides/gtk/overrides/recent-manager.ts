import { alloc, t, toNative, wrapHandle, writePointerField } from "@gtkx/runtime/internal";
import { RecentData, RecentManager } from "../gtk.js";

/**
 * The metadata `addFull` records for a resource: the plain-object form of `GtkRecentData`, with
 * camelCase fields.
 */
type RecentDataObj = {
    /** The name to display for the resource. */
    displayName?: string | null;
    /** A short description of the resource. */
    description?: string | null;
    /** The MIME type of the resource. */
    mimeType: string;
    /** The name of the application registering the resource. */
    appName: string;
    /**
     * The command line that launches the resource, where `%f` stands for its path and `%u` for
     * its URI.
     */
    appExec: string;
    /** The names of the groups the resource belongs to. */
    groups?: readonly string[];
    /** Whether only the applications that registered the resource should display it. */
    isPrivate?: boolean;
};

declare module "../gtk.js" {
    interface RecentManager {
        /**
         * Adds a resource to the recently used list with the metadata `recentData` gives, as
         * `gtk_recent_manager_add_full` does in C.
         *
         * @param uri a valid URI
         * @param recentData the metadata of the resource
         * @returns `true` if the resource was added
         */
        addFull(uri: string, recentData: RecentData | RecentDataObj): boolean;
    }
}

const RECENT_DATA_SIZE = 56;
const GROUPS_OFFSET = 40;
const STRING = t.string("borrowed");
const STRINGS = t.array(t.string("full"), "array", "full");
const BOOLEAN = t.boolean;

const methods: { addFull: RecentManager["addFull"] } = RecentManager.prototype;
const { addFull } = methods;

function addFullFromObj(this: RecentManager, uri: string, fields: RecentDataObj): boolean {
    const handle = alloc(RECENT_DATA_SIZE, undefined, true);
    writePointerField(handle, STRING, 0, fields.displayName ?? null);
    writePointerField(handle, STRING, 8, fields.description ?? null);
    writePointerField(handle, STRING, 16, fields.mimeType);
    writePointerField(handle, STRING, 24, fields.appName);
    writePointerField(handle, STRING, 32, fields.appExec);
    writePointerField(handle, STRINGS, GROUPS_OFFSET, fields.groups ?? null);
    writePointerField(handle, BOOLEAN, 48, toNative(BOOLEAN, fields.isPrivate ?? false));

    try {
        return addFull.call(this, uri, wrapHandle(handle, RecentData));
    } finally {
        writePointerField(handle, STRINGS, GROUPS_OFFSET, null);
    }
}

RecentManager.prototype.addFull = function (
    this: RecentManager,
    uri: string,
    data: RecentData | RecentDataObj,
): boolean {
    return data instanceof RecentData ? addFull.call(this, uri, data) : addFullFromObj.call(this, uri, data);
};

export type { RecentDataObj };
