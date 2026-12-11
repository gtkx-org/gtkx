import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const DISPOSE_QUIT_FIXTURE = fileURLToPath(new URL("../fixtures/dispose-quit.ts", import.meta.url));
const TSX_LOADER = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;

describe("quit", () => {
    it("runs a registered class's dispose override with the objects its constructor created", async () => {
        const { stdout } = await promisify(execFile)(process.execPath, ["--import", TSX_LOADER, DISPOSE_QUIT_FIXTURE], {
            timeout: 30_000,
        });
        expect(stdout).toBe("disposed with 0 items");
    });
});
