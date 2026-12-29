import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-opaque-handle-overrides-"));
const library = join(directory, "libgtkx-agent-registration.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const register = (name: string, identifier: string) => `
         <function name="${name}" c:identifier="${identifier}" throws="1">
           <return-value transfer-ownership="full" nullable="1"><type name="gpointer" c:type="gpointer"/></return-value>
           <parameters>
             <parameter name="object_path" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
           </parameters>
         </function>`;

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/agent-registration.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "PolkitAgent-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <namespace name="PolkitAgent" version="1.0" shared-library="${library}" c:identifier-prefixes="PolkitAgent"
         c:symbol-prefixes="polkit_agent">
         ${register("register", "polkit_agent_listener_register")}
         ${register("register_with_options", "polkit_agent_listener_register_with_options")}
         <function name="unregister" c:identifier="polkit_agent_listener_unregister">
           <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
           <parameters>
             <parameter name="registration_handle" transfer-ownership="none" nullable="1" allow-none="1">
               <type name="gpointer" c:type="gpointer"/>
             </parameter>
           </parameters>
         </function>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["PolkitAgent-1.0"],
    girPath: [directory],
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const PolkitAgent = (await import(join(linkDir, "polkitagent", "index.js"))) as {
    register: (objectPath: string) => unknown;
    registerWithOptions: (objectPath: string) => unknown;
    unregister: (registrationHandle: unknown) => void;
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("takes back each polkit registration handle once, and never a null one", () => {
    const handles = [PolkitAgent.register("/org/gtkx/Agent"), PolkitAgent.registerWithOptions("/org/gtkx/Agent")];

    for (const handle of handles) {
        PolkitAgent.unregister(handle);
        expect(() => PolkitAgent.unregister(handle)).toThrow();
    }

    expect(() => PolkitAgent.unregister(null)).toThrow();
});
