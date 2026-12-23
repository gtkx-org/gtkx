import { join } from "node:path";

type WorkerSource = {
    path: string;
    modifiedAt: number;
};

const workerConfigPath = (workerDir: string): string => join(workerDir, "config.js");

const workerSourcesPath = (workerDir: string): string => join(workerDir, "sources.jsonl");

export { workerConfigPath, type WorkerSource, workerSourcesPath };
