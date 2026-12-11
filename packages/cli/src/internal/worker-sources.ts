import { createHash } from "node:crypto";
import { BroadcastChannel } from "node:worker_threads";

const WORKER_SOURCES_CHANNEL = "gtkx:worker-sources";

type WorkerSource = {
    path: string;
    digest: string;
};

const openWorkerSources = (): BroadcastChannel => {
    const channel = new BroadcastChannel(WORKER_SOURCES_CHANNEL);
    channel.unref();

    return channel;
};

const digestFor = (contents: Uint8Array): string => createHash("sha256").update(contents).digest("hex");

export { digestFor, openWorkerSources, type WorkerSource };
