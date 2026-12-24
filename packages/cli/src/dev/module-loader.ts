import { styleText } from "node:util";
import { isRecord, normalizeError } from "@gtkx/utils";
import { buildErrorMessage, createServerModuleRunner, type DevEnvironment, type EnvironmentModuleGraph } from "vite";
import { ESModulesEvaluator, type ModuleEvaluator, ssrModuleExportsKey } from "vite/module-runner";
import type { ModuleExports, ModuleLoader } from "../internal/module-loads.js";

type DevModuleLoader = ModuleLoader & {
    close: () => Promise<void>;
};

const COMMONJS_EXPORTS = "module.exports";

const getAccessors = (source: object): PropertyDescriptorMap =>
    Object.fromEntries(
        Object.entries(Object.getOwnPropertyDescriptors(source)).map(([name, { enumerable = false }]) => [
            name,
            { enumerable, get: (): unknown => Reflect.get(source, name) },
        ]),
    );

/**
 * Adds to the namespace Node gives a CommonJS module the properties of `module.exports` that Node does not find in its
 * source, which the build reads too. A thenable keeps Node's namespace, since loading the module would await it.
 */
const withCommonJsExports = (namespace: ModuleExports): ModuleExports => {
    const exports = namespace[COMMONJS_EXPORTS];

    if (!(isRecord(exports) || typeof exports === "function") || "then" in exports) {
        return namespace;
    }

    return Object.defineProperties(
        { __proto__: Reflect.getPrototypeOf(exports) },
        { ...getAccessors(exports), ...getAccessors(namespace) },
    );
};

/**
 * Makes each transform of the environment return the code last saved. Vite returns the older code of a module that was
 * saved while it was transformed, and every import that waits for that transform would run it.
 */
const transformSavedCode = (environment: DevEnvironment): void => {
    const { moduleGraph } = environment;
    const transformRequest = environment.transformRequest.bind(environment);

    environment.transformRequest = async (url) => {
        const module = await moduleGraph.getModuleByUrl(url);
        const invalidatedAt = module?.lastInvalidationTimestamp;
        const [transform] = await Promise.allSettled([transformRequest(url)]);

        if (module?.lastInvalidationTimestamp !== invalidatedAt) {
            return environment.transformRequest(url);
        }

        if (transform.status === "rejected") {
            throw transform.reason;
        }

        return transform.value;
    };
};

const createModuleEvaluator = (moduleGraph: EnvironmentModuleGraph): ModuleEvaluator => {
    const evaluator = new ESModulesEvaluator();

    return {
        startOffset: evaluator.startOffset,
        runInlinedModule: async (context, code, { id }) => {
            const module = moduleGraph.getModuleById(id);

            try {
                await evaluator.runInlinedModule(context, code);
            } catch (cause) {
                if (module) {
                    module.ssrError = normalizeError(cause);
                }

                throw cause;
            }

            if (module) {
                module.ssrModule = context[ssrModuleExportsKey];
            }
        },
        runExternalModule: async (url) =>
            withCommonJsExports((await evaluator.runExternalModule(url)) as ModuleExports),
    };
};

/**
 * Creates the loader of a dev session's modules. It loads them as Vite's `ssrLoadModule` does, except that every
 * property a CommonJS package exports can be imported by name, as in the build and in tests, and that a module saved
 * while Vite transforms it runs with the saved code.
 */
const createModuleLoader = (environment: DevEnvironment): DevModuleLoader => {
    transformSavedCode(environment);
    const runner = createServerModuleRunner(environment, {
        hmr: false,
        sourcemapInterceptor: false,
        evaluator: createModuleEvaluator(environment.moduleGraph),
    });

    return {
        load: async (url) => {
            const module = await environment.moduleGraph.getModuleByUrl(url);

            if (module?.ssrError != null) {
                throw module.ssrError;
            }

            try {
                return await runner.import<ModuleExports>(url);
            } catch (cause) {
                if (cause instanceof Error) {
                    const summary = styleText("red", `Error when evaluating SSR module ${url}: ${cause.message}`);
                    environment.logger.error(buildErrorMessage(cause, [summary]), { timestamp: true, error: cause });
                }

                throw cause;
            }
        },
        close: () => runner.close(),
    };
};

export { createModuleLoader, type DevModuleLoader };
