import type { AddressInfo } from "node:net";
import { downloadFile } from "@gtkx/utils";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const CONTENTS = "packaging tool";

describe("downloadFile", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("downloads through the proxies that the environment names", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-download-"));
        const requests: string[] = [];

        await using proxy = createServer((request, response) => {
            requests.push(String(request.url));
            response.end(CONTENTS);
        });

        proxy.on("connect", (request, socket) => {
            requests.push(String(request.url));
            socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        });

        proxy.listen(0, "127.0.0.1");
        await once(proxy, "listening");
        const address = `http://127.0.0.1:${String((proxy.address() as AddressInfo).port)}`;

        for (const [name, value] of Object.entries({ HTTP_PROXY: address, HTTPS_PROXY: address, NO_PROXY: "" })) {
            vi.stubEnv(name, value);
            vi.stubEnv(name.toLowerCase(), value);
        }

        const download = (url: string) =>
            downloadFile({
                url,
                dest: join(directory.path, "tool"),
                label: "tool",
                digest: createHash("sha256").update(CONTENTS).digest("hex"),
            });

        await expect(download("https://downloads.example/tool")).rejects.toThrow();
        expect(readFileSync(await download("http://downloads.example/tool"), "utf8")).toBe(CONTENTS);
        expect(requests).toEqual(["downloads.example:443", "http://downloads.example/tool"]);
    });
});
