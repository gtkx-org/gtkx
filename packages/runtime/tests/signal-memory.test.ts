import * as Gio from "@gtkx/gi/gio";
import { expect, test } from "vitest";

const CONNECTIONS = 2000;
/** Collections in a row that must free nothing before the heap counts as settled. */
const IDLE_ROUNDS = 5;

const measureHeap = async (): Promise<number> => {
    if (globalThis.gc === undefined) {
        throw new Error("Signal memory tests require --expose-gc");
    }

    let smallest = Number.POSITIVE_INFINITY;

    for (let idle = 0; idle < IDLE_ROUNDS; idle++) {
        globalThis.gc();
        await new Promise((resolve) => setTimeout(resolve, 10));
        const used = process.memoryUsage().heapUsed;

        if (used < smallest) {
            smallest = used;
            idle = 0;
        }
    }

    return smallest;
};

test("a signal connection holds only what tells it from the other connections to its signal", async () => {
    const actions = Array.from({ length: CONNECTIONS }, () => new Gio.SimpleAction({ name: "action" }));
    const connect = (): void => {
        for (const action of actions) {
            action.connect("notify::enabled", () => undefined);
        }
    };
    connect();
    const before = await measureHeap();
    connect();
    const perConnection = ((await measureHeap()) - before) / CONNECTIONS;

    expect(perConnection).toBeLessThan(1000);
});
