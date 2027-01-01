import type * as GObjectNamespace from "@gtkx/gi/gobject";
import type { AnyClass } from "@gtkx/utils";
import { registerClass } from "@gtkx/runtime";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";

type SubjectInterface = AnyClass & { __impl__: (impl: object) => { existsSync: () => boolean } };

const directory = mkdtempSync(join(tmpdir(), "gtkx-vfunc-answers-"));
const library = join(directory, "libgtkx-subject-exists.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const exists = `<return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>`;
const subject = `transfer-ownership="none"><type name="Subject" c:type="PolkitSubject*"/>`;

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/subject-exists.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "Polkit-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
       <include name="GObject" version="2.0"/>
       <namespace name="Polkit" version="1.0" shared-library="${library}" c:identifier-prefixes="Polkit"
         c:symbol-prefixes="polkit">
         <interface name="Subject" c:symbol-prefix="subject" c:type="PolkitSubject" glib:type-name="PolkitSubject"
           glib:get-type="polkit_subject_get_type" glib:type-struct="SubjectIface">
           <prerequisite name="GObject.Object"/>
           <virtual-method name="exists_sync" invoker="exists_sync" throws="1">
             ${exists}
             <parameters><instance-parameter name="subject" ${subject}</instance-parameter></parameters>
           </virtual-method>
           <method name="exists_sync" c:identifier="polkit_subject_exists_sync" throws="1">
             ${exists}
             <parameters><instance-parameter name="subject" ${subject}</instance-parameter></parameters>
           </method>
         </interface>
         <record name="SubjectIface" c:type="PolkitSubjectIface" glib:is-gtype-struct-for="Subject">
           <field name="parent_iface"><type name="GObject.TypeInterface" c:type="GTypeInterface"/></field>
           <field name="exists_sync">
             <callback name="exists_sync" throws="1">
               ${exists}
               <parameters><parameter name="subject" ${subject}</parameter></parameters>
             </callback>
           </field>
         </record>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["Polkit-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const GObject = (await import(join(linkDir, "gobject", "index.js"))) as typeof GObjectNamespace;

const { Subject } = (await import(join(linkDir, "polkit", "index.js"))) as {
    Subject: SubjectInterface;
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("a vfunc that answers a question returns false to the C caller without an error", () => {
    class Missing extends GObject.Object {
        vfuncExistsSync(): boolean {
            return false;
        }
    }

    const Registered = registerClass(Missing, { typeName: "GtkxMissingSubject", implements: [Subject] });
    expect(new Registered().existsSync()).toBe(false);
});
