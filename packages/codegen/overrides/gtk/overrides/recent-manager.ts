import {
    alloc,
    type ExternalObject,
    type Handle,
    readPointerField,
    t,
    toNative,
    wrapHandle,
    writePointerField,
} from "@gtkx/runtime/internal";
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
const POINTER_SIZE = 8;
const STRING = t.string("borrowed");
const BOOLEAN = t.boolean;
const BYTE = t.uint8;
const encoder = new TextEncoder();
const methods: { addFull: RecentManager["addFull"] } = RecentManager.prototype;
const { addFull } = methods;

const writePointerTo = (handle: ExternalObject<Handle>, offset: number, target: number, size: number): void => {
    const pointer = readPointerField(handle, t.struct("borrowed", { size, isInline: true }), target);
    writePointerField(handle, t.struct("borrowed", { size }), offset, pointer);
};

/* TODO: `gtk_recent_manager_add_full()` tests the low byte of the first group's address instead of its first
 * character, so it records no group when that byte is zero, as it is for one heap string in sixteen. The group array
 * and the first group's text are therefore laid out after the record in its own block, the text at an odd offset: the
 * allocator aligns the block to at least 8 bytes, so the text's address is odd and its low byte is never zero. Remove
 * once GTK tests the first group's text and GTKX requires that version.
 * https://github.com/gtkx-org/gtkx/issues/1847
 */
function addFullFromObj(this: RecentManager, uri: string, fields: RecentDataObj): boolean {
    const [firstGroup, ...otherGroups] = fields.groups ?? [];
    const arraySize = (otherGroups.length + 2) * POINTER_SIZE;
    const firstGroupOffset = RECENT_DATA_SIZE + arraySize + 1;
    const firstGroupText = encoder.encode(`${firstGroup ?? ""}\0`);
    const handle = alloc(firstGroupOffset + firstGroupText.length, undefined, true);
    writePointerField(handle, STRING, 0, fields.displayName ?? null);
    writePointerField(handle, STRING, 8, fields.description ?? null);
    writePointerField(handle, STRING, 16, fields.mimeType);
    writePointerField(handle, STRING, 24, fields.appName);
    writePointerField(handle, STRING, 32, fields.appExec);
    writePointerField(handle, BOOLEAN, 48, toNative(BOOLEAN, fields.isPrivate ?? false));

    if (firstGroup !== undefined) {
        for (const [index, byte] of firstGroupText.entries()) {
            writePointerField(handle, BYTE, firstGroupOffset + index, byte);
        }

        writePointerTo(handle, RECENT_DATA_SIZE, firstGroupOffset, firstGroupText.length);

        for (const [index, group] of otherGroups.entries()) {
            writePointerField(handle, STRING, RECENT_DATA_SIZE + (index + 1) * POINTER_SIZE, group);
        }

        writePointerTo(handle, GROUPS_OFFSET, RECENT_DATA_SIZE, arraySize);
    }

    return addFull.call(this, uri, wrapHandle(handle, RecentData));
}

RecentManager.prototype.addFull = function (
    this: RecentManager,
    uri: string,
    data: RecentData | RecentDataObj,
): boolean {
    return data instanceof RecentData ? addFull.call(this, uri, data) : addFullFromObj.call(this, uri, data);
};

export type { RecentDataObj };
