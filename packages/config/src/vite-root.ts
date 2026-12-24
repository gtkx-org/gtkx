import { resolve } from "node:path";

type RootConfig = {
    root?: string | undefined;
    test?: { root?: string | undefined } | undefined;
};

const viteProjectRoot = (config: RootConfig): string => resolve(config.test?.root ?? config.root ?? "");

export { viteProjectRoot };
