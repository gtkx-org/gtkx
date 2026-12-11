import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/released-objects.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

test("every use of an object released at exit throws, while quit runs teardown and after it returns", async () => {
    const { stdout, stderr } = await run(process.execPath, ["--import", loader, fixture], { timeout: 20_000 });
    const returned: unknown = JSON.parse(stdout);

    expect(returned).toEqual({ "during quit": [], "after quit": [] });
    expect(stderr).toBe("");
});
