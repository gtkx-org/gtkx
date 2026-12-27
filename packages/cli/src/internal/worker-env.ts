import type { MagicString } from "magic-string";
import { readFileSync, writeFileSync } from "node:fs";
import type { EcmaScriptModule } from "oxc-parser";
import { workerEnvPath } from "./worker-files.js";

type WorkerEnv = Record<string, unknown>;

/** The module whose default export is the `import.meta.env` of the workers and forked children of a project. */
const ENV_MODULE = "virtual:gtkx-worker-env";
const HASHBANG_RE = /^#!.*\n/;

/** Writes the `import.meta.env` that the worker preload serves to the workers and forked children of a project. */
const writeWorkerEnv = (workerDir: string, env: WorkerEnv): void => {
    writeFileSync(workerEnvPath(workerDir), JSON.stringify({ ...env, SSR: true }));
};

const readWorkerEnv = (workerDir: string): WorkerEnv =>
    JSON.parse(readFileSync(workerEnvPath(workerDir), "utf8")) as WorkerEnv;

/** Vitest keeps `import.meta.env` in `process.env`, where tests stub it and a boolean is a string, empty for `false`. */
const withProcessEnv = (env: WorkerEnv): WorkerEnv => ({
    ...env,
    ...Object.fromEntries(
        Object.entries(process.env).map(([name, value]) => [
            name,
            typeof env[name] === "boolean" ? Boolean(value) : value,
        ]),
    ),
});

const renderEnvModule = (env: WorkerEnv): string => `export default ${JSON.stringify(env)};`;

/** Makes a module that reads `import.meta.env` define it first, on its first line so that no line moves. */
const defineEnv = (edited: MagicString, { importMetas }: EcmaScriptModule): void => {
    const { original } = edited;

    if (importMetas.some(({ end }) => original.startsWith(".env", end))) {
        edited.appendLeft(
            HASHBANG_RE.exec(original)?.[0].length ?? 0,
            `import __gtkx_env__ from ${JSON.stringify(ENV_MODULE)}; import.meta.env = __gtkx_env__; `,
        );
    }
};

export { defineEnv, ENV_MODULE, readWorkerEnv, renderEnvModule, withProcessEnv, writeWorkerEnv };
