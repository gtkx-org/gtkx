import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { getHandle, t, wrapHandle } from "@gtkx/runtime/internal";
import { expect, test } from "vitest";

type LabeledObject = GObject.Object & { label?: string };

const OBJECT_COUNT = 256;
const ROUND_COUNT = 30;

const getItem = t.bind("libgio-2.0.so.0", "g_list_model_get_item", [t.object(), t.uint32], t.object("full"));
const directHash = t.bind("libglib-2.0.so.0", "g_direct_hash", [t.object()], t.uint32);
const getAddress = (object: object): number => directHash(getHandle(object)) as number;

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function collect(): Promise<void> {
    if (globalThis.gc === undefined) {
        throw new Error("Wrapper identity tests require --expose-gc");
    }

    await settle();
    globalThis.gc();
    await settle();
}

function createLabeledObjects(): Set<number> {
    const addresses = new Set<number>();

    for (let index = 0; index < OBJECT_COUNT; index++) {
        const object: LabeledObject = new GObject.Object();
        object.label = "first";
        addresses.add(getAddress(object));
    }

    return addresses;
}

const sortStore = t.bind(
    "libgio-2.0.so.0",
    "g_list_store_sort",
    [t.object(), t.callback([t.object(), t.object(), t.buffer], t.int32, { hasUserData: true, userDataIndex: 2 })],
    t.void,
);

const appendItem = t.bind("libgio-2.0.so.0", "g_list_store_append", [t.object(), t.object()], t.void);

/** Creates a labeled list of three actions and returns its handle, which does not keep its wrapper. */
function createListHandle() {
    const list: LabeledObject & Gio.ListStore = Gio.ListStore.new(Gio.SimpleAction);
    list.label = "created";

    for (const name of ["first", "second", "third"]) {
        list.append(Gio.SimpleAction.new(name, null));
    }

    return getHandle(list);
}

/** Labels the wrapper with which the object of `handle` comes back from a store that holds it only meanwhile. */
function labelThroughStore(handle: ReturnType<typeof getHandle>): void {
    const holder = Gio.ListStore.new(GObject.Object);
    appendItem(getHandle(holder), handle);
    const object = holder.getItem(0) as LabeledObject;
    object.label = "labeled";
    holder.removeAll();
}

async function createObjectAt(addresses: Set<number>): Promise<LabeledObject | undefined> {
    const created: LabeledObject[] = [];

    for (let round = 0; round < ROUND_COUNT; round++) {
        await collect();
        for (let attempt = 0; attempt < OBJECT_COUNT; attempt++) {
            const candidate: LabeledObject = new GObject.Object();
            created.push(candidate);
            if (addresses.has(getAddress(candidate))) {
                return candidate;
            }
        }
    }

    return undefined;
}

test("an object that reaches JavaScript again arrives as the handle its wrapper is bound to", () => {
    const store = Gio.ListStore.new(Gio.SimpleAction);
    const action = Gio.SimpleAction.new("held", null);
    store.append(action);

    expect(getItem(getHandle(store), 0)).toBe(getHandle(action));
    expect(store.getItem(0)).toBe(action);
});

test("an object created where a finalized one lived gets a new wrapper", async () => {
    const reused = await createObjectAt(createLabeledObjects());

    expect(reused).toBeDefined();
    expect(reused?.label).toBeUndefined();
});

test("a wrapper JavaScript no longer references keeps its state until a call on its object returns", () => {
    const handle = createListHandle();
    const labels = new Set<string | undefined>();

    sortStore(handle, () => {
        globalThis.gc?.();
        labels.add((wrapHandle(handle) as LabeledObject).label);

        return 0;
    });

    expect([...labels]).toEqual(["created"]);
});

test("a wrapper created during a call on its object keeps its state until the call returns", async () => {
    const handle = createListHandle();
    await settle();
    globalThis.gc?.();
    const labels = new Set<string | undefined>();
    let isLabeled = false;

    sortStore(handle, () => {
        if (isLabeled) {
            globalThis.gc?.();
            labels.add((wrapHandle(handle) as LabeledObject).label);
        } else {
            labelThroughStore(handle);
            isLabeled = true;
        }

        return 0;
    });

    expect([...labels]).toEqual(["labeled"]);
});

test("the class of an object whose type no GIR describes is named after its GType", () => {
    const file = Gio.File.newForPath("/tmp");

    expect(file.constructor.name).toBe(GObject.typeNameFromInstance(file));
});
