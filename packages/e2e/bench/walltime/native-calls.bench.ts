import { test } from "vitest";
import { NATIVE_CALLS } from "../native-calls.js";

test("native calls", async ({ bench }) => {
    for (const [name, run] of NATIVE_CALLS) {
        await bench(name, run).run();
    }
});
