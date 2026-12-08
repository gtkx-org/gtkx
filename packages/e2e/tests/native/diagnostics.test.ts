import { type Descriptor, t } from "@gtkx/runtime/internal";
import { expect, test } from "vitest";

const glib = "libglib-2.0.so.0";
const ADDRESS = /0x[0-9a-f]+|\d{6,}/i;

const bytes = (): Descriptor => t.boxed("GBytes", { sharedLibrary: glib, getTypeFnName: "g_bytes_get_type" });
const sizedBytes = (): Descriptor => t.array(t.uint8, "sized", "borrowed", { sizeParamIndex: 1 });
const checkVersion = (args: Descriptor[], returns: Descriptor) => t.bind(glib, "glib_check_version", args, returns);

const failure = (action: () => unknown): string => {
    try {
        action();
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }

    throw new Error("Expected the call to throw");
};

test.each([
    {
        site: "a borrowed boxed value with no type to copy it",
        action: () => checkVersion([t.uint32, t.uint32, t.uint32], t.boxed("Unregistered"))(99, 0, 0),
    },
    {
        site: "a hash table key codec it cannot store",
        action: () =>
            t.bind(
                glib,
                "g_hash_table_size",
                [t.hashTable(t.ref(bytes()), t.string())],
                t.uint32,
            )([[{ value: null }, "a"]]),
    },
    {
        site: "a hash table value codec it cannot store",
        action: () =>
            t.bind(glib, "g_hash_table_size", [t.hashTable(t.string(), t.array(bytes()))], t.uint32)([["a", []]]),
    },
    {
        site: "a byte array whose items are not bytes",
        action: () => t.bind(glib, "g_strdup", [t.array(bytes(), "array", "borrowed", { isBytes: true })], t.buffer),
    },
    {
        site: "an array item codec it cannot marshal",
        action: () => t.bind(glib, "g_strdupv", [t.array(t.ref(bytes()))], t.buffer)([{ value: null }]),
    },
    {
        site: "a stride-based array of items with no size",
        action: () =>
            checkVersion(
                [sizedBytes(), t.uint32, t.uint32],
                t.cursorArray(t.ref(bytes()), { baseParamIndex: 0, sizeParamIndex: 1 }),
            )(new Uint8Array(4), 4, 0),
    },
    {
        site: "a GArray of items with no size",
        action: () => t.bind(glib, "g_array_get_element_size", [t.gArray(t.ref(bytes()))], t.uint32)([{ value: null }]),
    },
    {
        site: "a GArray whose element size contradicts its items",
        action: () =>
            t.bind(
                glib,
                "g_array_get_element_size",
                [t.gArray(t.array(bytes()), "borrowed", { elementSize: 16 })],
                t.uint32,
            )([[]]),
    },
    {
        site: "an array length read from a string",
        action: () => checkVersion([t.string(), t.uint32, t.uint32], t.sizedArray(t.uint8, 0))("major", 0, 0),
    },
    {
        site: "an array length read from a boxed value",
        action: () => checkVersion([bytes(), t.uint32, t.uint32], t.sizedArray(t.uint8, 0))(null, 0, 0),
    },
    {
        site: "a cursor array based on a callback",
        action: () =>
            checkVersion(
                [t.callback([], t.void, { scope: "call" }), t.uint32, t.uint32],
                t.cursorArray(t.uint8, { baseParamIndex: 0, sizeParamIndex: 1 }),
            )(() => undefined, 4, 0),
    },
    {
        site: "a cursor array that points outside its buffer",
        action: () =>
            checkVersion(
                [sizedBytes(), t.uint32, t.uint32],
                t.cursorArray(t.uint8, { baseParamIndex: 0, sizeParamIndex: 1 }),
            )(new Uint8Array(4), 4, 0),
    },
])("the error for $site names no address", ({ action }) => {
    expect(failure(action)).not.toMatch(ADDRESS);
});
