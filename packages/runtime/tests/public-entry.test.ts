import * as runtime from "@gtkx/runtime";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

const PUBLIC_VALUES = [
    "CallbackMarshalError",
    "ClosureMarshalError",
    "TYPE_BOOLEAN",
    "TYPE_BOXED",
    "TYPE_CHAR",
    "TYPE_DOUBLE",
    "TYPE_ENUM",
    "TYPE_FLAGS",
    "TYPE_FLOAT",
    "TYPE_GTYPE",
    "TYPE_INT",
    "TYPE_INT64",
    "TYPE_INTERFACE",
    "TYPE_INVALID",
    "TYPE_LONG",
    "TYPE_NONE",
    "TYPE_OBJECT",
    "TYPE_PARAM",
    "TYPE_POINTER",
    "TYPE_STRING",
    "TYPE_UCHAR",
    "TYPE_UINT",
    "TYPE_UINT64",
    "TYPE_ULONG",
    "TYPE_UNICHAR",
    "TYPE_VARIANT",
    "ValueMarshalError",
    "callParent",
    "coerceObjectProperty",
    "createErrorDomain",
    "disconnectSignal",
    "getClassType",
    "getDeclaredPropertyName",
    "getInstanceType",
    "getSignalBaseName",
    "getWrapperClass",
    "installMixins",
    "isReadableProperty",
    "keepAlive",
    "offSignal",
    "onExit",
    "onSignal",
    "once",
    "onceSignal",
    "promisify",
    "quit",
    "registerClass",
    "signalForHandlerName",
    "trimFinish",
    "typeFromName",
    "typeInterfaces",
    "typeIsA",
    "typeName",
    "typeParent",
    "valueIsA",
    "withSignals",
];

const INTERNAL_VALUES = [
    "alloc",
    "callVfunc",
    "connectSignal",
    "emitSignal",
    "fromNative",
    "fromValue",
    "getHandle",
    "installInterfaces",
    "newObjectWithProperties",
    "read",
    "registerClassStruct",
    "registerConstructProperties",
    "registerInterface",
    "registerWrapperClass",
    "registerWrapperClassResolver",
    "resolveType",
    "setHandle",
    "t",
    "toArrayItems",
    "toClosure",
    "toHashTableEntries",
    "toNative",
    "toValueHandle",
    "tryToClosure",
    "tryToValueHandle",
    "wrapHandle",
    "write",
];

const INTERNAL_TYPES = [
    "ConstructBinding",
    "ConstructBindings",
    "Descriptor",
    "ExternalObject",
    "Field",
    "Handle",
    "StridedField",
    "WrapperClassResolver",
];

const NO_EXPORTED_MEMBER = new Set([2305, 2724]);

const directory = mkdtempSync(join(tmpdir(), "gtkx-public-entry-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const unresolvedImports = (specifiers: string[]): string[][] => {
    const names = [...INTERNAL_VALUES, ...INTERNAL_TYPES.map((name) => `type ${name}`)];
    const files = specifiers.map((specifier, index) => {
        const file = join(directory, `consumer-${index}.ts`);
        writeFileSync(file, `import { ${names.join(", ")} } from "${specifier}";\n`);

        return file;
    });
    const source = join(import.meta.dirname, "../src");
    const program = ts.createProgram(files, {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        paths: {
            "@gtkx/runtime": [join(source, "index.ts")],
            "@gtkx/runtime/internal": [join(source, "internal.ts")],
        },
    });

    return files.map((file) => {
        const consumer = program.getSourceFile(file);
        const text = consumer?.text ?? "";

        return ts
            .getPreEmitDiagnostics(program, consumer)
            .filter(({ code }) => NO_EXPORTED_MEMBER.has(code))
            .map(({ start = 0, length = 0 }) => text.slice(start, start + length))
            .sort();
    });
};

describe("the public entry", () => {
    it("exports only the listed values", () => {
        expect(Object.keys(runtime).sort()).toEqual(PUBLIC_VALUES);
    });

    it("exports no allocation, field writes or handle wrapping", () => {
        for (const name of ["alloc", "write", "t", "wrapHandle", "setHandle"]) {
            expect(runtime).not.toHaveProperty(name);
        }
    });

    it("exports no descriptor-taking signal connection, field reads or handle access", () => {
        for (const name of ["connectSignal", "emitSignal", "t", "read", "getHandle"]) {
            expect(runtime).not.toHaveProperty(name);
        }
    });

    it("does not compile an import of a name the internal entry exports instead", () => {
        const [publicEntry, internalEntry] = unresolvedImports(["@gtkx/runtime", "@gtkx/runtime/internal"]);

        expect(publicEntry).toEqual([...INTERNAL_VALUES, ...INTERNAL_TYPES].sort());
        expect(internalEntry).toEqual([]);
    }, 30_000);
});
