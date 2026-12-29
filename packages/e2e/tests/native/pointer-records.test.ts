import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { runCodegen } from "../../../codegen/src/index.js";
import { drainGC } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-pointer-records-"));
const library = join(directory, "libgtkx-pointer-records.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const languageName = (languageTag: number): string | null => {
    const [, language] = GtkxTags.toScriptAndLanguage(1, languageTag);

    return language === null ? null : GtkxTags.languageToString(language);
};

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/pointer-records.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "GtkxTags-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <namespace name="GtkxTags" version="1.0" shared-library="${library}" c:identifier-prefixes="GtkxTags"
         c:symbol-prefixes="gtkx_tags">
         <record name="Language" c:type="GtkxTagsLanguage" disguised="1" pointer="1"/>
         <function name="to_script_and_language" c:identifier="gtkx_tags_to_script_and_language">
           <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
           <parameters>
             <parameter name="script_tag" transfer-ownership="none"><type name="guint32" c:type="guint32"/></parameter>
             <parameter name="language_tag" transfer-ownership="none"><type name="guint32" c:type="guint32"/></parameter>
             <parameter name="script" direction="out" caller-allocates="0" transfer-ownership="full" optional="1">
               <type name="guint32" c:type="guint32*"/>
             </parameter>
             <parameter name="language" direction="out" caller-allocates="1" transfer-ownership="none" nullable="1"
               optional="1">
               <type name="Language" c:type="GtkxTagsLanguage*"/>
             </parameter>
           </parameters>
         </function>
         <function name="language_to_string" c:identifier="gtkx_tags_language_to_string">
           <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
           <parameters>
             <parameter name="language" transfer-ownership="none">
               <type name="Language" c:type="GtkxTagsLanguage"/>
             </parameter>
           </parameters>
         </function>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["GtkxTags-1.0"],
    girPath: [directory],
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const GtkxTags = (await import(join(linkDir, "gtkxtags", "index.js"))) as {
    toScriptAndLanguage: (scriptTag: number, languageTag: number) => [number, object | null];
    languageToString: (language: object) => string;
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("a record GIR declares a pointer type returns the record the callee stores and leaves it to the callee", async () => {
    expect(GtkxTags.toScriptAndLanguage(7, 1)[0]).toBe(7);
    expect(languageName(1)).toBe("de");
    await drainGC();
    expect(languageName(1)).toBe("de");
});

test("a NULL the callee stores for a record GIR declares a pointer type reads as null", () => {
    expect(GtkxTags.toScriptAndLanguage(7, 0)).toEqual([7, null]);
});
