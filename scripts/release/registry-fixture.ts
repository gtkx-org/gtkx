import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { json } from "node:stream/consumers";
import { parentPort } from "node:worker_threads";

type Packument = { "dist-tags": Record<string, string>; versions: Record<string, unknown> };

const packages = new Map<string, Packument>();

const respond = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = decodeURIComponent(request.url ?? "").slice(1);
    const [, tagged, tag] = /^-\/package\/(.+)\/dist-tags\/(.+)$/.exec(path) ?? [];
    const name = tagged ?? path;
    const packument = packages.get(name) ?? { "dist-tags": {}, versions: {} };

    if (request.method === "PUT") {
        const body = await json(request);

        if (tag === undefined) {
            const published = body as Packument;
            Object.assign(packument.versions, published.versions);
            Object.assign(packument["dist-tags"], published["dist-tags"]);
        } else {
            packument["dist-tags"][tag] = body as string;
        }

        packages.set(name, packument);
    }

    response
        .writeHead(packages.has(name) ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(packument));
};

const server = createServer((request, response) => {
    void respond(request, response);
}).listen(0, "127.0.0.1");

await once(server, "listening");
parentPort?.postMessage(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`);
