import { expect, test } from "vitest";
import { runFixture } from "./helpers/fixture-process.js";

test("a program started without pipes writes to the standard output of the app that started it", async () => {
    const run = await runFixture("standard-streams.ts", []);

    expect(run).toMatchObject({ code: 0, signal: null, stdout: "written by the child\n" });
});
