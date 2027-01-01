import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, afterEach } from "vitest";

const STALL_LIMIT_MS = 60_000;
const dataHome = mkdtempSync(join(tmpdir(), "gtkx-e2e-data-"));

const WATCHDOG = `
const { writeSync } = require("node:fs");
const { workerData } = require("node:worker_threads");
const heartbeat = new Float64Array(workerData.heartbeat);

setInterval(() => {
    if (Date.now() - heartbeat[0] > workerData.limit) {
        writeSync(
            2,
            "The main thread of this test process stopped running JavaScript for " +
                workerData.limit / 1000 +
                " s, as when GTK blocks inside a native call, so its test can never finish.\\n",
        );
        process.kill(process.pid, "SIGKILL");
    }
}, 1000);
`;

const collectGarbage = (): void => {
    if (globalThis.gc) {
        globalThis.gc();
    }
};

const watchForStalls = (): void => {
    const heartbeat = new Float64Array(new SharedArrayBuffer(Float64Array.BYTES_PER_ELEMENT));

    const beat = (): void => {
        heartbeat[0] = Date.now();
    };

    beat();
    setInterval(beat, 1000).unref();
    new Worker(WATCHDOG, { eval: true, workerData: { heartbeat: heartbeat.buffer, limit: STALL_LIMIT_MS } }).unref();
};

process.env.GSETTINGS_BACKEND = "memory";
process.env.XDG_DATA_HOME = dataHome;
watchForStalls();
afterEach(collectGarbage);

afterAll(() => {
    rmSync(dataHome, { recursive: true, force: true });
});
