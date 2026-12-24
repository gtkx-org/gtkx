import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { getHandle, t } from "@gtkx/runtime/internal";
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

test("the class of an object whose type no GIR describes is named after its GType", () => {
    const file = Gio.File.newForPath("/tmp");

    expect(file.constructor.name).toBe(GObject.typeNameFromInstance(file));
});
