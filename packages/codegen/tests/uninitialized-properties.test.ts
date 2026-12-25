import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempDisposableSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveGirPath, resolveStore, runCodegen } from "../src/index.js";

const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const girPath = resolveGirPath(undefined);

const isInstalled = (library: string): boolean =>
    girPath.some((directory) => existsSync(join(directory, `${library}.gir`)));

/** The part of VTE's GIR that declares `Vte.Pty`, whose bindings load without GTK and so without a display. */
const VTE_GIR = `<?xml version="1.0"?>
    <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
      xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
      <include name="Gio" version="2.0"/>
      <namespace name="Vte" version="3.91" shared-library="libvte-2.91-gtk4.so.0" c:identifier-prefixes="Vte"
        c:symbol-prefixes="vte">
        <class name="Pty" c:symbol-prefix="pty" c:type="VtePty" parent="GObject.Object" glib:type-name="VtePty"
          glib:get-type="vte_pty_get_type">
          <implements name="Gio.Initable"/>
          <method name="get_fd" c:identifier="vte_pty_get_fd" glib:get-property="fd">
            <return-value transfer-ownership="none"><type name="gint" c:type="int"/></return-value>
            <parameters>
              <instance-parameter name="pty" transfer-ownership="none"><type name="Pty" c:type="VtePty*"/></instance-parameter>
            </parameters>
          </method>
          <property name="fd" writable="1" construct-only="1" transfer-ownership="none" getter="get_fd" default-value="-1">
            <type name="gint" c:type="gint"/>
          </property>
        </class>
      </namespace>
    </repository>`;

const createProject = async (library: string) => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-uninitialized-"));
    mkdirSync(join(directory.path, "node_modules", "@gtkx"), { recursive: true });
    for (const name of ["runtime", "cairo", "native"]) {
        symlinkSync(join(workspace, "packages", name), join(directory.path, "node_modules", "@gtkx", name), "dir");
    }
    writeFileSync(join(directory.path, "package.json"), '{"name":"uninitialized","version":"1.0.0","type":"module"}');
    if (library === "Vte-3.91") {
        writeFileSync(join(directory.path, "Vte-3.91.gir"), VTE_GIR);
    }
    await runCodegen({
        libraries: [library],
        girPath: resolveGirPath([directory.path], directory.path),
        gi: resolveStore(directory.path).gi,
    });
    return directory;
};

const READS: [library: string, module: string, className: string, properties: string[], given?: string][] = [
    ["Flatpak-1.0", "flatpak", "Transaction", ["noInteraction"]],
    ["GUPnP-1.6", "gupnp", "Context", ["server"]],
    ["GUPnP-1.6", "gupnp", "RootDevice", ["deviceType", "udn"]],
    ["UDisks-2.0", "udisks", "Client", ["manager"]],
    ["UPowerGlib-1.0", "upowerglib", "Client", ["daemonVersion", "lidIsClosed", "lidIsPresent", "onBattery"]],
    ["Vte-3.91", "vte", "Pty", ["fd"]],
    ["Vte-3.91", "vte", "Pty", ["fd"], "{ fd: 0 }"],
];

describe("a property whose getter reads what only init sets", () => {
    for (const [library, module, className, properties, given = "{}"] of READS) {
        it.skipIf(!isInstalled(library))(
            `throws on an uninitialized ${library} ${className} constructed from ${given} instead of ending the process`,
            async () => {
                using directory = await createProject(library);
                writeFileSync(
                    join(directory.path, "consumer.js"),
                    `import * as GObject from "@gtkx/gi/gobject";
                    import { ${className} } from "@gtkx/gi/${module}";
                    import { registerClass } from "@gtkx/runtime";
                    const Subclass = registerClass(class extends ${className} {}, { typeName: "GtkxUninitialized" });
                    const object = new Subclass(${given});
                    const doesThrow = (read) => {
                        try {
                            read();
                            return false;
                        } catch (error) {
                            return error instanceof Error;
                        }
                    };
                    const refused = ${JSON.stringify(properties)}.filter(
                        (name) => doesThrow(() => object[name]) && doesThrow(() => GObject.getProperty(object, name)),
                    );
                    console.log(JSON.stringify(refused));`,
                );
                const output = execFileSync(process.execPath, ["consumer.js"], {
                    cwd: directory.path,
                    encoding: "utf8",
                    stdio: "pipe",
                    timeout: 20_000,
                });

                expect(JSON.parse(output)).toEqual(properties);
            },
        );
    }
});
