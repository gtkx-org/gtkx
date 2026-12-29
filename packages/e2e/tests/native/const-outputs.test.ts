import type * as GLib from "@gtkx/gi/glib";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";
import { expectReleased } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-const-outputs-"));
const library = join(directory, "libgtkx-const-outputs.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const getter = (name: string, type: string, count = "") => `
    <function name="get_${name}" c:identifier="gtkx_const_outputs_get_${name}">
      <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
      <parameters>
        <parameter name="value" direction="out" caller-allocates="0" transfer-ownership="full">${type}</parameter>
        ${count}
      </parameters>
    </function>`;

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/const-outputs.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "ConstOutputs-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <include name="GLib" version="2.0"/>
       <namespace name="ConstOutputs" version="1.0" shared-library="${library}" c:identifier-prefixes="Gtkx"
         c:symbol-prefixes="gtkx_const_outputs">
         ${getter(
             "marks",
             '<array length="1" zero-terminated="0" c:type="const gint**"><type name="gint" c:type="gint"/></array>',
             `<parameter name="n_values" direction="out" caller-allocates="0" transfer-ownership="full">
                <type name="guint" c:type="guint*"/>
              </parameter>`,
         )}
         ${getter("name", '<type name="utf8" c:type="const gchar**"/>')}
         ${getter("date", '<type name="GLib.Date" c:type="const GDate**"/>')}
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["ConstOutputs-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const ConstOutputs = (await import(join(linkDir, "constoutputs", "index.js"))) as {
    getMarks: () => number[];
    getName: () => string;
    getDate: () => GLib.Date;
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("reads a const array and a const string a library keeps as often as it is asked", () => {
    expect([ConstOutputs.getMarks(), ConstOutputs.getMarks()]).toEqual([
        [3, 5, 8],
        [3, 5, 8],
    ]);

    expect([ConstOutputs.getName(), ConstOutputs.getName()]).toEqual(["studio-monitors", "studio-monitors"]);
});

test("reads a const record a library keeps after an earlier result of it is collected", async () => {
    const readDate = (): GLib.Date => {
        const date = ConstOutputs.getDate();
        expect([date.getDay(), date.getMonth(), date.getYear()]).toEqual([22, 12, 2026]);

        return date;
    };

    await expectReleased(() => [readDate()]);
    readDate();
});
