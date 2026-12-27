import { connectWayland } from "@gtkx/utils";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, onTestFinished } from "vitest";

const POINTER = 100;
const MOTION = 1;
const FRAME = 4;
const INPUT_EVENTS = 500;

/**
 * A compositor on a thread of its own, which reads what a client sends while the client is still sending. It answers
 * `wl_display.sync`, and counts the reads that end with a motion, before the frame that completes it.
 */
const COMPOSITOR = `
const { createServer } = require("node:net");
const { parentPort, workerData } = require("node:worker_threads");
let incomplete = 0;
createServer((socket) => {
    socket.on("data", (chunk) => {
        let last;
        for (let offset = 0; offset < chunk.length; offset += last.size) {
            const word = chunk.readUInt32LE(offset + 4);
            last = { object: chunk.readUInt32LE(offset), opcode: word & 0xffff, size: word >>> 16 };
            if (last.object === 1 && last.opcode === 0) {
                const done = Buffer.alloc(12);
                done.writeUInt32LE(chunk.readUInt32LE(offset + 8), 0);
                done.writeUInt32LE(12 << 16, 4);
                socket.write(done);
            }
        }
        incomplete += last.object === ${String(POINTER)} && last.opcode === ${String(MOTION)} ? 1 : 0;
    });
    socket.on("close", () => parentPort.postMessage(incomplete));
}).listen(workerData, () => parentPort.postMessage("listening"));
`;

it("sends requests made in the same turn to the compositor together", async () => {
    const directory = mkdtempSync(join(tmpdir(), "gtkx-wayland-client-"));
    const socketPath = join(directory, "wayland-0");
    const compositor = new Worker(COMPOSITOR, { eval: true, workerData: socketPath });
    onTestFinished(async () => {
        await compositor.terminate();
        rmSync(directory, { recursive: true });
    });
    await once(compositor, "message");
    const client = await connectWayland(socketPath, () => Promise.resolve(new Error("The compositor has gone")));

    for (let event = 0; event < INPUT_EVENTS; event++) {
        client.request(POINTER, MOTION, [event, 0, 0, 0, 0]);
        client.request(POINTER, FRAME, []);
        await client.roundtrip();
    }

    client.close();

    expect(await once(compositor, "message")).toEqual([0]);
});
