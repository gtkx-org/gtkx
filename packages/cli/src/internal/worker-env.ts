import type { MagicString } from "magic-string";
import type { EcmaScriptModule } from "oxc-parser";
import { readFileSync, writeFileSync } from "node:fs";
import { workerEnvPath } from "./worker-files.js";

type WorkerEnv = Record<string, unknown>;

const ENV_MODULE = "virtual:gtkx-worker-env";
const HASHBANG_RE = /^#!.*\n/;

const writeWorkerEnv = (workerDir: string, env: WorkerEnv): void => {
    writeFileSync(workerEnvPath(workerDir), JSON.stringify({ ...env, SSR: true }));
};

const readWorkerEnv = (workerDir: string): WorkerEnv =>
    JSON.parse(readFileSync(workerEnvPath(workerDir), "utf8")) as WorkerEnv;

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
