/**
 * Runs an isolated lower-bound experiment for copying GLib scheduling policy into JavaScript, then
 * measures the runloop backend `@gtkx/native` installs: libuv under Node, or the Node-API backend
 * when a build of `hide-libuv.c` is preloaded.
 */
import { init, quit } from "@gtkx/native";
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

type PollDescriptor = { fd: number; events: number };
type Snapshot = { fds: PollDescriptor[]; timeout: number; ready: number };
type Updates = { fds: PollDescriptor[]; delay: number };
type Wakeups = { medianUs: number; p99Us: number };
type Benchmark = {
    run: (iterations: number, descriptors: number, busy: boolean, policy?: (snapshot: Snapshot) => Updates) => number;
    startWakeups: (iterations: number, descriptors: number) => void;
    finishWakeups: () => Wakeups | null;
    startBusy: () => number;
    stopBusy: (source: number) => number;
};

const policy = ({ fds, timeout, ready }: Snapshot): Updates => {
    const desired = new Map<number, number>();
    for (const { fd, events } of fds) {
        let mask = 0;
        if (events & 1) mask |= 1;
        if (events & 4) mask |= 2;
        if (events & (8 | 16)) mask |= 4;
        if (events & 2) mask |= 8;
        desired.set(fd, (desired.get(fd) ?? 0) | mask);
    }
    return {
        fds: Array.from(desired, ([fd, events]) => ({ fd, events: events || 4 })),
        delay: ready || timeout === 0 ? 0 : timeout,
    };
};

const median = (samples: number[]): number => {
    const sorted = samples.toSorted((left, right) => left - right);
    const value = sorted[Math.floor(sorted.length / 2)];
    if (value === undefined) throw new Error("The benchmark needs samples");
    return value;
};

using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-scheduler-benchmark-"));
const addon = join(directory.path, "scheduler.node");
const flags = execFileSync("pkg-config", ["--cflags", "--libs", "glib-2.0"], { encoding: "utf8" }).trim().split(/\s+/);
execFileSync("cc", [
    "-std=gnu11",
    "-O3",
    "-shared",
    "-fPIC",
    "-Wall",
    "-Wextra",
    "-Werror",
    `-I${resolve(dirname(process.execPath), "../include/node")}`,
    join(import.meta.dirname, "scheduler-benchmark.c"),
    "-o",
    addon,
    ...flags,
]);
const benchmark = createRequire(import.meta.url)(addon) as Benchmark;
const results = [];
for (const { descriptors, busy } of [
    { descriptors: 0, busy: false },
    { descriptors: 8, busy: false },
    { descriptors: 64, busy: false },
    { descriptors: 8, busy: true },
]) {
    const iterations = busy ? 100 : 10_000;
    benchmark.run(busy ? 5 : 1_000, descriptors, busy, undefined);
    benchmark.run(busy ? 5 : 1_000, descriptors, busy, policy);
    const native: number[] = [];
    const split: number[] = [];
    for (let sample = 0; sample < 5; sample++) {
        if (sample % 2 === 0) {
            native.push(benchmark.run(iterations, descriptors, busy, undefined));
            split.push(benchmark.run(iterations, descriptors, busy, policy));
        } else {
            split.push(benchmark.run(iterations, descriptors, busy, policy));
            native.push(benchmark.run(iterations, descriptors, busy, undefined));
        }
    }
    const nativeUs = median(native);
    const splitUs = median(split);
    results.push({ descriptors, busy, iterations, nativeUs, splitUs, extraUs: splitUs - nativeUs });
}
init(4);
const backend = readdirSync("/proc/self/task").some(
    (task) => readFileSync(`/proc/self/task/${task}/comm`, "utf8").trim() === "gtkx-glib-poll",
)
    ? "Node-API"
    : "libuv";
const wakeups = [];
for (const descriptors of [0, 8, 64]) {
    benchmark.startWakeups(1_000, descriptors);
    let result = benchmark.finishWakeups();
    while (result === null) {
        await delay(20);
        result = benchmark.finishWakeups();
    }
    wakeups.push({ descriptors, ...result });
}
const source = benchmark.startBusy();
const busyEnd = performance.now() + 500;
let turns = 0;
while (performance.now() < busyEnd) {
    await new Promise((resolve) => setImmediate(resolve));
    turns += 1;
}
const dispatches = benchmark.stopBusy(source);
quit(() => []);
const runloop = { backend, wakeups, busy: { dispatchesPerMs: dispatches / 500, immediatesPerMs: turns / 500 } };
process.stdout.write(
    `${JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, results, runloop }, null, 2)}\n`,
);
