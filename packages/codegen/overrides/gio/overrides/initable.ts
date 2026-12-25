import type { AnyClass } from "@gtkx/runtime";
import { awaitInitialization, runInitialization } from "@gtkx/runtime/internal";

const INITIALIZERS = {
    init: runInitialization,
    initAsync: awaitInitialization,
    initFinish: runInitialization,
    newFinish: runInitialization,
    vfuncInit: runInitialization,
    vfuncInitFinish: runInitialization,
};

/**
 * Makes the methods that initialize an object record whether they succeed, since the other methods that a registered
 * class inherits from an initializable one throw until then.
 *
 * @internal Called by the generated `Gio.Initable` and `Gio.AsyncInitable` mixins.
 */
function extendInitable<T extends AnyClass>(layer: T): T {
    for (const [name, run] of Object.entries(INITIALIZERS)) {
        const initialize: unknown = Object.getOwnPropertyDescriptor(layer.prototype, name)?.value;

        if (typeof initialize === "function") {
            Object.defineProperty(layer.prototype, name, {
                value(this: object, ...args: unknown[]): unknown {
                    return run(this, (): unknown => Reflect.apply(initialize, this, args));
                },
                writable: true,
                configurable: true,
            });
        }
    }

    return layer;
}

export { extendInitable };
