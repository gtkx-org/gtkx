import { mkdirSync, mkdtempDisposableSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { resolveGirPath, resolveStore, runCodegen } from "../src/index.js";

type Label = { readsNull: boolean; takesNull: boolean };

const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const IMPLEMENTS_LABELLED = '<implements name="Labelled"/>';
const IMPLEMENTS_LOCATED = '<implements name="Located"/>';

const labelMembers = (owner: string, { readsNull, takesNull }: Label) => `
    <method name="get_label" c:identifier="redeclared_${owner.toLowerCase()}_get_label">
      <return-value transfer-ownership="none" nullable="${Number(readsNull)}"><type name="utf8"/></return-value>
    </method>
    <method name="set_label" c:identifier="redeclared_${owner.toLowerCase()}_set_label">
      <return-value transfer-ownership="none"><type name="none"/></return-value>
      <parameters>
        <parameter name="label" transfer-ownership="none" nullable="${Number(takesNull)}"><type name="utf8"/></parameter>
      </parameters>
    </method>
    <property name="label" writable="1" getter="get_label" setter="set_label" transfer-ownership="none">
      <type name="utf8"/>
    </property>`;

const createProject = () => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-redeclared-"));
    mkdirSync(join(directory.path, "node_modules", "@gtkx"), { recursive: true });

    for (const name of ["runtime", "cairo", "native"]) {
        symlinkSync(join(workspace, "packages", name), join(directory.path, "node_modules", "@gtkx", name), "dir");
    }

    writeFileSync(join(directory.path, "package.json"), '{"name":"redeclared","version":"1.0.0","type":"module"}');

    return directory;
};

const classElement = (name: string, parent: string, members: string) => `
    <class name="${name}" parent="${parent}" glib:type-name="Redeclared${name}"
      glib:get-type="redeclared_${name.toLowerCase()}_get_type">${members}
    </class>`;

const generateRedeclared = async (root: string, elements: string) => {
    writeFileSync(
        join(root, "Redeclared-1.0.gir"),
        `<?xml version="1.0"?>
         <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
           xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
           <include name="GObject" version="2.0"/>
           <namespace name="Redeclared" version="1.0" shared-library="libgio-2.0.so.0"
             c:identifier-prefixes="Redeclared" c:symbol-prefixes="redeclared">
             ${elements}
           </namespace>
         </repository>`,
    );

    await runCodegen({ libraries: ["Redeclared-1.0"], girPath: resolveGirPath([root]), gi: resolveStore(root).gi });
};

const diagnostics = (root: string, source: string) => {
    const file = join(root, "consumer.ts");
    writeFileSync(file, source);

    const program = ts.createProgram([file], {
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: ["node"],
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });

    return ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
};

it("refuses a subclass property that can read null where the base property it redeclares cannot", async () => {
    using directory = createProject();
    const base = labelMembers("Base", { readsNull: false, takesNull: true });
    const child = labelMembers("Child", { readsNull: true, takesNull: true });

    await expect(
        generateRedeclared(
            directory.path,
            `${classElement("Base", "GObject.Object", base)}${classElement("Child", "Base", child)}`,
        ),
    ).rejects.toThrow();
});

it("types a redeclared property's setter with the subclass's own type", async () => {
    using directory = createProject();
    const base = labelMembers("Base", { readsNull: true, takesNull: true });
    const child = labelMembers("Child", { readsNull: false, takesNull: false });

    await generateRedeclared(
        directory.path,
        `${classElement("Base", "GObject.Object", base)}${classElement("Child", "Base", child)}`,
    );

    const consumer = `import type { Child } from "@gtkx/gi/redeclared";
        export const write = (child: Child): void => {
            child.label = "label";
            // @ts-expect-error the subclass's setter refuses null
            child.label = null;
        };`;

    expect(diagnostics(directory.path, consumer)).toEqual([]);
});

it("generates the subclasses of a class that narrows a property it redeclares", async () => {
    using directory = createProject();

    const labelled = `<interface name="Labelled" glib:type-name="RedeclaredLabelled"
        glib:get-type="redeclared_labelled_get_type">
        <prerequisite name="GObject.Object"/>${labelMembers("Labelled", { readsNull: true, takesNull: true })}
      </interface>`;

    const base = `${IMPLEMENTS_LABELLED}${labelMembers("Base", { readsNull: true, takesNull: true })}`;
    const child = `${IMPLEMENTS_LABELLED}${labelMembers("Child", { readsNull: false, takesNull: false })}`;

    await generateRedeclared(
        directory.path,
        `${labelled}${classElement("Base", "GObject.Object", base)}${classElement("Child", "Base", child)}` +
            classElement("GrandChild", "Child", IMPLEMENTS_LABELLED),
    );

    const consumer = `import type { GrandChild } from "@gtkx/gi/redeclared";
        export const write = (grandChild: GrandChild): void => {
            grandChild.label = "label";
            // @ts-expect-error the setter it inherits refuses null
            grandChild.label = null;
        };`;

    expect(diagnostics(directory.path, consumer)).toEqual([]);
});

it("keeps the property a class inherits over the class's own method of the same name", async () => {
    using directory = createProject();

    const located = `<interface name="Located" glib:type-name="RedeclaredLocated"
        glib:get-type="redeclared_located_get_type">
        <prerequisite name="GObject.Object"/>
        <property name="signals-location" writable="1" transfer-ownership="none"><type name="gboolean"/></property>
      </interface>`;

    const signalsLocation = `<method name="signals_location" c:identifier="redeclared_signals_location">
        <return-value transfer-ownership="none"><type name="gboolean"/></return-value>
      </method>`;

    await generateRedeclared(
        directory.path,
        `${located}${classElement("Proxy", "GObject.Object", IMPLEMENTS_LOCATED)}` +
            classElement("Location", "Proxy", signalsLocation) +
            classElement("NamedLocation", "Location", signalsLocation) +
            classElement("Implementer", "GObject.Object", `${IMPLEMENTS_LOCATED}${signalsLocation}`),
    );

    const consumer = `import type { Implementer, Located, Location, NamedLocation, Proxy } from "@gtkx/gi/redeclared";
        export const asProxies = (location: Location, named: NamedLocation): Proxy[] => [location, named];
        export const asLocated = (implementer: Implementer): Located => implementer;
        export const read = (location: Location, named: NamedLocation, implementer: Implementer): boolean[] => [
            location.signalsLocation,
            named.signalsLocation,
            implementer.signalsLocation,
        ];`;

    expect(diagnostics(directory.path, consumer)).toEqual([]);
});

it("keeps a class's method over an inherited property whose name an ancestor's method has", async () => {
    using directory = createProject();

    const visible = `<method name="visible" c:identifier="redeclared_visible">
        <return-value transfer-ownership="none"><type name="gboolean"/></return-value>
      </method>`;

    const visibleProperty = `<property name="visible" transfer-ownership="none"><type name="gboolean"/></property>`;

    await generateRedeclared(
        directory.path,
        classElement("Base", "GObject.Object", `${visible}${visibleProperty}`) + classElement("Child", "Base", visible),
    );

    const consumer = `import type { Child } from "@gtkx/gi/redeclared";
        export const read = (child: Child): boolean => child.visible();`;

    expect(diagnostics(directory.path, consumer)).toEqual([]);
});
