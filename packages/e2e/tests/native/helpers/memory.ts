import { expect } from "vitest";
import { creditReleaseCheck } from "../../../../native/tools/asan-shapes.js";

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const drainGC = async (rounds = 3): Promise<void> => {
    const collect = globalThis.gc;

    if (collect === undefined) {
        throw new Error("Native E2E tests require --expose-gc");
    }

    for (let round = 0; round < rounds; round++) {
        await settle();
        collect();
        await settle();
    }
};

const didSettle = async (isSatisfied: () => boolean | Promise<boolean>, rounds = 30): Promise<boolean> => {
    for (let round = 0; round < rounds; round++) {
        if (await isSatisfied()) {
            return true;
        }

        await drainGC(1);
    }

    return isSatisfied();
};

const track = async (produce: () => Iterable<object> | PromiseLike<Iterable<object>>): Promise<WeakRef<object>[]> =>
    Array.from(await produce(), (value) => new WeakRef(value));

/**
 * Fails the test unless garbage collection releases every value `produce` returns. `produce` must keep no other
 * reference to them, so that a value that outlives it is one native code keeps alive, such as a GObject an extra
 * reference holds through its toggle reference.
 */
const expectReleased = async (produce: () => Iterable<object> | PromiseLike<Iterable<object>>): Promise<void> => {
    const references = await track(produce);

    expect(await didSettle(() => references.every((reference) => reference.deref() === undefined))).toBe(true);
    creditReleaseCheck();
};

export { didSettle, drainGC, expectReleased };
