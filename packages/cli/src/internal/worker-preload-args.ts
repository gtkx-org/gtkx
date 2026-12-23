import { pathToFileURL } from "node:url";

const workerPreloadArgs = (workerDir: string): string[] => {
    const url = new URL("../worker-preload.js", import.meta.url);
    url.hash = pathToFileURL(workerDir).href;

    return ["--import", url.href];
};

export { workerPreloadArgs };
