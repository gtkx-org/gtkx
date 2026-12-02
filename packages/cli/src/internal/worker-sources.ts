import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { BroadcastChannel } from "node:worker_threads";

const WORKER_SOURCES_CHANNEL = "gtkx:worker-sources";

type WorkerSource = {
    path: string;
    digest: string | null;
};

const openWorkerSources = (): BroadcastChannel => {
    const channel = new BroadcastChannel(WORKER_SOURCES_CHANNEL);
    channel.unref();

    return channel;
};

const readWorkerSource = (path: string): WorkerSource => ({
    path,
    digest: existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : null,
});

export { openWorkerSources, readWorkerSource, type WorkerSource };
