import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { isBinding, recordShapes } from "./asan-shapes.ts";

const binary = `native.linux-${process.arch}-gnu.node`;
const binding = fileURLToPath(new URL(`../${binary}`, import.meta.url));
const instrumented = fileURLToPath(new URL(`../build/asan/${binary}`, import.meta.url));
const require = createRequire(import.meta.url);

/**
 * Select GTKX's instrumented binding without redirecting other NAPI addons used by the test runner, and record the
 * shape of every value it marshals.
 */
registerHooks({
    resolve(specifier, context, nextResolve) {
        const resolved = nextResolve(specifier, context);

        if (resolved.url.startsWith("file:") && fileURLToPath(resolved.url) === binding) {
            if (globalThis.gtkxNativeShapes === undefined) {
                const native: unknown = require(instrumented);
                if (!isBinding(native)) throw new Error(`${instrumented} is not GTKX's native binding`);
                Object.assign(native, recordShapes(native));
            }

            return nextResolve(instrumented, context);
        }

        return resolved;
    },
});
