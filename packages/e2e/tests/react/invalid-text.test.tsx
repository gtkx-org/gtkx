import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-invalid-text-"));
const file = Gio.File.newForUri(`file://${directory}/caf%E9`);

beforeAll(() => {
    writeFileSync(Buffer.concat([Buffer.from(`${directory}/caf`), Buffer.from([0xe9])]), "");
});

afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
});

describe.skipIf(future.v3InvalidTextErrors)("text that is not valid UTF-8", () => {
    it("reads with replacement characters", () => {
        expect(GLib.uriUnescapeString("a%FF%FEb", null)).toBe("a\u{FFFD}\u{FFFD}b");
        expect(file.getPath()).toBe(`${directory}/caf\u{FFFD}`);
    });
});

describe.runIf(future.v3InvalidTextErrors)("text that is not valid UTF-8 with future.v3InvalidTextErrors", () => {
    it("throws from the call that returns it", () => {
        expect(() => GLib.uriUnescapeString("a%FF%FEb", null)).toThrow(TypeError);
        expect(() => file.getPath()).toThrow(TypeError);
        expect(() => GLib.filenameFromUri(file.getUri())).toThrow(TypeError);
        expect(() => file.queryInfo("standard::name", Gio.FileQueryInfoFlags.NONE, null).getName()).toThrow(TypeError);
    });

    it("leaves the file reachable by its URI and its parse name", () => {
        expect(file.queryExists(null)).toBe(true);
        expect(Gio.File.newForUri(file.getUri()).queryExists(null)).toBe(true);
        expect(Gio.File.parseName(file.getParseName()).queryExists(null)).toBe(true);
    });
});

describe("valid text", () => {
    it("reads as it is when it holds a replacement character", async () => {
        expect(GLib.uriUnescapeString("a%EF%BF%BDb", null)).toBe("a\u{FFFD}b");
        await render(<GtkLabel>{"caf\u{FFFD}"}</GtkLabel>);
        await expect(screen.findByText("caf\u{FFFD}")).resolves.toHaveProperty("label", "caf\u{FFFD}");
    });
});
