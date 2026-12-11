import * as Gio from "@gtkx/gi/gio";
import { getHandle, t } from "@gtkx/runtime/internal";
import { expect, test } from "vitest";

type LabeledApplication = Gio.Application & { label?: string };

const getItem = t.bind("libgio-2.0.so.0", "g_list_model_get_item", [t.object(), t.uint32], t.object("full"));
const directHash = t.bind("libglib-2.0.so.0", "g_direct_hash", [t.object()], t.uint32);
const addressOf = (object: object): number => directHash(getHandle(object)) as number;

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function collect(): Promise<void> {
    if (globalThis.gc === undefined) {
        throw new Error("Wrapper identity tests require --expose-gc");
    }

    await settle();
    globalThis.gc();
    await settle();
}

async function createApplicationAt(address: number): Promise<LabeledApplication | undefined> {
    const created: LabeledApplication[] = [];

    for (let round = 0; round < 30; round++) {
        await collect();
        for (let attempt = 0; attempt < 200; attempt++) {
            const candidate: LabeledApplication = Gio.Application.new(
                "org.gtkx.Next",
                Gio.ApplicationFlags.DEFAULT_FLAGS,
            );
            created.push(candidate);
            if (addressOf(candidate) === address) {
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
    const address = (() => {
        const first: LabeledApplication = Gio.Application.new("org.gtkx.First", Gio.ApplicationFlags.DEFAULT_FLAGS);
        first.label = "first";

        return addressOf(first);
    })();
    const reused = await createApplicationAt(address);

    expect(reused).toBeDefined();
    expect(reused?.label).toBeUndefined();
    expect(reused?.getApplicationId()).toBe("org.gtkx.Next");
});
