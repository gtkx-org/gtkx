import { join } from "node:path";

type WorkerSource = {
    path: string;
    modifiedAt: number;
};

const workerConfigPath = (workerDir: string): string => join(workerDir, "config.js");

const workerEnvPath = (workerDir: string): string => join(workerDir, "env.json");

const workerSourcesPath = (workerDir: string): string => join(workerDir, "sources.jsonl");

export { workerConfigPath, workerEnvPath, type WorkerSource, workerSourcesPath };
