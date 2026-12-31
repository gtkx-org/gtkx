import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { json } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { parentPort } from "node:worker_threads";

type Packument = { "dist-tags": Record<string, string>; versions: Record<string, unknown> };
type StoredPackage = { tags: Map<string, string>; versions: Map<string, unknown> };

const VISIBILITY_DELAY_MS = 1000;
const packages = new Map<string, StoredPackage>();
const refused = new Set<string>();

const asPackument = ({ tags, versions }: StoredPackage): Packument => ({
    "dist-tags": Object.fromEntries(tags),
    versions: Object.fromEntries(versions),
});

const storePublished = async (stored: StoredPackage, published: Packument): Promise<void> => {
    await delay(VISIBILITY_DELAY_MS);

    for (const [version, manifest] of Object.entries(published.versions)) {
        stored.versions.set(version, manifest);
    }

    for (const [tag, version] of Object.entries(published["dist-tags"])) {
        stored.tags.set(tag, version);
    }
};

const respond = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = decodeURIComponent(request.url ?? "").slice(1);
    const [, tagged, tag] = /^-\/package\/(.+)\/dist-tags\/(.+)$/.exec(path) ?? [];
    const name = tagged ?? path;
    const stored: StoredPackage = packages.get(name) ?? { tags: new Map(), versions: new Map() };

    if (request.method === "PUT") {
        const body = await json(request);

        if (refused.delete(name)) {
            response.writeHead(403).end();

            return;
        }

        if (tag === undefined) {
            void storePublished(stored, body as Packument);
        } else {
            stored.tags.set(tag, body as string);
        }

        packages.set(name, stored);
    }

    response
        .writeHead(packages.has(name) ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(asPackument(stored)));
};

const server = createServer((request, response) => {
    void respond(request, response);
}).listen(0, "127.0.0.1");

parentPort?.on("message", (name: string) => {
    refused.add(name);
});

await once(server, "listening");
parentPort?.postMessage(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`);
