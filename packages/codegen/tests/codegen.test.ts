import type { Config, ControlledProp } from "@gtkx/config";
import { CONTROLLED_PROPS, defaultPropName } from "@gtkx/config/elements";
import { resolveExecutable, upperFirst } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { execFileSync } from "node:child_process";
import {
    closeSync,
    constants,
    cpSync,
    existsSync,
    lstatSync,
    mkdtempDisposableSync,
    mkdirSync,
    openSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { aroundAll, describe, expect, it, onTestFinished, vi } from "vitest";
import {
    loadApiReference,
    readGeneratedElements,
    readGeneratedLibraries,
    resolveGirPath,
    resolveStore,
    runCodegen,
} from "../src/index.js";
import {
    BASE_COMPILER_OPTIONS,
    ensureStoreLinks,
    generateBindings,
    resolveElementOptions,
    writeDocs,
} from "../src/internal.js";

const workspace = fileURLToPath(new URL("../../..", import.meta.url));

const TYPE_ONLY_MEMBERS = new Set([
    "__classStruct__",
    "__properties__",
    "__writableProperties__",
    "__signals__",
    "__signalEmit__",
    "__impl__",
]);

const postOffice = `<type name="Office" c:type="PostOffice*"/>`;
const sent = `<parameter name="result" transfer-ownership="none"><type name="Gio.AsyncResult" c:type="GAsyncResult*"/></parameter>`;
const nothing = `<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>`;
const FILE = '<type name="Gio.File" c:type="GFile*"/>';
const TEXT = '<type name="utf8" c:type="const gchar*"/>';
const NUMBER = '<type name="gint" c:type="int"/>';
const NULLABLE = 'nullable="1" allow-none="1"';
const LIBRARY_DIRECTORIES = ["/usr/lib64", "/usr/lib/x86_64-linux-gnu", "/usr/lib/aarch64-linux-gnu", "/usr/lib"];
const GLITTER_PLATFORM = `@gtkx/glitter-linux-${process.arch}-gnu`;

const gstreamerVersion = execFileSync(resolveExecutable("pkg-config"), ["--modversion", "gstreamer-1.0"], {
    encoding: "utf8",
}).trim();

const installRenderer = (modules: string) => {
    const source = join(workspace, "packages/react");
    const sourceModules = join(source, "node_modules");
    const siblings = join(modules, ".pnpm/@gtkx+react@0.0.0/node_modules");
    const target = join(siblings, "@gtkx/react");
    const { files } = JSON.parse(readFileSync(join(source, "package.json"), "utf8")) as { files: string[] };
    mkdirSync(target, { recursive: true });
    cpSync(join(source, "package.json"), join(target, "package.json"));

    for (const entry of files.filter((file) => !file.startsWith("!"))) {
        cpSync(join(source, entry), join(target, entry), { recursive: true });
    }

    const dependencies = readdirSync(sourceModules)
        .filter((entry) => !entry.startsWith("."))
        .flatMap((entry) =>
            entry.startsWith("@") ? readdirSync(join(sourceModules, entry)).map((name) => `${entry}/${name}`) : [entry],
        );

    for (const name of dependencies) {
        mkdirSync(dirname(join(siblings, name)), { recursive: true });
        symlinkSync(realpathSync(join(sourceModules, name)), join(siblings, name), "dir");
    }

    symlinkSync(relative(join(modules, "@gtkx"), target), join(modules, "@gtkx/react"), "dir");
};

const createProject = () => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-codegen-test-"));
    const modules = join(directory.path, "node_modules");
    mkdirSync(join(modules, "@gtkx"), { recursive: true });

    for (const name of ["runtime", "cairo", "native"]) {
        symlinkSync(join(workspace, "packages", name), join(modules, "@gtkx", name), "dir");
    }

    installRenderer(modules);

    for (const name of ["@types", "react", "csstype"]) {
        symlinkSync(join(workspace, "node_modules", name), join(modules, name), "dir");
    }

    writeFileSync(
        join(directory.path, "package.json"),
        '{"name":"codegen-consumer","version":"1.0.0","type":"module"}',
    );

    return directory;
};

const createNestedProject = (path: string): string => {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "package.json"), '{"name":"nested-consumer","version":"1.0.0","type":"module"}');

    return path;
};

const sourceDiagnostics = (giStoreDir: string, directory = "") => {
    const storeDir = realpathSync(giStoreDir);
    const sources = ts.sys.readDirectory(join(storeDir, directory), [".ts"]).filter((file) => !file.endsWith(".d.ts"));
    const { options } = ts.convertCompilerOptionsFromJson(BASE_COMPILER_OPTIONS, storeDir);
    const program = ts.createProgram(sources, { ...options, noEmit: true });

    return sources
        .flatMap((file) => ts.getPreEmitDiagnostics(program, program.getSourceFile(file)))
        .map(
            (diagnostic) =>
                `${diagnostic.file?.fileName ?? ""}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
        );
};

const runtimeImportNames = (path: string): string[] =>
    readFileSync(path, "utf8")
        .matchAll(/^import \{ (.+) \} from "@gtkx\/runtime(?:\/internal)?";$/gm)
        .flatMap(([, list = ""]) => list.split(", "))
        .map((entry) => entry.replace(/^type /, "").replace(/ as .+$/, ""))
        .toArray();

const getReferencedName = (node: ts.Node): ts.Node | undefined => {
    if (ts.isTypeReferenceNode(node)) {
        return node.typeName;
    }

    if (ts.isExpressionWithTypeArguments(node)) {
        return node.expression;
    }

    return ts.isTypeQueryNode(node) ? node.exprName : undefined;
};

const isTypeOnlyExport = (symbol: ts.Symbol) =>
    (symbol.declarations ?? []).some(
        (declaration) =>
            ts.isExportSpecifier(declaration) && (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly),
    );

const isDeclaredByOwner = (member: ts.Symbol, directory: string, owners: Set<string>) =>
    (member.declarations ?? []).some(
        (declaration) =>
            declaration.getSourceFile().fileName.startsWith(`${directory}/`) &&
            !(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Private) &&
            (ts.isClassDeclaration(declaration.parent) || ts.isInterfaceDeclaration(declaration.parent)) &&
            owners.has(declaration.parent.name?.text ?? ""),
    );

const isDocumentableMember = ({ name }: ts.Symbol) =>
    name !== "prototype" && !name.startsWith("__@") && !TYPE_ONLY_MEMBERS.has(name);

const getObjectMembers = (value: ts.Type) => {
    const isPrimitive =
        value.flags &
        (ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike);

    return isPrimitive || value.getCallSignatures().length > 0 ? [] : value.getProperties();
};

const declaresConstructor = (value: ts.Type, storeDir: string) =>
    (value.aliasTypeArguments?.[0] ?? value)
        .getConstructSignatures()
        .some((signature) => signature.declaration?.getSourceFile().fileName.startsWith(storeDir) === true);

const unresolvedBindingNames = (
    giStoreDir: string,
    reference: ReturnType<typeof loadApiReference>,
    namespaces: string[],
) => {
    const storeDir = realpathSync(giStoreDir);

    const directories = new Map(
        reference.namespaces().map((namespace) => [namespace.name, namespace.importPath.slice("@gtkx/gi/".length)]),
    );

    const declarationFile = (directory: string) => join(storeDir, directory, `${directory}.d.ts`);

    const program = ts.createProgram([...directories.values()].map(declarationFile), {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });

    const checker = program.getTypeChecker();

    const target = (symbol: ts.Symbol) =>
        symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;

    const moduleExports = (directory: string) => {
        const file = program.getSourceFile(declarationFile(directory));
        const moduleSymbol = file === undefined ? undefined : checker.getSymbolAtLocation(file);

        return moduleSymbol === undefined ? [] : checker.getExportsOfModule(moduleSymbol);
    };

    const exportedNames = new Map(
        [...directories].flatMap(([namespace, directory]) =>
            moduleExports(directory).map((symbol) => [target(symbol), `${namespace}.${symbol.name}`] as const),
        ),
    );

    const names = new Set<string>();

    const addTypeNames = (node: ts.Node): void => {
        const typeName = getReferencedName(node);
        const symbol = typeName === undefined ? undefined : checker.getSymbolAtLocation(typeName);
        const name = symbol === undefined ? undefined : exportedNames.get(target(symbol));

        if (name !== undefined) {
            names.add(name);
        }

        ts.forEachChild(node, addTypeNames);
    };

    const visitMembers = (node: ts.Node): void => {
        if (ts.isClassElement(node) || ts.isTypeElement(node)) {
            addTypeNames(node);
        } else {
            ts.forEachChild(node, visitMembers);
        }
    };

    const addValueNames = (directory: string, qualified: string, exported: ts.Symbol): void => {
        const symbol = target(exported);
        const value = checker.getTypeOfSymbol(symbol);
        const isClass = value.getConstructSignatures().length > 0;
        const owners = new Set([exported.name, `$${exported.name}`]);

        const members = isClass
            ? [...value.getProperties(), ...checker.getDeclaredTypeOfSymbol(symbol).getProperties()].filter((member) =>
                  isDeclaredByOwner(member, directory, owners),
              )
            : getObjectMembers(value);

        for (const member of members.filter(isDocumentableMember)) {
            names.add(`${qualified}.${member.name}`);
        }

        if (isClass && declaresConstructor(value, storeDir)) {
            names.add(`${qualified}.constructor`);
        }
    };

    for (const namespace of namespaces) {
        const directoryName = directories.get(namespace) ?? namespace;
        const directory = join(storeDir, directoryName);

        for (const file of program.getSourceFiles().filter((source) => source.fileName.startsWith(`${directory}/`))) {
            visitMembers(file);
        }

        for (const exported of moduleExports(directoryName)) {
            const qualified = `${namespace}.${exported.name}`;

            if (
                target(exported).flags & ts.SymbolFlags.Value &&
                !isTypeOnlyExport(exported) &&
                reference.lookup(qualified).outcome === "page"
            ) {
                addValueNames(directory, qualified, exported);
            }
        }
    }

    return [...names].filter((name) => reference.lookup(name).outcome === "notFound").toSorted();
};

const resolveFrom = (cwd: string, specifier: string) =>
    realpathSync(
        fileURLToPath(
            execFileSync(
                process.execPath,
                ["--input-type=module", "-e", `console.log(import.meta.resolve(${JSON.stringify(specifier)}))`],
                { cwd, encoding: "utf8", stdio: "pipe" },
            ).trim(),
        ),
    );

const diagnostics = (root: string, source: string, options: ts.CompilerOptions = {}) => {
    const file = join(root, "consumer.ts");
    writeFileSync(file, source);

    const program = ts.createProgram([file], {
        skipLibCheck: true,
        ...options,
        strict: true,
        noEmit: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });

    return ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
};

const emitLibrary = (root: string, source: string): void => {
    const file = join(root, "library.ts");
    writeFileSync(file, source);

    ts.createProgram([file], {
        strict: true,
        declaration: true,
        emitDeclarationOnly: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    }).emit();

    rmSync(file);
};

const expectedLines = (lines: string[], isAccepted: boolean): string[] =>
    isAccepted ? lines : lines.flatMap((line) => ["// @ts-expect-error", line]);

const consumerOutput = (root: string): unknown =>
    JSON.parse(
        execFileSync(process.execPath, ["consumer.ts"], {
            cwd: root,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
            env: { ...process.env, TMPDIR: root },
        }),
    );

const tasksParameter = (name: string, type: string, attributes = ""): string =>
    `<parameter name="${name}" transfer-ownership="none" ${attributes}>${type}</parameter>`;

const tasksStart = (name: string, identifier: string, before: string[], after: string[] = []): string => `
    <function name="${name}" c:identifier="${identifier}">
      ${nothing}
      <parameters>
        ${before.join("")}
        ${tasksParameter(
            "callback",
            '<type name="Gio.AsyncReadyCallback" c:type="GAsyncReadyCallback"/>',
            `${NULLABLE} scope="async" closure="${String(before.length + 1)}"`,
        )}
        ${tasksParameter("user_data", '<type name="gpointer" c:type="gpointer"/>', NULLABLE)}
        ${after.join("")}
      </parameters>
    </function>`;

const tasksFinish = (name: string, identifier: string, source: string, returned: string): string => `
    <function name="${name}" c:identifier="${identifier}" throws="1">
      <return-value transfer-ownership="full">${returned}</return-value>
      <parameters>
        ${source}
        ${sent}
      </parameters>
    </function>`;

const writeTasksGir = (root: string): string[] => {
    const file = tasksParameter("file", FILE);
    const priority = tasksParameter("io_priority", NUMBER);
    const isDone = '<type name="gboolean" c:type="gboolean"/>';

    const cancellable = tasksParameter(
        "cancellable",
        '<type name="Gio.Cancellable" c:type="GCancellable*"/>',
        NULLABLE,
    );

    writeFileSync(
        join(root, "Tasks-1.gir"),
        `<?xml version="1.0"?>
         <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
           xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
           <include name="Gio" version="2.0"/>
           <namespace name="Tasks" version="1" shared-library="libgio-2.0.so.0" c:identifier-prefixes="G"
             c:symbol-prefixes="g">
             ${tasksStart(
                 "new_tmp_dir_with_flags_async",
                 "g_file_new_tmp_dir_async",
                 [tasksParameter("template", TEXT), priority, cancellable],
                 [tasksParameter("flags", NUMBER)],
             )}
             ${tasksFinish("new_tmp_dir_with_flags_finish", "g_file_new_tmp_dir_finish", "", FILE)}
             ${tasksStart("file_copy", "g_file_copy_async", [
                 file,
                 tasksParameter("destination", FILE),
                 tasksParameter("flags", NUMBER),
                 priority,
                 cancellable,
                 tasksParameter("sender", TEXT, NULLABLE),
                 tasksParameter("note", TEXT, NULLABLE),
             ])}
             ${tasksFinish("file_copy_finish", "g_file_copy_finish", file, isDone)}
             ${tasksStart("file_delete_async", "g_file_delete_async", [file, priority, cancellable])}
             ${tasksFinish("file_delete_async_finish", "g_file_delete_finish", file, isDone)}
             ${tasksStart("file_make_directory", "g_file_make_directory_async", [
                 tasksParameter("file", FILE, NULLABLE),
                 priority,
                 cancellable,
             ])}
             ${tasksFinish("file_make_directory_finish", "g_file_make_directory_finish", file, isDone)}
           </namespace>
         </repository>`,
    );

    return resolveGirPath([root], root);
};

const deprecatedCalls = (root: string, source: string): boolean[] => {
    const file = join(root, "consumer.ts");
    writeFileSync(file, source);

    const program = ts.createProgram([file], {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });

    const checker = program.getTypeChecker();
    const calls: boolean[] = [];

    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
            const declaration = checker.getResolvedSignature(node)?.getDeclaration();
            calls.push(declaration !== undefined && ts.getJSDocDeprecatedTag(declaration) !== undefined);
        }

        ts.forEachChild(node, visit);
    };

    const consumer = program.getSourceFile(file);

    if (consumer !== undefined) {
        visit(consumer);
    }

    return calls;
};

const consumerExports = (root: string, source: string): { checker: ts.TypeChecker; exported: ts.Symbol[] } => {
    const file = join(root, "consumer.ts");
    writeFileSync(file, source);

    const program = ts.createProgram([file], {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });

    const checker = program.getTypeChecker();
    const consumer = program.getSourceFile(file);
    const symbol = consumer && checker.getSymbolAtLocation(consumer);

    return { checker, exported: symbol === undefined ? [] : checker.getExportsOfModule(symbol) };
};

const exportDocumentation = (root: string, source: string): Record<string, string> => {
    const { checker, exported } = consumerExports(root, source);

    return Object.fromEntries(
        exported.map((symbol) => [
            symbol.name,
            ts.displayPartsToString(checker.getAliasedSymbol(symbol).getDocumentationComment(checker)),
        ]),
    );
};

const propDocumentation = (root: string, source: string): Record<string, Record<string, string>[]> => {
    const { checker, exported } = consumerExports(root, source);

    const propsDocumentation = (props: ts.Symbol) =>
        Object.fromEntries(
            checker
                .getTypeOfSymbol(props)
                .getProperties()
                .map((prop) => [prop.name, ts.displayPartsToString(prop.getDocumentationComment(checker))]),
        );

    return Object.fromEntries(
        exported.map((symbol) => [
            symbol.name,
            checker
                .getTypeOfSymbol(symbol)
                .getCallSignatures()
                .flatMap((signature) => signature.getParameters().map(propsDocumentation)),
        ]),
    );
};

const signatureHelp = (root: string, source: string): { documentation: string; parameters: string[] }[] => {
    const file = join(root, "consumer.ts");
    writeFileSync(file, source);

    const options: ts.CompilerOptions = {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    };

    const service = ts.createLanguageService({
        getScriptFileNames: () => [file],
        getScriptVersion: () => "1",
        getScriptSnapshot: (name) => {
            const text = ts.sys.readFile(name);

            return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
        },
        getCurrentDirectory: () => root,
        getCompilationSettings: () => options,
        getDefaultLibFileName: ts.getDefaultLibFilePath,
        fileExists: (name) => ts.sys.fileExists(name),
        readFile: (name) => ts.sys.readFile(name),
    });

    const positions: number[] = [];

    const visit = (node: ts.Node): void => {
        if (ts.isNewExpression(node) && node.arguments !== undefined) {
            positions.push(node.arguments.pos);
        }

        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) {
            positions.push(node.arguments.pos);
        }

        ts.forEachChild(node, visit);
    };

    const consumer = service.getProgram()?.getSourceFile(file);

    if (consumer !== undefined) {
        visit(consumer);
    }

    return positions.map((position) => {
        const help = service.getSignatureHelpItems(file, position, undefined);
        const item = help?.items[help.selectedItemIndex];

        return {
            documentation: ts.displayPartsToString(item?.documentation),
            parameters: item?.parameters.map((parameter) => ts.displayPartsToString(parameter.documentation)) ?? [],
        };
    });
};

const receiverOptions = (descriptors: ts.ArrayLiteralExpression): ts.Expression | undefined => {
    const { parent } = descriptors;

    if (ts.isCallExpression(parent)) {
        const isCallback = parent.expression.getText() === "$t.callback" && parent.arguments[0] === descriptors;

        return isCallback ? parent.arguments[2] : undefined;
    }

    return ts.isPropertyAssignment(parent) && parent.name.getText() === "argDescriptors" ? parent.parent : undefined;
};

const isKeptFromReceiver = (descriptor: ts.PropertyAccessExpression): boolean => {
    const { parent } = descriptor;

    if (!ts.isArrayLiteralExpression(parent)) {
        return false;
    }

    const options = receiverOptions(parent);

    if (options === undefined || !ts.isObjectLiteralExpression(options)) {
        return false;
    }

    const index = String(parent.elements.indexOf(descriptor));

    return options.properties.filter(ts.isPropertyAssignment).some(({ name, initializer }) => {
        if (name.getText() === "hiddenArgs" && ts.isArrayLiteralExpression(initializer)) {
            return initializer.elements.some((element) => element.getText() === index);
        }

        return name.getText() === "userDataIndex" && initializer.getText() === index;
    });
};

const addressDescriptors = (giStoreDir: string): string[] =>
    ts.sys.readDirectory(realpathSync(giStoreDir), [".js"]).flatMap((file) => {
        const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
        const found: string[] = [];

        const visit = (node: ts.Node): void => {
            if (ts.isPropertyAccessExpression(node) && node.getText() === "$t.buffer" && !isKeptFromReceiver(node)) {
                const { line } = source.getLineAndCharacterOfPosition(node.getStart());
                found.push(`${file}:${String(line + 1)}`);
            }

            ts.forEachChild(node, visit);
        };

        visit(source);

        return found;
    });

const boundSymbols = (text: string): Map<string, string> =>
    new Map(
        text
            .matchAll(/const (\$\w+) = \/\* @__PURE__ \*\/ t\.fn\("[^"]*", "(\w+)"/g)
            .flatMap(([, name, symbol]) =>
                name === undefined || symbol === undefined ? [] : [[name, symbol] as const],
            ),
    );

const lengthPassingSymbols = (giStoreDir: string): string[] =>
    ts.sys.readDirectory(realpathSync(giStoreDir), [".js"]).flatMap((file) => {
        const text = readFileSync(file, "utf8");
        const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
        const symbols = boundSymbols(text);
        const passing: string[] = [];

        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node)) {
                const symbol = [node.expression, ...node.arguments].flatMap((part) =>
                    ts.isIdentifier(part) ? (symbols.get(part.text) ?? []) : [],
                )[0];

                if (symbol !== undefined && node.arguments.some((argument) => /\.length\b/.test(argument.getText()))) {
                    passing.push(symbol);
                }
            }

            ts.forEachChild(node, visit);
        };

        visit(source);

        return passing;
    });

const getEmittedArguments = (clause: ts.CaseClause): ts.Expression | undefined =>
    clause.statements
        .flatMap((statement) => (ts.isBlock(statement) ? [...statement.statements] : [statement]))
        .filter(ts.isReturnStatement)
        .map((statement) => statement.expression)
        .filter((expression) => expression !== undefined)
        .filter(ts.isCallExpression)
        .find((call) => call.expression.getText() === "$emitSignal")?.arguments[2];

const hasValue = (element: ts.Expression): boolean =>
    !ts.isObjectLiteralExpression(element) ||
    element.properties.some((property) => property.name?.getText() === "value");

const valuelessEmissionArguments = (giStoreDir: string): string[] =>
    ts.sys.readDirectory(realpathSync(giStoreDir), [".js"]).flatMap((file) => {
        const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
        const valueless: string[] = [];

        const visit = (node: ts.Node): void => {
            const args = ts.isCaseClause(node) ? getEmittedArguments(node) : undefined;

            if (ts.isCaseClause(node) && args !== undefined && ts.isArrayLiteralExpression(args)) {
                const indices = args.elements.flatMap((element, index) => (hasValue(element) ? [] : [index]));
                valueless.push(...indices.map((index) => `${node.expression.getText()}:${String(index)}`));
            }

            ts.forEachChild(node, visit);
        };

        visit(source);

        return valueless;
    });

const doc = (text: string) => `<doc xml:space="preserve">${text}</doc>`;

const cents = `<parameter name="cents" direction="out" caller-allocates="0" transfer-ownership="full">
    ${doc("location to store the postage")}<type name="gint" c:type="gint*"/>
</parameter>`;

const weighedParcel = `<return-value transfer-ownership="none">
    ${doc("the weight in grams")}<type name="gint" c:type="gint"/>
</return-value>`;

const parcel = `<parameter name="parcel" transfer-ownership="none">
    ${doc("the parcel on the scale")}<type name="utf8" c:type="const gchar*"/>
</parameter>`;

const sending = (userData: number) => `<parameter name="cancellable" transfer-ownership="none" nullable="1">
    ${doc("optional #GCancellable object, %NULL to ignore")}<type name="Gio.Cancellable" c:type="GCancellable*"/>
</parameter>
<parameter name="callback" transfer-ownership="none" nullable="1" scope="async" closure="${userData}">
    <type name="Gio.AsyncReadyCallback" c:type="GAsyncReadyCallback"/>
</parameter>
<parameter name="user_data" transfer-ownership="none" nullable="1"><type name="gpointer" c:type="gpointer"/></parameter>`;

const receipt = `<return-value transfer-ownership="full">${doc("the receipt")}<type name="utf8" c:type="gchar*"/></return-value>`;

const sendDocumentation = doc(`Sends the parcel, and eventually calls @callback.

When the operation is finished, @callback will be called. You can then call post_office_send_finish() to get the
receipt. The @callback will be called when the parcel arrives.`);

const officeMethod = (name: string, contents: string, parameters: string, attributes = "") =>
    `<method name="${name}" c:identifier="post_office_${name}" ${attributes}>${contents}<parameters>
        <instance-parameter name="self" transfer-ownership="none">${postOffice}</instance-parameter>${parameters}
    </parameters></method>`;

const officeVfunc = (name: string, contents: string, parameters: string, attributes = "") =>
    `<virtual-method name="${name}" ${attributes}>${contents}<parameters>
        <instance-parameter name="self" transfer-ownership="none">${postOffice}</instance-parameter>${parameters}
    </parameters></virtual-method>`;

const officeSlot = (name: string, returnValue: string, parameters: string, attributes = "") =>
    `<field name="${name}"><callback name="${name}" ${attributes}>${returnValue}<parameters>
        <parameter name="self" transfer-ownership="none">${postOffice}</parameter>${parameters}
    </parameters></callback></field>`;

const POST_GIR = `<?xml version="1.0"?>
    <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
      xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
      <include name="Gio" version="2.0"/>
      <namespace name="Post" version="1.0" shared-library="libgio-2.0.so.0"
        c:identifier-prefixes="Post" c:symbol-prefixes="post">
        <class name="Office" c:symbol-prefix="office" c:type="PostOffice" parent="GObject.Object"
          glib:type-name="PostOffice" glib:get-type="post_office_get_type" glib:type-struct="OfficeClass">
          ${officeMethod("send_async", `${sendDocumentation}${nothing}`, sending(2))}
          ${officeMethod("send_finish", receipt, sent, 'throws="1"')}
          ${officeMethod(
              "adopt",
              `${doc("Adopts a line. This function takes ownership of @line_fd; you must not close it after this call.")}${nothing}`,
              `<parameter name="line_fd" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter>`,
          )}
          ${officeMethod(
              "keep",
              `${doc("Keeps a parcel. This function takes ownership of @parcel.")}${nothing}`,
              parcel,
          )}
          ${officeVfunc("send_async", `${sendDocumentation}${nothing}`, sending(2))}
          ${officeVfunc("send_finish", receipt, sent, 'throws="1"')}
          ${officeVfunc("weigh", `${doc("Weighs a parcel.")}${weighedParcel}`, `${parcel}${cents}`, 'throws="1"')}
          <glib:signal name="weighed" when="last">${weighedParcel}<parameters>${cents}</parameters></glib:signal>
        </class>
        <record name="OfficeClass" c:type="PostOfficeClass" glib:is-gtype-struct-for="Office">
          <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
          ${officeSlot("send_async", nothing, sending(3))}
          ${officeSlot("send_finish", receipt, sent, 'throws="1"')}
          ${officeSlot("weigh", weighedParcel, `${parcel}${cents}`, 'throws="1"')}
        </record>
      </namespace>
    </repository>`;

const unboundGir = (attributes: string) => `<?xml version="1.0"?>
    <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
      xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
      <include name="GObject" version="2.0"/>
      <namespace name="Unbound" version="1.0" ${attributes} c:identifier-prefixes="G" c:symbol-prefixes="g">
        <interface name="ListModel" c:type="GListModel" glib:type-name="GListModel" glib:get-type="g_list_model_get_type">
          <prerequisite name="GObject.Object"/>
          <method name="get_n_items" c:identifier="g_list_model_get_n_items">
            <return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>
            <parameters>
              <instance-parameter name="list" transfer-ownership="none"><type name="ListModel" c:type="GListModel*"/></instance-parameter>
            </parameters>
          </method>
        </interface>
        <class name="ListStore" c:type="GListStore" parent="GObject.Object" glib:type-name="GListStore"
          glib:get-type="g_list_store_get_type">
          <implements name="ListModel"/>
          <constructor name="new" c:identifier="g_list_store_new">
            <return-value transfer-ownership="full"><type name="ListStore" c:type="GListStore*"/></return-value>
            <parameters>
              <parameter name="item_type" transfer-ownership="none"><type name="GType" c:type="GType"/></parameter>
            </parameters>
          </constructor>
        </class>
        <function name="dbus_is_name" c:identifier="g_dbus_is_name">
          <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
          <parameters>
            <parameter name="string" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
          </parameters>
        </function>
      </namespace>
    </repository>`;

const writeUnboundGir = (directory: string, attributes = ""): string => {
    const gir = join(directory, "share/gir-1.0/Unbound-1.0.gir");
    mkdirSync(dirname(gir), { recursive: true });
    writeFileSync(gir, unboundGir(attributes));

    return gir;
};

const compileTypelib = (gir: string, directory: string, sharedLibrary?: string): string => {
    const typelib = join(directory, basename(gir).replace(/\.gir$/, ".typelib"));
    const library = sharedLibrary === undefined ? [] : ["--shared-library", sharedLibrary];
    mkdirSync(directory, { recursive: true });
    execFileSync(resolveExecutable("g-ir-compiler"), [gir, "-o", typelib, ...library], { stdio: "pipe" });

    return typelib;
};

const installedLibrary = (soname: string): string => {
    const path = LIBRARY_DIRECTORIES.map((directory) => join(directory, soname)).find(existsSync);

    if (path === undefined) {
        throw new Error(`${soname} is not installed in a system library directory`);
    }

    return realpathSync(path);
};

const opensPixbuf = (cwd: string): boolean => {
    const maps = execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `import "@gtkx/gi/gobject";
            import { readFileSync } from "node:fs";
            process.stdout.write(readFileSync("/proc/self/maps", "utf8"));`,
        ],
        { cwd, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
    );

    return maps.includes("libgdk_pixbuf-2.0");
};

const refusesInvalidText = (cwd: string): boolean => {
    const result = execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `import { uriUnescapeString } from "@gtkx/gi/glib";
            const read = () => {
                try {
                    return uriUnescapeString("caf%E9", null);
                } catch (error) {
                    return error;
                }
            };
            process.stdout.write(String(read() instanceof TypeError));`,
        ],
        { cwd, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
    );

    return result === "true";
};

const runUnbound = (cwd: string): unknown =>
    JSON.parse(
        execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import { Object as GObject } from "@gtkx/gi/gobject";
                import { ListStore, dbusIsName } from "@gtkx/gi/unbound";
                console.log(JSON.stringify([ListStore.new(GObject).getNItems(), dbusIsName("org.gtkx.Unbound")]));`,
            ],
            { cwd, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
        ),
    );

const writeProgramGir = (dir: string, library: string, include: string): void => {
    const [name = "", version = ""] = library.split("-");
    const [includedName = "", includedVersion = ""] = include.split("-");
    mkdirSync(dir, { recursive: true });

    writeFileSync(
        join(dir, `${library}.gir`),
        `<?xml version="1.0"?>
         <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
           xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
           <include name="${includedName}" version="${includedVersion}"/>
           <namespace name="${name}" version="${version}" shared-library="libglib-2.0.so.0"
             c:identifier-prefixes="${name}" c:symbol-prefixes="${name.toLowerCase()}">
             <function name="get_glitter_name" c:identifier="g_get_prgname">
               <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
             </function>
           </namespace>
         </repository>`,
    );
};

const installGlitter = (root: string, version: string, libraries: Record<string, string>): void => {
    for (const name of ["@gtkx/glitter", GLITTER_PLATFORM]) {
        const directory = join(root, "node_modules", name);
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, "package.json"), JSON.stringify({ name, version }));
    }

    for (const [library, folder] of Object.entries(libraries)) {
        writeProgramGir(join(root, "node_modules", GLITTER_PLATFORM, folder), library, "GLib-2.0");
    }
};

describe("generated bindings", () => {
    it("generates MatchInfo consumers through regex methods and callbacks", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { type MatchInfo, type Regex, RegexMatchFlags } from "@gtkx/gi/glib";
                declare const regex: Regex;
                const [matched, info]: [boolean, MatchInfo] = regex.match("hello", RegexMatchFlags.DEFAULT);
                export const fetched: string | null = info.fetch(0);
                export const replaced: string = regex.replaceEval(
                    "hello", 0, RegexMatchFlags.DEFAULT,
                    (match: MatchInfo, result) => {
                        result.append(match.fetch(0) ?? "");
                        return false;
                    },
                );
                export { matched };`,
            ),
        ).toEqual([]);
    });

    it("generates logSetWriterFunc for a writer that receives the fields by name", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            const decoder = new TextDecoder();
            const written: [GLib.LogLevelFlags, string | null][] = [];
            export const refused = (): void => {
                // @ts-expect-error a writer receives the fields by name, not as GLib.LogField records
                GLib.logSetWriterFunc((_logLevel: GLib.LogLevelFlags, _fields: GLib.LogField[]) => GLib.LogWriterOutput.HANDLED);
            };
            GLib.logSetWriterFunc((logLevel, fields: Record<string, Uint8Array<ArrayBuffer> | null>) => {
                written.push([logLevel, fields.MESSAGE ? decoder.decode(fields.MESSAGE) : null]);
                return GLib.LogWriterOutput.HANDLED;
            });
            GLib.logVariant(
                "Consumer",
                GLib.LogLevelFlags.LEVEL_WARNING,
                new GLib.Variant("a{sv}", { MESSAGE: new GLib.Variant("s", "written") }),
            );
            GLib.logSetWriterDefault();
            console.log(JSON.stringify(written));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([[16, "written"]]);
    });

    it("omits closure and parameter reference sinking from generated consumers", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GObject-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { Closure, ParamSpec } from "@gtkx/gi/gobject";
                declare const closure: Closure;
                declare const spec: ParamSpec;
                closure.sink();
                spec.sink();`,
            ),
        ).toEqual([
            expect.stringContaining("Property 'sink' does not exist on type 'Closure'"),
            expect.stringContaining("Property 'sink' does not exist on type 'ParamSpec'"),
        ]);
    });

    it("takes a function for every closure parameter and property and passes received closures as closures", async () => {
        using directory = createProject();
        const closure = `<type name="GObject.Closure" c:type="GClosure*"/>`;

        writeFileSync(
            join(directory.path, "Hooks-1.0.gir"),
            `<?xml version="1.0"?>
            <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
              xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
              <include name="GObject" version="2.0"/>
              <namespace name="Hooks" version="1.0" shared-library="libhooks.so" c:identifier-prefixes="Hooks" c:symbol-prefixes="hooks">
                <callback name="ClosureFunc" c:type="HooksClosureFunc">
                  <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                  <parameters>
                    <parameter name="closure" transfer-ownership="none">${closure}</parameter>
                  </parameters>
                </callback>
                <class name="Hook" c:type="HooksHook" parent="GObject.Object" glib:type-name="HooksHook" glib:get-type="hooks_hook_get_type">
                  <constructor name="new" c:identifier="hooks_hook_new">
                    <return-value transfer-ownership="full"><type name="Hook" c:type="HooksHook*"/></return-value>
                    <parameters>
                      <parameter name="closure" transfer-ownership="none">${closure}</parameter>
                    </parameters>
                  </constructor>
                  <method name="keep" c:identifier="hooks_hook_keep">
                    <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                    <parameters>
                      <instance-parameter name="self" transfer-ownership="none"><type name="Hook" c:type="HooksHook*"/></instance-parameter>
                      <parameter name="closure" transfer-ownership="full" nullable="1">${closure}</parameter>
                    </parameters>
                  </method>
                  <property name="closure" readable="0" writable="1" construct-only="1" transfer-ownership="none">${closure}</property>
                  <property name="fallback" writable="1" transfer-ownership="none">${closure}</property>
                </class>
              </namespace>
            </repository>`,
        );

        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Hooks-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
            jsx,
        });

        expect(sourceDiagnostics(gi.storeDir, "hooks")).toEqual([]);

        const consumer = `import type * as GObject from "@gtkx/gi/gobject";
            import * as Hooks from "@gtkx/gi/hooks";
            import { HooksHook } from "@gtkx/jsx/hooks";
            import { createElement } from "react";
            declare const closure: GObject.Closure;
            declare const received: Parameters<Hooks.ClosureFunc>[0];
            const hook = Hooks.Hook.new((value: number) => value + 1);
            hook.keep(() => {});
            hook.keep(closure);
            hook.keep(null);
            hook.fallback = () => 0;
            hook.fallback = closure;
            export const kept = [
                new Hooks.Hook({ closure: (source: Hooks.Hook) => source }),
                createElement(HooksHook, { closure: () => 0, fallback: closure }),
            ];
            export const read: GObject.Closure | null = hook.fallback;
            export const passed: GObject.Closure = received;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "hooks", "hooks.js"), "utf8");
        expect(module.match(/isClosureInvoked: true/gu)).toHaveLength(2);
    });

    it("takes a function for every closure a callback, vfunc or signal handler gives C", async () => {
        using directory = createProject();
        const closure = `<type name="GObject.Closure" c:type="GClosure*"/>`;

        const closureOut = `<parameter name="closure" direction="out" caller-allocates="0" transfer-ownership="full">
            <type name="GObject.Closure" c:type="GClosure**"/></parameter>`;

        const name = `<parameter name="name" transfer-ownership="none"><type name="utf8" c:type="const char*"/></parameter>`;
        const returnsClosure = `<return-value transfer-ownership="full">${closure}</return-value>`;
        const returnsNothing = `<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>`;
        const scope = `<type name="Scope" c:type="FactoriesScope*"/>`;
        const source = `<type name="Source" c:type="FactoriesSource*"/>`;

        writeFileSync(
            join(directory.path, "Factories-1.0.gir"),
            `<?xml version="1.0"?>
            <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
              xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
              <include name="GObject" version="2.0"/>
              <namespace name="Factories" version="1.0" shared-library="libfactories.so" c:identifier-prefixes="Factories" c:symbol-prefixes="factories">
                <callback name="ClosureFunc" c:type="FactoriesClosureFunc">
                  ${returnsClosure}
                  <parameters>${name}${closureOut}</parameters>
                </callback>
                <interface name="Scope" c:type="FactoriesScope" glib:type-name="FactoriesScope" glib:get-type="factories_scope_get_type" glib:type-struct="ScopeInterface">
                  <prerequisite name="GObject.Object"/>
                  <virtual-method name="create_closure">
                    ${returnsClosure}
                    <parameters><instance-parameter name="self" transfer-ownership="none">${scope}</instance-parameter>${name}</parameters>
                  </virtual-method>
                </interface>
                <record name="ScopeInterface" c:type="FactoriesScopeInterface" glib:is-gtype-struct-for="Scope">
                  <field name="g_iface"><type name="GObject.TypeInterface" c:type="GTypeInterface"/></field>
                  <field name="create_closure"><callback name="create_closure">
                    ${returnsClosure}
                    <parameters><parameter name="self" transfer-ownership="none">${scope}</parameter>${name}</parameters>
                  </callback></field>
                </record>
                <class name="Source" c:type="FactoriesSource" parent="GObject.Object" glib:type-name="FactoriesSource" glib:get-type="factories_source_get_type" glib:type-struct="SourceClass">
                  <virtual-method name="fill">
                    ${returnsNothing}
                    <parameters><instance-parameter name="self" transfer-ownership="none">${source}</instance-parameter>${closureOut}</parameters>
                  </virtual-method>
                  <glib:signal name="resolve" when="last">
                    ${returnsClosure}
                    <parameters>${name}</parameters>
                  </glib:signal>
                </class>
                <record name="SourceClass" c:type="FactoriesSourceClass" glib:is-gtype-struct-for="Source">
                  <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
                  <field name="fill"><callback name="fill">
                    ${returnsNothing}
                    <parameters><parameter name="self" transfer-ownership="none">${source}</parameter>${closureOut}</parameters>
                  </callback></field>
                </record>
              </namespace>
            </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Factories-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "factories")).toEqual([]);

        const consumer = `import * as GObject from "@gtkx/gi/gobject";
            import * as Factories from "@gtkx/gi/factories";
            import { registerClass } from "@gtkx/runtime";
            declare const closure: GObject.Closure;
            class ScopeBase extends GObject.Object implements Factories.ScopeImpl {
                vfuncCreateClosure(name: string) {
                    return name === "kept" ? closure : (value: number) => value + 1;
                }
            }
            class SourceBase extends Factories.Source {
                override vfuncFill() {
                    return () => 0;
                }
            }
            const Source = registerClass(SourceBase, { typeName: "FactoriesConsumerSource" });
            const make: Factories.ClosureFunc = (name) => [() => name, closure];
            new Source().connect("resolve", (name) => () => name);
            export const kept = [registerClass(ScopeBase, { typeName: "FactoriesConsumerScope", implements: [Factories.Scope] }), make];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("honors the requested store lock timeout and generates after the lock is released", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const storeRoot = dirname(gi.storeDir);
        mkdirSync(storeRoot, { recursive: true });
        const lockFd = openSync(storeRoot, constants.O_RDONLY | constants.O_DIRECTORY);

        const options = {
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            lockTimeoutMs: 25,
        };

        try {
            execFileSync("flock", ["--exclusive", "3"], { stdio: ["ignore", "ignore", "ignore", lockFd] });
            await expect(runCodegen(options)).rejects.toThrow();
        } finally {
            closeSync(lockFd);
        }

        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });
        expect(readGeneratedLibraries(gi.storeDir)).toBeDefined();
    });

    it("generates missing bindings once for the projects that start together", async () => {
        using directory = createProject();
        const projects = [directory.path, createNestedProject(join(directory.path, "consumer"))];
        const regenerations: { isMissing: boolean }[] = [];

        const generate = (cwd: string, isForced: boolean) =>
            generateBindings({
                cwd,
                config: {},
                isForced,
                onRegenerate: (isMissing) => {
                    regenerations.push({ isMissing });
                },
            });

        const results = await Promise.all(projects.map((cwd) => generate(cwd, false)));
        expect(results.filter(({ isRegenerated }) => isRegenerated)).toHaveLength(1);
        expect(regenerations).toEqual([{ isMissing: true }]);
        expect(await generate(directory.path, true)).toMatchObject({ isRegenerated: true });
        expect(regenerations).toEqual([{ isMissing: true }, { isMissing: false }]);
    });

    it("generates upstream GIR declarations, checks consumers and reuses fresh output", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const options = { libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi };
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });
        expect(readGeneratedLibraries(gi.storeDir)).toBeDefined();

        expect(
            diagnostics(
                directory.path,
                `import {
                Action,
                type ActionImpl,
                Application,
                ApplicationFlags,
                Cancellable,
                DBusError,
                dbusErrorGetRemoteError,
                File,
                Icon,
                type IconImpl,
                ListModel,
                type ListModelImpl,
                NetworkMonitor,
                type NetworkMonitorImpl,
                type NetworkMonitorSignalEmit,
                type NetworkMonitorSignals,
                SimpleActionGroup,
                type Socket,
                type SocketAddress,
            } from "@gtkx/gi/gio";
            import { Error as GLibError, Source, sourceRemove, UnicodeScript, Variant } from "@gtkx/gi/glib";
            import {
                Object as GObject,
                ParamFlags,
                paramSpecObject,
                TYPE_ENUM,
                TYPE_FLAGS,
                TYPE_INT,
                TYPE_OBJECT,
                typeIsA,
            } from "@gtkx/gi/gobject";
            import { registerClass, withSignals } from "@gtkx/runtime";
            const file: File = File.newForPath("/tmp/example");
            const path: string | null = file.getPath();
            const cancellable: GObject = new Cancellable();
            declare const someObject: GObject;
            declare const address: SocketAddress;
            const socket = someObject as Socket;
            const connected: boolean = socket.connect(address, null);
            // @ts-expect-error a socket connects to an address
            socket.connect("localhost");
            // @ts-expect-error a socket connects to an address
            socket.connect();
            class StoreBase extends GObject implements ListModelImpl {
                vfuncGetItemType(): bigint { return TYPE_OBJECT; }
                vfuncGetNItems(): number { return 0; }
                vfuncGetItem(): GObject | null { return null; }
            }
            const Store = registerClass(StoreBase, { typeName: "ConsumerStore", implements: [ListModel] });
            const model: ListModel = new Store();
            model.connect("items-changed", (position: number, removed: number, added: number) => position + removed + added);
            class ToggleBase extends GObject implements ActionImpl {
                vfuncGetName(): string { return "toggle"; }
            }
            const Toggle = registerClass(ToggleBase, { typeName: "ConsumerToggle", implements: [Action] });
            const action: Action = new Toggle();
            new SimpleActionGroup().addAction(new Toggle());
            action.connect("notify::enabled", (pspec) => pspec.getName());
            class MonitorBase extends GObject implements NetworkMonitorImpl {
                declare __signals__?: NetworkMonitorSignals;
                declare __signalEmit__?: NetworkMonitorSignalEmit;
                vfuncCanReach(): boolean { return false; }
                disconnectNetwork(): void {
                    this.connect("network-changed", (isAvailable: boolean) => !isAvailable);
                    this.emit("network-changed", false);
                    // @ts-expect-error network-changed has a boolean
                    this.emit("network-changed", "offline");
                }
            }
            registerClass(MonitorBase, { typeName: "ConsumerMonitor", implements: [NetworkMonitor] });
            class TreeNodeBase extends GObject {
                parentNode: TreeNode | null = null;
                declare owner: TreeNode | null;
                get root(): TreeNode | null { return this.parentNode?.root ?? this.parentNode; }
            }
            const TreeNode = registerClass(TreeNodeBase, {
                typeName: "ConsumerTreeNode",
                properties: { owner: paramSpecObject("owner", null, null, GObject, ParamFlags.READWRITE) },
            });
            type TreeNode = InstanceType<typeof TreeNode>;
            const leaf = new TreeNode({ owner: new TreeNode() });
            const parentNode: TreeNode | null = leaf.parentNode ?? leaf.root;
            // @ts-expect-error a cancellable is not a tree node
            leaf.owner = new Cancellable();
            class SceneNodeBase extends GObject {
                parentNode: SceneNode | null = null;
                children: SceneNode[] = [];
                get root(): SceneNode | null { return this.parentNode?.root ?? this.parentNode; }
                adopt(child: SceneNode): void { child.parentNode = this; }
            }
            const SceneNode = registerClass(SceneNodeBase, { typeName: "ConsumerSceneNode" });
            type SceneNode = InstanceType<typeof SceneNode>;
            const sceneParent: SceneNode | null = new SceneNode().children[0]?.parentNode ?? new SceneNode().root;
            class AuthorBase extends GObject {
                books: Book[] = [];
            }
            class BookBase extends GObject {
                author: Author | null = null;
            }
            const Author = registerClass(AuthorBase, { typeName: "ConsumerAuthor" });
            type Author = InstanceType<typeof Author>;
            const Book = registerClass(BookBase, { typeName: "ConsumerBook" });
            type Book = InstanceType<typeof Book>;
            const firstAuthor: Author | null = new Author().books[0]?.author ?? null;
            class ServiceBase extends Application {
                declare count: number;
                pulse(): boolean {
                    this.emit("activate");
                    this.emit("action-enabled-changed", "quit", true);
                    this.emit("action-added::quit", "quit");
                    const id: bigint = this.connect("shutdown", () => {});
                    this.disconnect(id);
                    const onStartup = (): void => {};
                    this.on("startup", onStartup).once("activate", () => {}).off("startup", onStartup);
                    this.connect("action-enabled-changed", (name, enabled) => name.length > 0 && enabled);
                    this.connect("notify::application-id", (pspec) => pspec.getName());
                    this.connect("notify::count", (pspec) => pspec.getName());
                    // @ts-expect-error unknown signal
                    this.emit("no-such-signal");
                    // @ts-expect-error activate takes no arguments
                    this.emit("activate", 1);
                    // @ts-expect-error enabled is a boolean
                    this.emit("action-enabled-changed", "quit", "yes");
                    // @ts-expect-error activate has no details
                    this.connect("activate::detail", () => {});
                    // @ts-expect-error the action name is a string
                    this.connect("action-added", (name: number) => name);
                    // @ts-expect-error unknown signal
                    this.on("no-such-signal", () => {});
                    return this.emit("name-lost");
                }
            }
            const Service = registerClass(ServiceBase, {
                typeName: "ConsumerService",
                signals: { bumped: { paramTypes: [TYPE_INT] } },
            });
            class CounterBase extends Service {
                bump(): void {
                    this.connect("bumped", () => {});
                    this.emit("bumped", 1);
                    // @ts-expect-error unknown signal
                    this.emit("bumpd", 1);
                }
            }
            export const Counter = registerClass(CounterBase, { typeName: "ConsumerCounter" });
            new Counter().emit("bumped", 2);
            declare const gerror: GLibError;
            const remote: string | null = DBusError.getRemoteError(gerror);
            const isFailed: boolean = gerror.matches(DBusError, DBusError.FAILED);
            const created: GLibError = new GLibError(DBusError, DBusError.FAILED, "failed");
            const flat: string | null = dbusErrorGetRemoteError(gerror);
            const domain: number = DBusError.quark();
            const failed: DBusError = DBusError.FAILED;
            const script: UnicodeScript = UnicodeScript.fromIso15924(0x4c61746e);
            const latin: UnicodeScript.LATIN = UnicodeScript.LATIN;
            const tag: number = UnicodeScript.toIso15924(latin);
            const latinName: string | undefined = UnicodeScript[latin];
            const flagsType: bigint = ApplicationFlags.__type__;
            const isFlags: boolean = typeIsA(ApplicationFlags, TYPE_FLAGS);
            const isEnum: boolean = typeIsA(DBusError, TYPE_ENUM) && typeIsA(UnicodeScript, TYPE_ENUM);
            // @ts-expect-error an object instance is not a GType
            typeIsA(cancellable, TYPE_OBJECT);
            const removed: boolean = Source.remove(1);
            const removedFlat: boolean = sourceRemove(1);
            class TickerBase extends withSignals(Application, { ticked: { paramTypes: [TYPE_INT] } }) {
                tick(): void {
                    this.emit("ticked", 1);
                    queueMicrotask(() => this.emit("ticked", 2));
                    this.connect("ticked", () => {});
                    this.on("ticked", () => {});
                    this.emit("activate");
                    // @ts-expect-error unknown signal
                    this.emit("tickd", 1);
                }
            }
            export const Ticker = registerClass(TickerBase, {
                typeName: "ConsumerTicker",
                signals: { reset: { paramTypes: [ApplicationFlags] } },
            });
            const ticker = new Ticker();
            ticker.on("ticked", () => {});
            ticker.emit("reset", ApplicationFlags.DEFAULT_FLAGS);
            declare const either: Application | ServiceBase;
            either.emit("activate");
            either.on("startup", () => {}).disconnect(either.connect("shutdown", () => {}));
            class ListNodeBase extends GObject {
                next: ListNode | null = null;
                get last(): ListNode | null { return this.next?.last ?? this.next; }
            }
            const ListNode = withSignals(ListNodeBase, { linked: {} });
            type ListNode = InstanceType<typeof ListNode>;
            const lastNode: ListNode | null = new ListNode().last;
            new ListNode().on("linked", () => {});
            class OutlineBase extends withSignals(GObject, {}) {
                parentItem: Outline | null = null;
                children: Outline[] = [];
            }
            const Outline = registerClass(OutlineBase, { typeName: "ConsumerOutline" });
            type Outline = InstanceType<typeof Outline>;
            const outlineParent: Outline | null = new Outline().children[0]?.parentItem ?? null;
            class BoxBase<T> extends GObject {
                item: T | null = null;
                next: Box | null = null;
            }
            const Box = registerClass(BoxBase, { typeName: "ConsumerBox" });
            type Box = InstanceType<typeof Box>;
            const boxed: Box | null = new Box().next;
            const boxedItem: string | null = new Box<string>().item;
            // @ts-expect-error the item of a string box is a string
            const boxedNumber: number | null = new Box<string>().item;
            class EntryBase<K, V> extends GObject {
                key: K | null = null;
                value: V | null = null;
                declare owner: Entry | null;
                next: Entry | null = null;
            }
            const Entry = registerClass(EntryBase, {
                typeName: "ConsumerEntry",
                properties: { owner: paramSpecObject("owner", null, null, GObject, ParamFlags.READWRITE) },
            });
            type Entry = InstanceType<typeof Entry>;
            const nextEntry: Entry | null = new Entry({ owner: new Entry() }).next ?? new Entry().owner;
            class SlotBase<T extends GObject> extends GObject {
                item: T | null = null;
                children: Slot[] = [];
            }
            const Slot = registerClass(SlotBase, { typeName: "ConsumerSlot" });
            type Slot = InstanceType<typeof Slot>;
            const slotItem: GObject | null = new Slot().children[0]?.item ?? null;
            class FeedBase<T> extends withSignals(GObject, { pushed: { paramTypes: [TYPE_INT] } }) {
                pending: T[] = [];
                next: Feed | null = null;
                push(): void { this.emit("pushed", this.pending.length); }
            }
            const Feed = registerClass(FeedBase, { typeName: "ConsumerFeed" });
            type Feed = InstanceType<typeof Feed>;
            new Feed().next?.on("pushed", () => {});
            class ShelfBase<T extends GObject> extends GObject implements ListModelImpl {
                items: T[] = [];
                next: Shelf | null = null;
                vfuncGetItemType(): bigint { return TYPE_OBJECT; }
                vfuncGetNItems(): number { return this.items.length; }
                vfuncGetItem(position: number): GObject | null { return this.items[position] ?? this.next; }
            }
            const Shelf = registerClass(ShelfBase, { typeName: "ConsumerShelf", implements: [ListModel] });
            type Shelf = InstanceType<typeof Shelf>;
            const shelfModel: ListModel | null = new Shelf().next;
            class GroveBase<T> extends GObject implements ListModelImpl {
                value: T | null = null;
                children: Grove[] = [];
                vfuncGetItemType(): bigint { return TYPE_OBJECT; }
                vfuncGetNItems(): number { return this.children.length; }
                vfuncGetItem(position: number): Grove | null { return this.children[position] ?? null; }
            }
            const Grove = registerClass(GroveBase, { typeName: "ConsumerGrove", implements: [ListModel] });
            type Grove = InstanceType<typeof Grove>;
            const firstGrove: Grove | null = new Grove().vfuncGetItem(0);
            const groveModel: ListModel = new Grove();
            class LedgerBase<K, V> extends GObject implements ListModelImpl {
                key: K | null = null;
                value: V | null = null;
                entries: Ledger[] = [];
                vfuncGetItem(position: number): Ledger | null { return this.entries[position] ?? null; }
            }
            const Ledger = registerClass(LedgerBase, { typeName: "ConsumerLedger", implements: [ListModel] });
            type Ledger = InstanceType<typeof Ledger>;
            const firstEntry: Ledger | null = new Ledger().vfuncGetItem(0);
            class RackBase<T extends GObject> extends GObject implements ListModelImpl {
                items: T[] = [];
                racks: Rack[] = [];
                vfuncGetItem(position: number): Rack | null { return this.racks[position] ?? null; }
            }
            const Rack = registerClass(RackBase, { typeName: "ConsumerRack", implements: [ListModel] });
            type Rack = InstanceType<typeof Rack>;
            const firstRack: Rack | null = new Rack().vfuncGetItem(0);
            class BadgeBase<T> extends GObject implements IconImpl {
                value: T | null = null;
                vfuncHash(): number { return 0; }
                vfuncEqual(other: Badge | null): boolean { return other === this; }
            }
            const Badge = registerClass(BadgeBase, { typeName: "ConsumerBadge", implements: [Icon] });
            type Badge = InstanceType<typeof Badge>;
            const sameBadge: boolean = new Badge().vfuncEqual(new Badge());
            class PlainBase {}
            // @ts-expect-error a registered class extends a GObject class
            registerClass(PlainBase, { typeName: "ConsumerPlain" });
            // @ts-expect-error a declared signal name is lower case
            registerClass(class extends GObject {}, { typeName: "ConsumerCamelSignal", signals: { itemMoved: {} } });
            // @ts-expect-error a declared signal name is lower case
            withSignals(GObject, { itemMoved: {} });
            withSignals(GObject, { "item-moved": {}, item_added: {}, moved2: {} });
            declare const wideSignals: Record<string, { paramTypes?: bigint[] }>;
            registerClass(class extends GObject {}, { typeName: "ConsumerWideSignals", signals: wideSignals });
            const switchLabels = new Variant("a{bs}", { true: "on", false: "off" });
            // @ts-expect-error a dictionary with boolean keys takes the keys true and false
            new Variant("a{bs}", { yes: "on" });
            // @ts-expect-error a dictionary with boolean keys takes the keys true and false
            new Variant("(ia{bs})", [1, { on: "x" }]);
            declare const labelRecord: Record<string, string>;
            new Variant("a{bs}", labelRecord);
            const switchLabel: string | undefined = switchLabels.deepUnpack()[String(true)];
            export { action, cancellable, connected, created, domain, failed, flagsType, flat, isEnum, isFailed, isFlags, latinName, parentNode, path, remote, removed, removedFlat, script, tag };`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `import { File } from "@gtkx/gi/gio";
            const file: number = File.newForPath("/tmp/example"); export { file };`,
            ),
        ).not.toEqual([]);

        expect(await runCodegen(options)).toMatchObject({ isRegenerated: false });
        writeFileSync(join(gi.storeDir, ".codegen-fingerprint.json"), "null");
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });
        const legacyStore = join(directory.path, "legacy-gi");
        cpSync(realpathSync(gi.storeDir), legacyStore, { recursive: true });
        rmSync(gi.storeDir);
        renameSync(legacyStore, gi.storeDir);
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });
        expect(await runCodegen({ ...options, isForced: true })).toMatchObject({ isRegenerated: true });
        expect(readFileSync(join(gi.linkDir, "package.json"), "utf8")).toContain("@gtkx/gi");
    });

    it("publishes unchanged bindings at the path they had and changed or damaged bindings afresh", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const options = { libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi };
        await runCodegen(options);
        const published = realpathSync(gi.linkDir);
        expect(await runCodegen({ ...options, isForced: true })).toMatchObject({ isRegenerated: true });
        expect(realpathSync(gi.linkDir)).toBe(published);
        writeFileSync(join(gi.storeDir, ".codegen-fingerprint.json"), "{}");
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });
        expect(realpathSync(gi.linkDir)).toBe(published);
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: false });
        rmSync(join(gi.storeDir, "glib/index.js"));
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });
        expect(existsSync(join(gi.linkDir, "glib/index.js"))).toBe(true);
        await runCodegen({ ...options, libraries: ["Gio-2.0"] });
        expect(realpathSync(gi.linkDir)).not.toBe(published);
    });

    it("adds and removes JSX while preserving published bindings through failed generation", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        const options = { libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi };
        await runCodegen(options);
        expect(existsSync(jsx.linkDir)).toBe(false);
        await runCodegen({ ...options, jsx });
        const previousJsx = realpathSync(join(jsx.linkDir, "gio", "index.d.ts"));
        expect(readGeneratedElements(jsx.linkDir).length).toBeGreaterThan(0);
        await expect(runCodegen({ ...options, libraries: ["Missing-1.0"], jsx })).rejects.toThrow();
        expect(realpathSync(join(jsx.linkDir, "gio", "index.d.ts"))).toBe(previousJsx);
        writeFileSync(join(jsx.storeDir, ".codegen-fingerprint.json"), "{}");
        expect(await runCodegen({ ...options, jsx })).toMatchObject({ isRegenerated: true });
        await runCodegen({ ...options, libraries: ["GLib-2.0"] });
        expect(existsSync(jsx.linkDir)).toBe(false);
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toEqual(["GLib-2.0"]);
        const previousGi = dirname(createRequire(previousJsx).resolve("@gtkx/gi/package.json"));
        expect(readGeneratedLibraries(previousGi)?.libraries).toContain("Gio-2.0");
        await runCodegen({ ...options, jsx });
        expect(readGeneratedElements(jsx.linkDir).length).toBeGreaterThan(0);
        expect(await runCodegen({ ...options, jsx })).toMatchObject({ isRegenerated: false });
    });

    it("shares the store with a project recorded before controlled props existed", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null || gi.owner === undefined) {
            throw new Error("JSX store was not resolved");
        }

        const options = {
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            jsx,
            userLazyElements: ["GtkLabel"],
        };

        await runCodegen(options);
        const records = join(dirname(gi.storeDir), `.${basename(gi.storeDir)}-store`, "projects.json");
        const recorded = JSON.parse(readFileSync(records, "utf8")) as { projects: Record<string, object> };
        const recordedBeforeControlledProps = "9756b255d8b50a62e106fe6beec679b1d0126b624e48328ea910c1421753d929";

        const projects = Object.fromEntries(
            Object.entries(recorded.projects).map(([root, project]) => [
                root,
                { ...project, jsx: recordedBeforeControlledProps },
            ]),
        );

        writeFileSync(records, JSON.stringify({ projects }));
        const consumer = createNestedProject(join(directory.path, "consumer"));
        const shared = resolveStore(consumer);

        if (shared.jsx === null) {
            throw new Error("Shared JSX store was not resolved");
        }

        await runCodegen({ ...options, libraries: ["GLib-2.0"], gi: shared.gi, jsx: shared.jsx });
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toEqual(["Gio-2.0", "GLib-2.0"]);
    });

    it("shares bindings for the union of projects' libraries and rejects incompatible projects", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        const girPath = resolveGirPath(undefined, directory.path);
        const options = { libraries: ["Gio-2.0"], girPath, gi, jsx };
        await runCodegen(options);
        const consumer = createNestedProject(join(directory.path, "consumer"));
        const shared = resolveStore(consumer);

        if (shared.jsx === null) {
            throw new Error("Shared JSX store was not resolved");
        }

        const sharedOptions = { ...options, gi: shared.gi, jsx: shared.jsx };
        await runCodegen({ ...sharedOptions, libraries: ["GLib-2.0"] });
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toEqual(["Gio-2.0", "GLib-2.0"]);
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: false });
        await expect(runCodegen({ ...sharedOptions, jsx: undefined })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, userLazyElements: ["GtkLabel"] })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, girPath: [consumer, ...girPath] })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3SignalHandlerArguments: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3InterfaceMethodPrecedence: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3NullArrayReturns: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3NullableGetters: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3UseGlitter: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3WiderPropTypes: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3NullableReturns: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3ExactNavigationTypes: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3TypedFormChoices: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3ExactOutputTypes: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3OptionalSchemaPath: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3ExactItemIds: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3ExactPropTypes: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3AsyncVfuncs: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3ProvidedObjectErrors: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3RequiredVfuncs: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3RequiredConstructProps: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, future: { v3PublicEnumNames: true } })).rejects.toThrow();
        await expect(runCodegen({ ...sharedOptions, libraries: ["Gio-3.0"] })).rejects.toThrow();
        expect(readGeneratedElements(jsx.linkDir).length).toBeGreaterThan(0);
        await runCodegen({ ...sharedOptions, jsx: { ...shared.jsx, version: "0.0.0" } });
        await runCodegen(options);
        await runCodegen({ ...sharedOptions, userLazyElements: ["GtkLabel"], isSharingForced: true });
        await expect(runCodegen(options)).rejects.toThrow();
        await runCodegen({ ...options, isSharingForced: true });
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toEqual(["Gio-2.0"]);
        await runCodegen({ ...sharedOptions, libraries: ["GLib-2.0"] });
        const ownPackages = join(consumer, "node_modules", "@gtkx");
        mkdirSync(ownPackages, { recursive: true });

        for (const name of ["runtime", "react"]) {
            symlinkSync(join(workspace, "packages", name), join(ownPackages, name), "dir");
        }

        await runCodegen(options);
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toEqual(["Gio-2.0"]);
        rmSync(ownPackages, { recursive: true });
        const otherReact = join(consumer, "node_modules", "react");
        mkdirSync(otherReact, { recursive: true });
        writeFileSync(join(otherReact, "package.json"), '{"name":"react","version":"19.0.0"}');
        expect(() => resolveStore(consumer)).toThrow();
        rmSync(consumer, { recursive: true });
        await runCodegen(options);
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toEqual(["Gio-2.0"]);

        const customStore = (name: string) => ({
            ...gi,
            storeDir: join(dirname(gi.storeDir), name),
            linkDir: join(directory.path, name, "node_modules", "@gtkx", "gi"),
        });

        const first = customStore("first");
        const second = customStore("second");
        const unrelated = join(dirname(first.linkDir), "jsx", "sentinel.txt");
        mkdirSync(dirname(unrelated), { recursive: true });
        writeFileSync(unrelated, "preserve");
        await runCodegen({ ...options, gi: first, jsx: undefined, libraries: ["GLib-2.0"] });
        await runCodegen({ ...options, gi: second, jsx: undefined, libraries: ["GObject-2.0"] });
        expect(readGeneratedLibraries(first.linkDir)?.libraries).toEqual(["GLib-2.0"]);
        expect(readGeneratedLibraries(second.linkDir)?.libraries).toContain("GObject-2.0");
        expect(readGeneratedLibraries(gi.linkDir)?.libraries).toContain("Gio-2.0");
        expect(readGeneratedElements(jsx.linkDir).length).toBeGreaterThan(0);
        expect(readFileSync(unrelated, "utf8")).toBe("preserve");
        const nestedCairo = join(directory.path, "nested-cairo");
        mkdirSync(join(nestedCairo, "node_modules", "@gtkx"), { recursive: true });
        rmSync(join(directory.path, "node_modules", "@gtkx", "cairo"));
        symlinkSync(join(workspace, "packages", "cairo"), join(nestedCairo, "node_modules", "@gtkx", "cairo"), "dir");
        const nested = resolveStore(nestedCairo);
        await runCodegen({ ...options, gi: nested.gi, jsx: nested.jsx ?? undefined });

        expect(createRequire(realpathSync(join(gi.linkDir, "package.json"))).resolve("@gtkx/cairo/package.json")).toBe(
            realpathSync(join(workspace, "packages", "cairo", "package.json")),
        );
    });

    it("limits each project sharing a store to the namespaces of its own libraries", async () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);
        const root = resolveStore(directory.path);

        if (root.jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi: root.gi, jsx: root.jsx });
        const app = createNestedProject(join(directory.path, "apps", "app"));
        const shared = resolveStore(app);

        if (shared.jsx === null) {
            throw new Error("Shared JSX store was not resolved");
        }

        await runCodegen({ libraries: ["GObject-2.0"], girPath, gi: shared.gi, jsx: shared.jsx });
        expect(resolveFrom(app, "@gtkx/gi/gobject")).toBe(resolveFrom(directory.path, "@gtkx/gi/gobject"));
        expect(resolveFrom(app, "@gtkx/gi/glib")).toBe(resolveFrom(directory.path, "@gtkx/gi/glib"));
        expect(resolveFrom(app, "@gtkx/jsx/gobject")).toBe(resolveFrom(directory.path, "@gtkx/jsx/gobject"));
        expect(() => resolveFrom(app, "@gtkx/gi/gio")).toThrow();
        expect(() => resolveFrom(app, "@gtkx/jsx/gio")).toThrow();

        expect(resolveFrom(directory.path, "@gtkx/gi/gio")).toBe(
            realpathSync(join(root.gi.linkDir, "gio", "index.js")),
        );

        expect(
            diagnostics(
                app,
                `import { typeFromName } from "@gtkx/gi/gobject";
                export const type: bigint = typeFromName("GObject");`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(app, `import { File } from "@gtkx/gi/gio"; export const file = File.newForPath("/tmp");`),
        ).not.toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `import { File } from "@gtkx/gi/gio"; export const file: File = File.newForPath("/tmp");`,
            ),
        ).toEqual([]);

        for (const prunedRoot of [app, directory.path]) {
            for (const kind of ["gi", "jsx"]) {
                rmSync(join(prunedRoot, "node_modules", "@gtkx", kind), { recursive: true });
            }
        }

        const viewPaths = (kind: string) => [
            join(app, "node_modules", ".gtkx", kind, "*", "index.d.ts"),
            join(app, "node_modules", ".gtkx", kind, "*.d.ts"),
        ];

        const scaffoldPaths = { paths: { "@gtkx/gi/*": viewPaths("gi"), "@gtkx/jsx/*": viewPaths("jsx") } };

        expect(
            diagnostics(
                app,
                `import { typeFromName } from "@gtkx/gi/gobject";
                export const type: bigint = typeFromName("GObject");`,
                scaffoldPaths,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                app,
                `import { File } from "@gtkx/gi/gio"; export const file = File.newForPath("/tmp");`,
                scaffoldPaths,
            ),
        ).not.toEqual([]);

        ensureStoreLinks(app);
        expect(resolveFrom(app, "@gtkx/gi/gobject")).toBe(resolveFrom(directory.path, "@gtkx/gi/gobject"));
        expect(resolveFrom(app, "@gtkx/jsx/gobject")).toBe(resolveFrom(directory.path, "@gtkx/jsx/gobject"));
        await runCodegen({ libraries: ["Gio-2.0", "GdkPixbuf-2.0"], girPath, gi: root.gi, jsx: root.jsx });

        expect(
            diagnostics(
                app,
                `import { PixbufLoader } from "@gtkx/gi/gdkpixbuf"; export const loader: PixbufLoader = new PixbufLoader();`,
            ),
        ).not.toEqual([]);

        expect(
            diagnostics(
                app,
                `import { PixbufLoader } from "@gtkx/gi/gdkpixbuf"; export const loader: PixbufLoader = new PixbufLoader();`,
                scaffoldPaths,
            ),
        ).not.toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `import { PixbufLoader } from "@gtkx/gi/gdkpixbuf"; export const loader: PixbufLoader = new PixbufLoader();`,
            ),
        ).toEqual([]);
    });

    it("opens the libraries of the project a process runs in when projects share a store", async () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);

        const generate = async (root: string, libraries: string[]) => {
            const { gi, jsx } = resolveStore(root);
            await runCodegen({ libraries, girPath, gi, jsx: jsx ?? undefined });
        };

        const app = createNestedProject(join(directory.path, "apps", "app"));
        mkdirSync(join(app, "src"));
        await generate(directory.path, ["GdkPixbuf-2.0"]);
        await generate(app, ["GObject-2.0"]);
        expect(opensPixbuf(directory.path)).toBe(true);
        expect(opensPixbuf(app)).toBe(false);
        expect(opensPixbuf(join(app, "src"))).toBe(false);
        const deployed = join(directory.path, "deployed");

        cpSync(realpathSync(resolveStore(directory.path).gi.linkDir), join(deployed, "node_modules/@gtkx/gi"), {
            recursive: true,
        });

        expect(opensPixbuf(deployed)).toBe(true);
    });

    it("applies the future flags of the project a process runs in when projects share a store", async () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);

        const generate = async (root: string, v3InvalidTextErrors: boolean) => {
            const { gi, jsx } = resolveStore(root);

            await runCodegen({
                libraries: ["Gio-2.0"],
                girPath,
                gi,
                jsx: jsx ?? undefined,
                future: { v3InvalidTextErrors },
            });
        };

        const app = createNestedProject(join(directory.path, "apps", "app"));
        await generate(directory.path, false);
        await generate(app, true);
        expect(refusesInvalidText(directory.path)).toBe(false);
        expect(refusesInvalidText(app)).toBe(true);
        await generate(app, false);
        expect(refusesInvalidText(app)).toBe(false);
    });

    it("leaves a project out of a shared store once its configuration file or package is gone", async () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);

        const generate = async (root: string, libraries: string[], configFile?: string) => {
            const { gi, jsx } = resolveStore(root);
            await runCodegen({ libraries, girPath, gi, jsx: jsx ?? undefined, configFile });
        };

        const boundLibraries = () => readGeneratedLibraries(resolveStore(directory.path).gi.linkDir)?.libraries;
        const app = join(directory.path, "apps", "app");
        const configFile = join(app, "gtkx.config.ts");

        for (const [selected, removed] of [
            [configFile, configFile],
            [undefined, join(app, "package.json")],
        ] as const) {
            createNestedProject(app);
            writeFileSync(configFile, "export default {};");
            await generate(app, ["Gio-2.0"], selected);
            await generate(directory.path, ["GObject-2.0"]);
            expect(boundLibraries()).toContain("Gio-2.0");
            rmSync(removed);
            await generate(directory.path, ["GObject-2.0"]);
            expect(boundLibraries()).toEqual(["GObject-2.0"]);
        }

        createNestedProject(app);
        writeFileSync(configFile, "export default {};");
        await generate(app, ["Gio-2.0"], configFile);
        renameSync(configFile, join(app, "gtkx.config.mts"));
        await generate(directory.path, ["GObject-2.0"]);
        expect(boundLibraries()).toContain("Gio-2.0");
    });

    it("refuses to generate a store that an installed binding consumer cannot import from its real path", async () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);

        const generate = (root: string) => {
            const { gi, jsx } = resolveStore(root);

            return runCodegen({ libraries: ["GLib-2.0"], girPath, gi, jsx: jsx ?? undefined });
        };

        await generate(directory.path);
        const renderer = realpathSync(join(directory.path, "node_modules/@gtkx/react"));
        expect(resolveFrom(renderer, "@gtkx/gi/glib")).toBe(resolveFrom(directory.path, "@gtkx/gi/glib"));
        const linked = join(directory.path, "node_modules/@gtkx/testing");
        symlinkSync(join(workspace, "packages/testing"), linked, "dir");
        await expect(generate(directory.path)).rejects.toThrow();
        rmSync(linked);
        expect(await generate(directory.path)).toMatchObject({ isRegenerated: false });
        const nested = join(directory.path, "nested");
        mkdirSync(join(nested, "node_modules/@gtkx"), { recursive: true });
        symlinkSync(join(workspace, "packages/runtime"), join(nested, "node_modules/@gtkx/runtime"), "dir");
        await expect(generate(nested)).rejects.toThrow();
    });

    it("links no package into the store that its node_modules already resolves, so npm cannot prune it", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });
        const storeModules = join(dirname(gi.storeDir), "node_modules");
        const names = ["@gtkx/runtime", "@gtkx/cairo", "@gtkx/react", "react", "@types/react"];
        expect(names.filter((name) => lstatSync(join(storeModules, name), { throwIfNoEntry: false }))).toEqual([]);

        expect(createRequire(realpathSync(join(jsx.linkDir, "package.json"))).resolve("react/package.json")).toBe(
            realpathSync(join(directory.path, "node_modules", "react", "package.json")),
        );

        mkdirSync(storeModules, { recursive: true });
        symlinkSync(join(directory.path, "node_modules", "react"), join(storeModules, "react"), "dir");
        ensureStoreLinks(directory.path);
        expect(lstatSync(join(storeModules, "react"), { throwIfNoEntry: false })).toBeUndefined();
    });

    it("restores the link from the JSX store to the GI bindings of its generation after npm deletes it", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath, gi, jsx });
        const generation = dirname(realpathSync(jsx.storeDir));
        const pin = join(generation, "jsx/node_modules/@gtkx/gi");
        rmSync(pin);
        ensureStoreLinks(directory.path);
        expect(realpathSync(pin)).toBe(join(generation, "gi"));
        rmSync(pin);
        await runCodegen({ libraries: ["GLib-2.0", "Gio-2.0"], girPath, gi, jsx });
        expect(dirname(realpathSync(jsx.storeDir))).not.toBe(generation);

        expect(resolveFrom(join(generation, "jsx"), "@gtkx/gi/glib")).toBe(
            resolveFrom(join(generation, "gi"), "@gtkx/gi/glib"),
        );
    });

    it("gives projects that reach one node_modules through a symlink a shared view of all their libraries", async () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);

        const generate = async (root: string, libraries: string[]) => {
            const { gi, jsx } = resolveStore(root);
            await runCodegen({ libraries, girPath, gi, jsx: jsx ?? undefined });
        };

        await generate(directory.path, ["GLib-2.0"]);
        const app = createNestedProject(join(directory.path, "apps", "app"));
        await generate(app, ["GObject-2.0"]);
        const copy = createNestedProject(join(directory.path, "scratch", "deep", "copy"));
        symlinkSync("../../../apps/app/node_modules", join(copy, "node_modules"), "dir");

        for (const [root, library] of [
            [copy, "Gio-2.0"],
            [app, "GObject-2.0"],
        ] as const) {
            await generate(root, [library]);
            expect(resolveFrom(app, "@gtkx/gi/gobject")).toBe(resolveFrom(directory.path, "@gtkx/gi/gobject"));
            expect(resolveFrom(copy, "@gtkx/gi/gio")).toBe(resolveFrom(directory.path, "@gtkx/gi/gio"));
            expect(resolveFrom(copy, "@gtkx/jsx/gio")).toBe(resolveFrom(directory.path, "@gtkx/jsx/gio"));
        }
    });

    it("refreshes reference pages when their props dependencies or cached metadata change", () => {
        using directory = createProject();
        const props = join(directory.path, "props.ts");
        const base = join(directory.path, "base.ts");
        writeFileSync(props, 'export type { CustomProps } from "./base.js";');
        writeFileSync(base, "export interface CustomProps { caption: string }");

        const options = {
            libraries: ["Gtk-4.0"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir: join(directory.path, "reference"),
            props: { GtkButton: { module: "./props.js", export: "CustomProps" } },
        };

        expect(writeDocs(options).isRegenerated).toBe(true);
        expect(writeDocs(options).isRegenerated).toBe(false);
        writeFileSync(base, "export interface CustomProps { replacement: string }");
        expect(writeDocs(options).isRegenerated).toBe(true);
        expect(readFileSync(join(options.outDir, "gtk", "button.md"), "utf8")).toContain("### `replacement`");
        writeFileSync(join(options.outDir, ".codegen-fingerprint.json"), "{}");
        expect(writeDocs(options).isRegenerated).toBe(true);
        expect(writeDocs(options).isRegenerated).toBe(false);
    });

    it("documents everything but elements while a module that declares element props does not compile", () => {
        using directory = createProject();
        const props = join(directory.path, "props.ts");
        writeFileSync(props, "export interface CustomProps { caption: Missing }");

        const reference = loadApiReference({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            props: { GApplication: { module: "./props.js", export: "CustomProps" } },
        });

        expect(reference.lookup("Gio.Application")).toMatchObject({ outcome: "page", symbol: { kind: "class" } });
        expect(() => reference.lookup("GApplication")).toThrow();
        writeFileSync(props, "export interface CustomProps { caption: string }");
        const page = reference.lookup("GApplication");
        expect(page.outcome === "page" ? page.markdown : "").toContain("### `caption`");
        expect(reference.hasFreshInputs()).toBe(true);
        writeFileSync(props, "export interface CustomProps { replacement: string }");
        expect(reference.hasFreshInputs()).toBe(false);
    });

    it("documents element props that import a package whose own declarations do not compile", () => {
        using directory = createProject();
        const captions = join(directory.path, "node_modules", "captions");
        mkdirSync(captions, { recursive: true });
        writeFileSync(join(captions, "package.json"), JSON.stringify({ name: "captions", types: "./index.d.ts" }));
        writeFileSync(join(captions, "index.d.ts"), "export interface Caption { text: string; style: Missing }");

        writeFileSync(
            join(directory.path, "props.ts"),
            'import type { Caption } from "captions"; export interface CustomProps { caption: Caption }',
        );

        const reference = loadApiReference({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            props: { GApplication: { module: "./props.js", export: "CustomProps" } },
        });

        const page = reference.lookup("GApplication");
        expect(page.outcome === "page" ? page.markdown : "").toContain("### `caption`");
    });

    it("documents the tags of an element prop's comment", () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "props.ts"),
            `type Badge = {
                /**
                 * Text the badge shows.
                 *
                 * @example
                 * \`\`\`tsx
                 * <GApplication badge={{ text: "3" }} />
                 * \`\`\`
                 */
                text: string;
                /** Color of the badge. */
                color?: string;
            };
            export interface CustomProps {
                /**
                 * Badge on the launcher.
                 *
                 * It replaces the one that {@link setBadge} set.
                 *
                 * @remarks
                 * Launchers differ:
                 *
                 * - some show no badge
                 * - others show numbers only
                 *
                 * @defaultValue \`null\`
                 * @see {@link https://example.org/badges the badge format}
                 * @since 1.2
                 * @example
                 * \`\`\`tsx
                 * <GApplication
                 *     badge={{ text: "3" }}
                 * />
                 * \`\`\`
                 */
                badge?: Badge | null;
                /**
                 * Called with each count.
                 *
                 * @param count - The new count.
                 * @returns Whether to show it.
                 * @throws {RangeError} When the count is negative.
                 * @deprecated Since 1.3. Use {@link badge}.
                 * @example
                 * onCount(3);
                 */
                onCount?: (count: number) => boolean;
            }`,
        );

        const reference = loadApiReference({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            props: { GApplication: { module: "./props.js", export: "CustomProps" } },
        });

        const result = reference.lookup("GApplication");
        const page = result.outcome === "page" ? result.markdown : "";
        const block = (prop: string) => page.split(`### \`${prop}\`\n`)[1]?.split("\n### ")[0];
        const badge = block("badge");

        expect(badge).toContain(
            "Badge on the launcher.\n\nIt replaces the one that `setBadge` set.\n\nLaunchers differ:",
        );

        expect(badge).toContain("\n- some show no badge\n- others show numbers only\n");
        expect(badge).toContain("**Default** `null`");
        expect(badge).toContain("**See** [the badge format](https://example.org/badges)");
        expect(badge).toContain("_Available since 1.2._");
        expect(badge).toContain('\n```tsx\n<GApplication\n    badge={{ text: "3" }}\n/>\n```');
        expect(badge).toContain('\n  ```tsx\n  <GApplication badge={{ text: "3" }} />\n  ```\n- `color?: string');
        const onCount = block("onCount");
        expect(onCount).toContain("- `count`: The new count.");
        expect(onCount).toContain("**Returns** Whether to show it.");
        expect(onCount).toContain("**Throws** `RangeError` When the count is negative.");
        expect(onCount).toContain("> **Deprecated.** Since 1.3. Use `badge`.");
        expect(onCount).toContain("\n```ts\nonCount(3);\n```");
    });

    it("documents the comment of a props type on the page of the element that takes it", () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "props.ts"),
            `/** Picture on a badge, read again at each launch. */
            type Picture = {
                /** Name of its icon. */
                icon: string;
            };
            /**
             * Props of an application with a badge.
             *
             * A launcher that restarts loses the badge until {@link badge} changes.
             *
             * @remarks
             * Launchers differ.
             *
             * @since 1.2
             * @example
             * \`\`\`tsx
             * <GApplication badge={{ icon: "mail" }} />
             * \`\`\`
             */
            export type BadgeProps = { badge: Picture } | { count: number };
            /** Props of an element that holds actions. A renamed action loses its state. */
            export interface ActionProps {
                actions?: string[];
            }`,
        );

        const reference = loadApiReference({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            props: {
                GApplication: { module: "./props.js", export: "BadgeProps" },
                GActionMap: { module: "./props.js", export: "ActionProps" },
            },
        });

        const result = reference.lookup("GApplication");
        const page = result.outcome === "page" ? result.markdown : "";
        const [intro, ...props] = page.split("\n## Props\n")[1]?.split("\n### ") ?? [];

        expect(intro).toContain(
            "Props of an application with a badge.\n\n" +
                "A launcher that restarts loses the badge until `badge` changes.\n\nLaunchers differ.",
        );

        expect(intro).toContain("_Available since 1.2._");
        expect(intro).toContain('\n```tsx\n<GApplication badge={{ icon: "mail" }} />\n```');
        expect(intro).toContain("Props of an element that holds actions. A renamed action loses its state.");

        expect(props.find((prop) => prop.startsWith("`badge`"))).toContain(
            "Picture on a badge, read again at each launch.\n\n- `icon: string`: Name of its icon.",
        );
    });

    it("documents the default prop of a configured controlled prop", async () => {
        using directory = createProject();
        const outDir = join(directory.path, "reference");

        const elements = {
            config: { GtkScaleButton: { controlledProps: { value: { signal: "value-changed" } } } },
        };

        writeDocs({
            ...(await resolveElementOptions({ elements }, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        expect(readFileSync(join(outDir, "gtk", "scale-button.md"), "utf8")).toContain("### `defaultValue`");
    });

    it("documents configured accepted child types on elements that inherit their children slot", async () => {
        using directory = createProject();
        const outDir = join(directory.path, "reference");
        const elements = { config: { GtkPaned: { acceptedChildTypes: ["GtkLabel"] } } };

        writeDocs({
            ...(await resolveElementOptions({ elements }, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        const block = readFileSync(join(outDir, "gtk", "paned.md"), "utf8")
            .split("### `children`")[1]
            ?.split("### ")[0];

        expect(block).toContain("[GtkLabel](");
    });

    it("documents which props keep their value when removed", async () => {
        using directory = createProject();
        const outDir = join(directory.path, "reference");

        writeDocs({
            ...(await resolveElementOptions({}, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        const propBlock = (page: string, prop: string): string | undefined =>
            readFileSync(join(outDir, "gtk", page), "utf8")
                .split(`### \`${prop}\``)[1]
                ?.split("### ")[0];

        expect(propBlock("button.md", "iconName")).toContain("keeps its last value");
        expect(propBlock("scale-button.md", "adjustment")).toContain("keeps its last value");
        expect(propBlock("entry.md", "text")).toContain("keeps its last value");
        expect(propBlock("button.md", "label")).not.toContain("keeps its last value");
        expect(propBlock("menu-button.md", "iconName")).not.toContain("keeps its last value");
    });

    it("documents the texts of preferences groups and pages as markup", async () => {
        using directory = createProject();
        const outDir = join(directory.path, "reference");

        writeDocs({
            ...(await resolveElementOptions({}, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        const propBlock = (page: string, prop: string): string | undefined =>
            readFileSync(join(outDir, "adw", page), "utf8")
                .split(`### \`${prop}\``)[1]
                ?.split("### ")[0];

        expect(propBlock("preferences-group.md", "title")).toContain("markupEscapeText");
        expect(propBlock("preferences-group.md", "description")).toContain("markupEscapeText");
        expect(propBlock("preferences-page.md", "description")).toContain("markupEscapeText");
        expect(propBlock("preferences-page.md", "title")).not.toContain("markupEscapeText");
    });

    it("documents the playing prop of a GtkSvg without the null that the element refuses", async () => {
        using directory = createProject();
        const outDir = join(directory.path, "reference");

        writeDocs({
            ...(await resolveElementOptions({}, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        const block = readFileSync(join(outDir, "gtk", "svg.md"), "utf8")
            .split("### `playing`")[1]
            ?.split("### ")[0];

        expect(block).toContain("`boolean | undefined`");
    });

    it("documents the elements that slots take when a pattern or another type declares them", async () => {
        using directory = createProject();
        const outDir = join(directory.path, "reference");

        writeDocs({
            ...(await resolveElementOptions({}, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        const propBlock = (page: string, prop: string): string | undefined =>
            readFileSync(join(outDir, page), "utf8").split(`### \`${prop}\``)[1]?.split("### ")[0];

        const slotType = "`(ReactElement | ReactElement[]) | null | undefined`";
        expect(propBlock("adw/multi-layout-view.md", "${string}Slot")).toContain(slotType);
        expect(propBlock("gtk/application.md", "actions")).toContain(slotType);
    });

    it("constructs records with new through their new constructor like GJS", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Digest-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.0" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Digest" version="1.0" shared-library="libglib-2.0.so.0" c:prefix="G">
                 <record name="Checksum" c:type="GChecksum" copy-function="g_checksum_copy"
                   free-function="g_checksum_free">
                   <constructor name="new" c:identifier="g_checksum_new">
                     <return-value transfer-ownership="full" nullable="1"><type name="Checksum"/></return-value>
                     <parameters>
                       <parameter name="checksum_type" transfer-ownership="none"><type name="gint"/></parameter>
                     </parameters>
                   </constructor>
                   <method name="get_string" c:identifier="g_checksum_get_string">
                     <return-value transfer-ownership="none"><type name="utf8"/></return-value>
                     <parameters>
                       <instance-parameter name="checksum" transfer-ownership="none"><type name="Checksum"/></instance-parameter>
                     </parameters>
                   </method>
                 </record>
               </namespace>
             </repository>`,
        );

        const girPath = resolveGirPath([directory.path], directory.path);
        const libraries = ["GLib-2.0", "Digest-1.0"];
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { Checksum } from "@gtkx/gi/digest";
            import { ChecksumType, KeyFile, TimeZone, VariantType } from "@gtkx/gi/glib";
            const type: VariantType = new VariantType("s");
            const file: KeyFile = new KeyFile();
            const checksum: Checksum = new Checksum(ChecksumType.SHA256);
            // @ts-expect-error a zero-argument constructor other than new keeps the record abstract
            void (() => new TimeZone("UTC"));
            const failures: string[] = [];
            for (const construct of [
                // @ts-expect-error the new constructor takes a type string
                () => new VariantType(),
                () => new Checksum(-1),
            ]) {
                try {
                    construct();
                } catch (error) {
                    failures.push(error instanceof TypeError ? "TypeError" : error instanceof Error ? "Error" : typeof error);
                }
            }
            console.log(JSON.stringify({
                type: type instanceof VariantType && type.dupString(),
                file: file instanceof KeyFile,
                checksum: checksum instanceof Checksum && checksum.getString().length,
                failures,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            type: "s",
            file: true,
            checksum: 64,
            failures: ["TypeError", "Error"],
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (name: string) => {
            const result = reference.lookup(name);

            return result.outcome === "page" ? result.markdown : "";
        };

        expect(page("GLib.VariantType")).toContain(
            "`new GLib.VariantType(...)` calls `GLib.VariantType.new(...)` with the same arguments.",
        );

        expect(page("GLib.VariantType")).toContain("An invalid GVariant type string throws an `Error`.");
        expect(page("GLib.Variant")).toContain("Ignored since 2.5, as the data is always checked.");
        expect(page("GLib.TimeZone")).toContain("## Constructors");
        expect(page("GLib.TimeZone")).not.toContain("`new GLib.TimeZone(...)`");
    });

    it("takes only null for a nullable hash table of pointers, and leaves out other pointers", async () => {
        using directory = createProject();

        const hash = (name: string, type: string, nullable: string) => `
            <function name="${name}" c:identifier="g_direct_hash">
              <return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>
              <parameters>
                <parameter name="extra" transfer-ownership="none" ${nullable}>${type}</parameter>
              </parameters>
            </function>`;

        const table = (value: string) =>
            `<type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/><type name="${value}"/></type>`;

        writeFileSync(
            join(directory.path, "Extras-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Extras" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Extras" c:symbol-prefixes="extras">
                 ${hash("hash_table", table("gpointer"), 'nullable="1"')}
                 ${hash("hash_required_table", table("gpointer"), "")}
                 ${hash("hash_pointer", '<type name="gpointer" c:type="gpointer"/>', 'nullable="1"')}
               </namespace>
             </repository>`,
        );

        const libraries = ["Extras-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as Extras from "@gtkx/gi/extras";
            let isRefused = false;
            try {
                // @ts-expect-error JavaScript cannot make the pointers that the table would hold
                Extras.hashTable(new Map([["key", new Uint8Array(8)]]));
            } catch {
                isRefused = true;
            }
            console.log(JSON.stringify({ hash: Extras.hashTable(null), isRefused, names: Object.keys(Extras) }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ hash: 0, isRefused: true, names: ["hashTable"] });
        const page = loadApiReference({ libraries, girPath, resolveFrom: directory.path }).lookup("Extras.hashTable");
        expect(page.outcome === "page" ? page.markdown : "").toContain("extra: null");
    });

    it("takes only null for a function GLib would run in the child process it forks", async () => {
        using directory = createProject();
        const libraries = ["GLib-2.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            // @ts-expect-error the type of a function run in a forked child is not generated
            export type ChildSetup = GLib.SpawnChildSetupFunc;
            const flags = GLib.SpawnFlags.SEARCH_PATH;
            // @ts-expect-error JavaScript cannot run in a forked child
            void (() => GLib.spawnAsync(null, ["true"], null, flags, () => {}));
            const [, output] = GLib.spawnSync(null, ["echo", "ran"], null, flags, null);
            console.log(JSON.stringify(new TextDecoder().decode(output)));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toBe("ran\n");
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("GLib.SpawnChildSetupFunc").outcome).toBe("notFound");
    });

    it("constructs a zero-filled struct with new when the struct holds no pointer", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["HarfBuzz-0.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const fontFile = execFileSync(resolveExecutable("fc-match"), ["--format=%{file}", "sans"], {
            encoding: "utf8",
        });

        const consumer = `import { HashTableIter, Queue } from "@gtkx/gi/glib";
            import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            import { getHandle, read, t } from "@gtkx/runtime/internal";
            const empty = new HarfBuzz.font_extents_t();
            const face = HarfBuzz.faceCreate(HarfBuzz.blobCreateFromFile(${JSON.stringify(fontFile)}), 0);
            const [found, extents] = HarfBuzz.fontGetHExtents(HarfBuzz.fontCreate(face));
            // @ts-expect-error a struct that holds pointers is not allocated zero-filled
            void (() => new Queue());
            // @ts-expect-error a struct that holds pointers is not allocated zero-filled
            void (() => new HashTableIter());
            console.log(JSON.stringify({
                empty: [empty.ascender, empty.descender, read(getHandle(empty), t.int32, 0)],
                found: [found, extents.ascender > 0],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ empty: [0, 0, 0], found: [1, true] });
    });

    it("reads the range of numeric param specs and the values of enum and flags param specs", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            const { READWRITE } = GObject.ParamFlags;
            const ratio = GObject.paramSpecDouble("ratio", null, null, -1, 2, 0.5, READWRITE);
            const offset = GObject.paramSpecInt64("offset", null, null, -5n, 9n, 3n, READWRITE);
            const kind = GObject.paramSpecEnum("kind", null, null, Gio.FileType, Gio.FileType.DIRECTORY, READWRITE);
            const mode = GObject.paramSpecFlags("mode", null, null, Gio.ApplicationFlags, 0, READWRITE);
            if (
                !(ratio instanceof GObject.ParamSpecDouble) ||
                !(offset instanceof GObject.ParamSpecInt64) ||
                !(kind instanceof GObject.ParamSpecEnum) ||
                !(mode instanceof GObject.ParamSpecFlags)
            ) {
                throw new Error("unexpected spec class");
            }
            export const assign = () => {
                // @ts-expect-error the fields of a spec are read-only
                ratio.minimum = 0;
            };
            console.log(JSON.stringify({
                ratio: [ratio.minimum, ratio.maximum, ratio.defaultValue],
                offset: [offset.minimum, offset.maximum, offset.defaultValue].map(String),
                kind: [kind.defaultValue, kind.enumClass?.values.map((value) => value.valueNick)],
                mode: mode.flagsClass?.values.slice(0, 3).map((value) => value.valueNick),
                base: [ratio.name, ratio.valueType === GObject.TYPE_DOUBLE, String(ratio.ownerType)],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            ratio: [-1, 2, 0.5],
            offset: ["-5", "9", "3"],
            kind: [2, ["unknown", "regular", "directory", "symbolic-link", "special", "shortcut", "mountable"]],
            mode: ["flags-none", "default-flags", "is-service"],
            base: ["ratio", true, "0"],
        });
    });

    it("types the fields that hold a pointer as nullable", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Pango-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Pango from "@gtkx/gi/pango";
            const { READWRITE } = GObject.ParamFlags;
            const text = GObject.paramSpecString("text", null, null, null, READWRITE);
            const variant = GObject.paramSpecVariant("variant", null, null, GLib.VariantType.new("s"), null, READWRITE);
            if (!(text instanceof GObject.ParamSpecString) || !(variant instanceof GObject.ParamSpecVariant)) {
                throw new Error("unexpected spec class");
            }
            export const unchecked = (): number => {
                // @ts-expect-error a string field can be null
                const fallback: string = text.defaultValue;
                return fallback.length;
            };
            const node = Gio.DBusNodeInfo.newForXml("<node/>");
            const { analysis } = Pango.Item.new();
            const message: string = GLib.Error.newLiteral(Gio.ioErrorQuark(), 0, "failed").message;
            console.log(JSON.stringify({
                defaults: [text.defaultValue, variant.defaultValue],
                path: node.path,
                font: analysis.font,
                language: analysis.language,
                message,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            defaults: [null, null],
            path: null,
            font: null,
            language: null,
            message: "failed",
        });
    });

    it("returns null from nullable zero-terminated arrays like GJS", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { DataInputStream, MemoryInputStream } from "@gtkx/gi/gio";
            import { Bytes } from "@gtkx/gi/glib";
            const reader = DataInputStream.new(MemoryInputStream.newFromBytes(Bytes.new(new TextEncoder().encode("a\\n\\nb"))));
            const lines: (string | null)[] = [];
            for (let index = 0; index < 4; index += 1) {
                const [line]: [Uint8Array | null, number] = reader.readLine(null);
                lines.push(line === null ? null : new TextDecoder().decode(line));
            }
            console.log(JSON.stringify({ lines, empty: Bytes.new(new Uint8Array()).getData() }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ lines: ["a", "", "b", null], empty: {} });
    });

    it("returns byte arrays web APIs accept and takes a Uint8Array for a GLib.Bytes argument", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { File, MemoryInputStream } from "@gtkx/gi/gio";
            const written = new TextEncoder().encode("hello");
            const stream = MemoryInputStream.newFromBytes(written);
            written.fill(0);
            const read = stream.readBytes(5, null).getData() ?? new Uint8Array();
            const [, contents] = File.newForPath("package.json").loadContents(null);
            const digest = await crypto.subtle.digest("SHA-256", contents);
            console.log(JSON.stringify({ text: await new Blob([read]).text(), digest: digest.byteLength }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ text: "hello", digest: 32 });
    });

    it("encodes a string given for a byte array as UTF-8, as GJS does", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { MemoryOutputStream } from "@gtkx/gi/gio";
            import { base64Encode, Bytes, Variant } from "@gtkx/gi/glib";
            const stream = MemoryOutputStream.newResizable();
            const written = stream.write("héllo", null);
            stream.close(null);
            const asynchronous = await MemoryOutputStream.newResizable().writeAllAsync("né", 0);
            console.log(JSON.stringify({
                written,
                asynchronous,
                stream: new TextDecoder().decode(stream.stealAsBytes().getData() ?? new Uint8Array()),
                empty: Bytes.new("").getSize(),
                nullable: base64Encode("é"),
                terminated: Variant.newBytestring("né").deepUnpack<"ay">().length,
                transferred: Bytes.newTake("né").getSize(),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            written: 6,
            asynchronous: 3,
            stream: "héllo",
            empty: 0,
            nullable: "w6k=",
            terminated: 4,
            transferred: 3,
        });
    });

    it("takes readonly arrays and tuples wherever a call or a variant only reads them", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import {
                createDBusProxy,
                type DBusConnection,
                exportDBusObject,
                ThemedIcon,
                type UnixFDList,
            } from "@gtkx/gi/gio";
            import { Bytes, Variant } from "@gtkx/gi/glib";
            const XML = \`<node><interface name="org.example.Item">
                <property name="ToolTip" type="(si)" access="read"/>
                <property name="Names" type="as" access="readwrite"/>
                <method name="Add"><arg type="s" direction="in"/><arg type="as" direction="out"/></method>
                <method name="Open"><arg type="as" direction="in"/><arg type="h" direction="out"/></method>
                <signal name="Changed"><arg type="as"/><arg type="ay"/></signal>
            </interface></node>\`;
            const names: readonly string[] = Object.freeze(["a", "b"]);
            const bytes: readonly number[] = Object.freeze([1, 2]);
            const pair = Object.freeze(["a", names] as const);
            const count = names.length;
            export const useBus = async (connection: DBusConnection, files: UnixFDList): Promise<void> => {
                const item = exportDBusObject(connection, "/org/example/Item", XML, "org.example.Item", {
                    get ToolTip() {
                        return ["a", count] as const;
                    },
                    Names: ["a"],
                    Add(name) {
                        this.Names.push(name);
                        return names;
                    },
                    Open: () => [0, files] as const,
                });
                item.emitSignal("Changed", names, bytes);
                const proxy = await createDBusProxy(connection, "org.example", "/org/example/Item", XML, "org.example.Item");
                await proxy.Open(names);
                await proxy.setRemoteProperty("Names", names);
                proxy.Names?.push("c");
            };
            const icon = ThemedIcon.newFromNames(names);
            icon.getNames()?.push("c");
            const [first, rest] = new Variant("(sas)", pair).deepUnpack();
            rest.push("c");
            console.log(JSON.stringify({
                icon: icon.getNames()?.slice(0, count),
                unpacked: [first, rest],
                bytes: [...(Bytes.new(bytes).getData() ?? [])],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ icon: ["a", "b"], unpacked: ["a", ["a", "b", "c"]], bytes: [1, 2] });
    });

    it("checks a variant's value against its type string wherever a variant is expected", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Variant } from "@gtkx/gi/glib";
            const ids = ["a", "b"];
            const typed: Variant = new Variant("a(ss)", ids.map((id) => [id, "x"]));
            const created: Variant = Variant.new("a(ss)", ids.map((id) => [id, "x"]));
            const exact: Variant<"a(ss)"> = new Variant("a(ss)", ids.map((id) => [id, "x"]));
            const results: Record<string, Variant> = {
                choices: new Variant("a(ss)", ids.map((id) => [id, "x"])),
                nested: new Variant("a{sv}", { ids: new Variant("as", ids) }),
            };
            const pack = (): Variant => new Variant("a(si)", ids.map((id, index) => [id, index]));
            const pairs: [string, string][] = new Variant("a(ss)", ids.map((id) => [id, "x"])).deepUnpack();
            // @ts-expect-error the second item is a string
            const wrong: Variant = new Variant("a(ss)", ids.map((id, index) => [id, index]));
            export { created, exact, pack, pairs, results, typed, wrong };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("takes mapped tuples inside the tuples, arrays and dictionaries of a variant", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Variant, type VariantInput } from "@gtkx/gi/glib";
            const patterns = ["*.png", "*.jpg"];
            const groups = [{ name: "Images", patterns }];
            declare const read: <T = string>(key: string) => T;
            declare const count: <T = number>(key: string) => T;
            const filter = new Variant("(sa(us))", ["Images", patterns.map((pattern) => [0, pattern])]);
            const created = Variant.new("(sa(us))", ["Images", patterns.map((pattern) => [0, pattern])]);
            const typed: Variant = new Variant("(sa(us))", ["Images", patterns.map((pattern) => [0, pattern])]);
            const rows: [string, [number, string][]] = filter.deepUnpack();
            export const packed = [
                new Variant("aa(us)", [patterns.map((pattern) => [0, pattern])]),
                new Variant("a{sa(us)}", { Images: patterns.map((pattern) => [0, pattern]) }),
                new Variant("(ma(us))", [patterns.map((pattern) => [0, pattern])]),
                new Variant("(a(sa(us)))", [groups.map((group) => [group.name, group.patterns.map((pattern) => [0, pattern])])]),
                new Variant("(a{s(us)})", [Object.fromEntries(patterns.map((pattern) => [pattern, [0, pattern]]))]),
                new Variant("(susssasa(us))", ["", 0, "", "", "", [], patterns.map((pattern) => [0, pattern])]),
                new Variant("(a(sv))", [patterns.map((pattern) => [pattern, new Variant("s", pattern)])]),
                new Variant("(saas)", ["Images", patterns.map((pattern) => [pattern])]),
                new Variant("(su(us))", [read("name"), count("rows"), [count("kind"), read("pattern")]]),
                new Variant("a{ss}", { name: read("name") }),
            ];
            export const pack = <S extends string>(type: S, value: VariantInput<S>): Variant<S> => new Variant(type, value);
            // @ts-expect-error the first item is a number
            new Variant("(sa(us))", ["Images", patterns.map((pattern) => [pattern, 0])]);
            // @ts-expect-error the second item is missing
            new Variant("a{sa(us)}", { Images: patterns.map(() => [0]) });
            // @ts-expect-error a dictionary with boolean keys takes the keys true and false
            new Variant("a{bs}", { true: "on", yes: "off" });
            // @ts-expect-error the value has to fit the type string
            export const packAny = <S extends string>(type: S, value: [[string]]): Variant<S> => new Variant(type, value);
            export { created, rows, typed };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("takes generic calls with callbacks inside a variant whose type string is not a literal", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Variant } from "@gtkx/gi/glib";
            declare const type: string;
            declare const compute: <T = string>(next: (previous: T) => T) => T;
            export const packed = [
                new Variant(type, compute((previous) => \`\${previous}\`)),
                new Variant(type, [compute((previous) => \`\${previous}\`)]),
                new Variant(type, { name: [compute((previous) => \`\${previous}\`)] }),
            ];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("takes mapped tuples inside the properties and signal arguments of a D-Bus object", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { createDBusProxy, type DBusConnection, exportDBusObject } from "@gtkx/gi/gio";
            const XML = \`<node><interface name="org.example.Chooser">
                <property name="Filter" type="(sa(us))" access="readwrite"/>
                <property name="Title" type="s" access="readwrite"/>
                <signal name="Filtered"><arg type="(sa(us))"/><arg type="u"/></signal>
                <signal name="Renamed"><arg type="s"/></signal>
            </interface></node>\`;
            const patterns = ["*.png", "*.jpg"];
            declare const read: <T = string>(key: string) => T;
            declare const count: <T = number>(key: string) => T;
            export const useBus = async (connection: DBusConnection): Promise<void> => {
                const chooser = exportDBusObject(connection, "/org/example/Chooser", XML, "org.example.Chooser", {
                    Filter: ["Images", patterns.map((pattern) => [0, pattern])],
                    Title: read("title"),
                });
                chooser.emitSignal("Filtered", ["Images", patterns.map((pattern) => [0, pattern])], count("matches"));
                chooser.emitSignal("Renamed", read("title"));
                // @ts-expect-error the first item is a number
                chooser.emitSignal("Filtered", ["Images", patterns.map((pattern) => [pattern, 0])], 1);
                // @ts-expect-error the second argument is missing
                chooser.emitSignal("Filtered", ["Images", []]);
                const proxy = await createDBusProxy(connection, "org.example", "/org/example/Chooser", XML, "org.example.Chooser");
                await proxy.setRemoteProperty("Filter", ["Images", patterns.map((pattern) => [0, pattern])]);
                await proxy.setRemoteProperty("Title", read("title"));
                // @ts-expect-error the first item is a number
                await proxy.setRemoteProperty("Filter", ["Images", patterns.map((pattern) => [pattern, 0])]);
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("takes a D-Bus property from a generic call with a callback", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { type DBusConnection, exportDBusObject } from "@gtkx/gi/gio";
            const XML = \`<node><interface name="org.example.Chooser">
                <method name="Choose"><arg type="u" direction="in"/><arg type="a(us)" direction="out"/></method>
                <property name="Title" type="s" access="read"/>
                <property name="Names" type="as" access="readwrite"/>
                <property name="Rules" type="a(us)" access="write"/>
            </interface></node>\`;
            declare const connection: DBusConnection;
            declare const xml: string;
            declare const compute: <T = string>(next: (previous: T) => T) => T;
            declare const keep: <T>(value: T) => T;
            exportDBusObject(connection, "/org/example/Chooser", XML, "org.example.Chooser", {
                Choose: keep((index) => [[index + 1, "*.png"]]),
                Title: compute((previous) => previous.trim()),
                Names: compute((previous) => [...previous, "Images"]),
                Rules: compute((previous) => [...previous, [0, "*.png"]]),
            });
            exportDBusObject(connection, "/org/example/Chooser", XML, "org.example.Chooser", {
                Choose: () => [],
                // @ts-expect-error the property is a string
                Title: compute((previous) => previous.length),
                Names: [compute((previous) => previous.trim())],
                Rules: [],
            });
            exportDBusObject(connection, "/org/example/Chooser", xml, "org.example.Chooser", {
                Choose: keep((index) => [[index, "*.png"]]),
                Title: compute((previous) => \`\${previous}\`),
                Names: [compute((previous) => \`\${previous}\`)],
            });`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("types D-Bus XML whose tags span several lines", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import type { DBusImplementation } from "@gtkx/gi/gio";
            const XML = \`<node><interface name="org.example.Chooser">
                <method name="Choose"
                    ><arg type="u"
                        direction="in"/></method>
                <property name="Title"
                    type="s" access="read"/>
            </interface></node>\`;
            type Chooser = DBusImplementation<typeof XML, "org.example.Chooser">;
            export const chooser: Chooser = { Choose: (index) => void index.toFixed(), Title: "Images" };
            // @ts-expect-error the property is a string
            export const wrong: Chooser = { Choose: () => undefined, Title: 1 };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("types the arguments of a D-Bus signal without strict null checks", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import type { DBusExportedObject } from "@gtkx/gi/gio";
            const XML = \`<node><interface name="org.example.Chooser">
                <signal name="Chosen"><arg type="u"/></signal>
            </interface></node>\`;
            declare const chooser: DBusExportedObject<typeof XML, "org.example.Chooser">;
            chooser.emitSignal("Chosen", 1);
            // @ts-expect-error the argument is a number
            chooser.emitSignal("Chosen", "first");
            // @ts-expect-error the argument is missing
            chooser.emitSignal("Chosen");`;

        expect(diagnostics(directory.path, consumer, { strictNullChecks: false })).toEqual([]);
    });

    it("takes mapped tuples as the value of a controlled D-Bus property", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import type { DBusControlledProperties, DBusImplementation, DBusInterfaceName } from "@gtkx/gi/gio";
            const XML = \`<node><interface name="org.example.Chooser">
                <property name="Filter" type="(sa(us))" access="readwrite"/>
                <property name="Rules" type="a(us)" access="readwrite"/>
            </interface></node>\`;
            const patterns = ["*.png", "*.jpg"];
            declare const control: <Xml extends string, Name extends DBusInterfaceName<Xml>>(
                xml: Xml,
                name: Name,
                properties:
                    | DBusImplementation<Xml, Name>
                    | DBusImplementation<Xml, Name, "v3WiderPropTypes">
                    | DBusControlledProperties<Xml, Name>,
            ) => void;
            const onChange = (): undefined => undefined;
            control(XML, "org.example.Chooser", {
                Filter: { value: ["Images", patterns.map((pattern) => [0, pattern])], onChange },
                Rules: { value: patterns.map((pattern) => [0, pattern]), onChange },
            });
            control(XML, "org.example.Chooser", {
                Filter: { value: ["Images", []], onChange },
                // @ts-expect-error the first item is a number
                Rules: { value: patterns.map((pattern) => [pattern, 0]), onChange },
            });`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("takes a Map for a hash table argument", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Tables-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Tables" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Tables" c:symbol-prefixes="tables">
                 <function name="size" c:identifier="g_hash_table_size">
                   <return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>
                   <parameters>
                     <parameter name="table" transfer-ownership="none">
                       <type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/><type name="utf8"/></type>
                     </parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Tables-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as Tables from "@gtkx/gi/tables";
            console.log(JSON.stringify({
                sizes: [Tables.size(new Map([["a", "b"]])), Tables.size(new Map([["a", "b"], ["c", "d"]]))],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ sizes: [1, 2] });
    });

    it("omits asynchronous reads into caller-allocated buffers like GJS", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { type InputStream, MemoryInputStream } from "@gtkx/gi/gio";
            import { Bytes } from "@gtkx/gi/glib";
            const stream: InputStream = MemoryInputStream.newFromBytes(Bytes.new(new TextEncoder().encode("GTKX")));
            // @ts-expect-error the buffer is filled after the call returns
            void stream.readAsync;
            // @ts-expect-error the buffer is filled after the call returns
            void stream.readAllAsync;
            const [count, buffer] = stream.read(4, null);
            console.log(JSON.stringify({
                readAsync: "readAsync" in stream,
                readAllAsync: "readAllAsync" in stream,
                readBytesAsync: typeof stream.readBytesAsync,
                read: new TextDecoder().decode(buffer.subarray(0, count)),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            readAsync: false,
            readAllAsync: false,
            readBytesAsync: "function",
            read: "GTKX",
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const result = reference.lookup("Gio.InputStream");
        const page = result.outcome === "page" ? result.markdown : "";
        expect(page).toContain("### `readBytesAsync`");
        expect(page).not.toContain("### `readAsync`");
        expect(page).not.toContain("### `readAllAsync`");
    });

    it("creates the options of a file system and the mechanism of a key from the fields an app can set", async () => {
        using directory = createProject();
        const library = join(directory.path, "libgtkx-created-records.so");

        const flags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
            encoding: "utf8",
        });

        execFileSync(resolveExecutable("gcc"), [
            "-shared",
            "-fPIC",
            "-Wall",
            "-Wextra",
            "-Werror",
            join(import.meta.dirname, "fixtures/created-records.c"),
            "-o",
            library,
            ...flags.trim().split(/\s+/),
        ]);

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        writeFileSync(
            join(directory.path, "Created-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Created" version="1.0" shared-library="${library}" c:identifier-prefixes="BD,Gck"
                 c:symbol-prefixes="created">
                 <record name="FSMkfsOptions" c:type="BDFSMkfsOptions" glib:type-name="BDFSMkfsOptions"
                   glib:get-type="bd_fs_mkfs_options_get_type" c:symbol-prefix="fs_mkfs_options">
                   ${field("label", "utf8", "const gchar*")}
                   ${field("uuid", "utf8", "const gchar*")}
                   ${field("force", "gboolean", "gboolean")}
                   <field name="reserve" writable="1">
                     <array zero-terminated="0" fixed-size="32"><type name="guint8" c:type="guint8"/></array>
                   </field>
                 </record>
                 <record name="Mechanism" c:type="GckMechanism">
                   ${field("type", "gulong", "gulong")}
                   ${field("parameter", "gpointer", "gconstpointer")}
                   ${field("n_parameter", "gulong", "gulong")}
                 </record>
                 <function name="format" c:identifier="created_format">
                   <return-value transfer-ownership="full"><type name="utf8" c:type="gchar*"/></return-value>
                   <parameters><parameter name="options" transfer-ownership="none">
                     <type name="FSMkfsOptions" c:type="const BDFSMkfsOptions*"/>
                   </parameter></parameters>
                 </function>
                 <function name="sign" c:identifier="created_sign">
                   <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                   <parameters>
                     <parameter name="mechanism" transfer-ownership="none">
                       <type name="Mechanism" c:type="const GckMechanism*"/>
                     </parameter>
                     <parameter name="type" transfer-ownership="none"><type name="gulong" c:type="gulong"/></parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Created-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import { type FSMkfsOptions as Options, FSMkfsOptions, format, Mechanism, sign } from "@gtkx/gi/created";
            import { typeFromName, Value } from "@gtkx/gi/gobject";
            export const refused = (options: Options, mechanism: Mechanism): unknown[] => [
                // @ts-expect-error the options reserve this field
                new FSMkfsOptions({ reserve: [] }),
                // @ts-expect-error the length of a parameter that the mechanism does not take
                new Mechanism({ nParameter: 8 }),
                // @ts-expect-error a string field is read-only
                (options.uuid = "1234ABCD"),
                // @ts-expect-error the length of a parameter that the mechanism does not take
                (mechanism.nParameter = 8),
            ];
            const options = new FSMkfsOptions({ label: "STICK", force: true });
            const mechanism = new Mechanism({ type: 1 });
            const copyThroughValue = (label: string): Options => {
                const value = new Value();
                value.init(typeFromName("BDFSMkfsOptions"));
                value.setBoxed(new FSMkfsOptions({ label }));
                return value.getBoxed() as Options;
            };
            const labels = Array.from({ length: 200 }, (_, index) => "label " + index);
            const copies = labels.map(copyThroughValue);
            const collectGarbage: unknown = Reflect.get(globalThis, "gc");
            let rounds = 0;
            const collect = setInterval(() => {
                if (typeof collectGarbage === "function") collectGarbage();
                rounds += 1;
                if (rounds < 10) return;
                clearInterval(collect);
                console.log(JSON.stringify({
                    formatted: [format(options), format(new FSMkfsOptions({ label: "STICK", uuid: "1234ABCD" }))],
                    read: [options.label, options.uuid, options.force],
                    signed: sign(mechanism, 1),
                    mechanism: [Number(mechanism.type), Reflect.set(mechanism, "nParameter", 8)],
                    kept: copies.every(({ label }, index) => label === labels[index]),
                }));
            }, 10);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["--expose-gc", "consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            formatted: ["STICK forced", "STICK kept 1234ABCD"],
            read: ["STICK", null, true],
            signed: true,
            mechanism: [1, false],
            kept: true,
        });
    });

    it("omits calls that write into an array of records JavaScript cannot create", async () => {
        using directory = createProject();
        const libraries = ["Gtk-4.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = `import type * as Gio from "@gtkx/gi/gio";
            import type * as Gtk from "@gtkx/gi/gtk";
            export const read = (socket: Gio.Socket, datagrams: Gio.DatagramBased, gtk: typeof Gtk) => [
                // @ts-expect-error listed as not generated
                socket.receiveMessages,
                // @ts-expect-error listed as not generated
                socket.sendMessages,
                // @ts-expect-error listed as not generated
                datagrams.receiveMessages,
                // @ts-expect-error listed as not generated
                datagrams.sendMessages,
                // @ts-expect-error listed as not generated
                gtk.distributeNaturalAllocation,
            ];`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            const socket = Gio.Socket.new(Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM, Gio.SocketProtocol.UDP);
            const loopback = Gio.InetSocketAddress.newFromString("127.0.0.1", 0);
            if (loopback === null) throw new Error("no loopback address");
            socket.bind(loopback, false);
            socket.sendTo(socket.getLocalAddress(), new TextEncoder().encode("GTKX"), null);
            const [bytes] = socket.receiveBytesFrom(16, -1, null);
            socket.sendMessage(socket.getLocalAddress(), [], null, 0, null);
            const [count, from] = socket.receiveMessage([], 0, null);
            const datagrams = Gio.makeDatagramBased(GObject.Object).prototype;
            console.log(JSON.stringify({
                omitted: [
                    "receiveMessages" in socket,
                    "sendMessages" in socket,
                    "receiveMessages" in datagrams,
                    "sendMessages" in datagrams,
                ],
                implementable: ["vfuncReceiveMessages" in datagrams, "vfuncSendMessages" in datagrams],
                received: new TextDecoder().decode(bytes.getData() ?? new Uint8Array()),
                message: [count, from instanceof Gio.InetSocketAddress],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            omitted: [false, false, false, false],
            implementable: [true, true],
            received: "GTKX",
            message: [1, true],
        });

        expect(readFileSync(join(gi.storeDir, "gtk", "gtk.js"), "utf8")).not.toContain(
            "gtk_distribute_natural_allocation",
        );

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (symbol: string) => {
            const result = reference.lookup(symbol);

            return result.outcome === "page" ? result.markdown : "";
        };

        expect(page("Gio.Socket")).toContain("### `receiveMessage`");
        expect(page("Gio.Socket")).not.toContain("### `receiveMessages`");
        expect(page("Gio.Socket")).not.toContain("### `sendMessages`");
        expect(page("Gio.DatagramBased")).toContain("### `vfuncReceiveMessages`");
        expect(page("Gio.DatagramBased")).not.toContain("### `receiveMessages`");
        expect(page("Gio.DatagramBased")).not.toContain("### `sendMessages`");
        expect(reference.lookup("Gtk.distributeNaturalAllocation").outcome).toBe("notFound");
    });

    it("omits calls that take an array of records JavaScript can neither create nor obtain", async () => {
        using directory = createProject();
        const libraries = ["Gtk-4.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = `import type { ReadonlyView } from "@gtkx/runtime";
            import * as Gdk from "@gtkx/gi/gdk";
            import * as Gio from "@gtkx/gi/gio";
            import type * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            export class ForwardingStream extends Gio.OutputStream {
                declare target: Gio.OutputStream;
                protected override vfuncWritevFn(vectors: ReadonlyView<Gio.OutputVector>[], cancellable: Gio.Cancellable | null) {
                    return this.target.writev(vectors, cancellable);
                }
            }
            export const calls = (glib: typeof GLib, controller: Gtk.PadController, chooser: Gtk.ColorChooser) => [
                // @ts-expect-error no application can create or obtain a GLib.LogField
                glib.logStructuredArray,
                // @ts-expect-error no application can create or obtain a GLib.LogField
                glib.logWriterFormatFields,
                // @ts-expect-error no application can create or obtain a GLib.DebugKey
                glib.parseDebugString,
                // @ts-expect-error no application can create or obtain a Gio.DBusErrorEntry
                Gio.dbusErrorRegisterErrorDomain,
                // @ts-expect-error no application can create or obtain a Gtk.PadActionEntry
                controller.setActionEntries,
                chooser.addPalette(Gtk.Orientation.HORIZONTAL, 1, [new Gdk.RGBA({ red: 1, alpha: 1 })]),
                GObject.Object.newv(Gtk.Label, []),
                Gio.initableNewv,
            ];`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const modules = ["glib", "gio", "gtk"].map((namespace) =>
            readFileSync(join(gi.storeDir, namespace, `${namespace}.js`), "utf8"),
        );

        for (const symbol of [
            "g_log_structured_array",
            "g_log_writer_format_fields",
            "g_parse_debug_string",
            "g_dbus_error_register_error_domain",
            "gtk_pad_controller_set_action_entries",
        ]) {
            expect(modules.some((module) => module.includes(`"${symbol}"`))).toBe(false);
        }

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("GLib.parseDebugString").outcome).toBe("notFound");
        expect(reference.lookup("Gio.OutputStream.writev").outcome).toBe("page");
    });

    it("documents a GIR function an override replaces with the override's own documentation", () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);
        const reference = loadApiReference({ libraries: ["GObject-2.0"], girPath, resolveFrom: directory.path });
        const result = reference.lookup("GObject.signalHandlerDisconnect");
        const page = result.outcome === "page" ? result.markdown : "";
        expect(page).toContain("An id that matches no connected handler is ignored.");
        expect(page).not.toContain("becomes invalid and may be reused");

        const symbols = reference
            .symbols({ namespace: "GObject" })
            .filter((symbol) => symbol.name === "signalHandlerDisconnect");

        expect(symbols.map((symbol) => symbol.kind)).toEqual(["function"]);
        expect(symbols[0]?.summary).toMatch(/^Disconnects the handler connected to instance under handlerId/);
    });

    it("documents the tags of the comments that overrides and the runtime give their declarations", () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);
        const reference = loadApiReference({ libraries: ["Gio-2.0"], girPath, resolveFrom: directory.path });

        const page = (name: string) => {
            const result = reference.lookup(name);

            return result.outcome === "page" ? result.markdown : "";
        };

        const run = page("Gio.Application.runAsync");
        expect(run).toContain("\nStartup handles GLib command-line options");
        expect(run).toContain("- `argv`: Command-line arguments");
        expect(run).toContain("**Returns** GLib's command-line exit status");
        expect(run).toContain("\n```ts\nconst application = new Gtk.Application(");
        const connect = page("GObject.signalConnect");
        expect(connect).toContain("- `isAfter`: Run the handler after the default handler");
        expect(connect).toContain("**Throws** `TypeError` When");
        expect(page("GLib.logSetWriterFunc")).toContain("_Available since 2.50._");
        expect(page("GObject.signalConnectClosureById")).toMatch(/^description: ".* as signalConnectClosure does/m);
        expect(page("GObject.signalConnectClosureById")).toContain("as `signalConnectClosure` does");
    });

    it("names parameters in the API reference's prose as its signatures name them", () => {
        using directory = createProject();
        const girPath = resolveGirPath(undefined, directory.path);
        const reference = loadApiReference({ libraries: ["Gtk-4.0"], girPath, resolveFrom: directory.path });
        const label = reference.lookup("Gtk.Label");
        const labelPage = label.outcome === "page" ? label.markdown : "";
        expect(labelPage).toContain("selectRegion(startOffset: number, endOffset: number): void");
        expect(labelPage).toContain("If `startOffset` or");
        expect(labelPage).not.toContain("`start_offset`");
        const widget = reference.lookup("Gtk.Widget");
        const widgetPage = widget.outcome === "page" ? widget.markdown : "";
        expect(widgetPage).toContain("if `keyboardMode`");
        expect(widgetPage).not.toContain("`keyboard_mode`");
        expect(widgetPage).toContain("`destWidget`");
    });

    it("omits calls that require a record JavaScript can neither create nor obtain", async () => {
        using directory = createProject();
        const libraries = ["Gtk-4.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = `import type * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import type * as Gtk from "@gtkx/gi/gtk";
            export const calls = (
                connection: Gio.DBusConnection,
                mutex: GLib.Mutex,
                spec: GObject.ParamSpecEnum,
                manager: Gtk.RecentManager,
            ) => [
                // @ts-expect-error no application can create or obtain a GLib.SourceFuncs
                GLib.Source.new,
                // @ts-expect-error no application can create or obtain a Gio.DBusSubtreeVTable
                connection.registerSubtree,
                // @ts-expect-error no application can create or obtain a GObject.TypeInfo
                GObject.typeRegisterStatic,
                // @ts-expect-error no application can create or obtain a GLib.Mutex
                mutex.lock,
                // @ts-expect-error no application can obtain a GLib.SequenceIter, which only a GLib.Sequence returns
                GLib.sequenceRangeGetMidpoint,
                GLib.idleSourceNew().setName("idle"),
                spec.enumClass === null ? null : GObject.enumGetValue(spec.enumClass, 0),
                manager.addFull("file:///tmp/notes.txt", { mimeType: "text/plain", appName: "notes", appExec: "notes %u" }),
            ];`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const modules = ["glib", "gio", "gobject", "gtk"].map((namespace) =>
            readFileSync(join(gi.storeDir, namespace, `${namespace}.js`), "utf8"),
        );

        const binds = (symbol: string): boolean => modules.some((module) => module.includes(`"${symbol}"`));

        expect(
            [
                "g_source_new",
                "g_dbus_connection_register_subtree",
                "g_type_register_static",
                "g_mutex_lock",
                "g_sequence_range_get_midpoint",
            ].filter(binds),
        ).toEqual([]);

        expect(["g_source_set_name", "g_enum_get_value", "gtk_recent_manager_add_full"].every(binds)).toBe(true);
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("GObject.typeRegisterStatic").outcome).toBe("notFound");
        expect(reference.lookup("Gtk.RecentManager.addFull").outcome).toBe("page");
    });

    it("omits calls that require a handle JavaScript cannot obtain", async () => {
        using directory = createProject();
        const type = (name: string) => `<type name="${name}" c:type="Handles${name}"/>`;
        const returns = (name: string) => `<return-value transfer-ownership="none">${type(name)}</return-value>`;

        const takes = (name: string, attributes = "") =>
            `<parameters><parameter name="handle" transfer-ownership="none" ${attributes}>${type(name)}</parameter></parameters>`;

        const userData = (attributes: string) =>
            `<parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1" ${attributes}>
               <type name="gpointer" c:type="gpointer"/>
             </parameter>`;

        writeFileSync(
            join(directory.path, "Handles-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <namespace name="Handles" version="1.0" shared-library="libhandles.so.0"
                 c:identifier-prefixes="Handles" c:symbol-prefixes="handles">
                 <alias name="Made" c:type="HandlesMade"><type name="gpointer" c:type="gpointer"/></alias>
                 <alias name="Received" c:type="HandlesReceived"><type name="guintptr" c:type="guintptr"/></alias>
                 <alias name="Foreign" c:type="HandlesForeign"><type name="gpointer" c:type="gpointer"/></alias>
                 <alias name="Derived" c:type="HandlesDerived"><type name="gpointer" c:type="gpointer"/></alias>
                 <callback name="Visit" c:type="HandlesVisit">
                   ${returns("none")}
                   <parameters>
                     <parameter name="handle" transfer-ownership="none">${type("Received")}</parameter>
                     ${userData('closure="1"')}
                   </parameters>
                 </callback>
                 <function name="make" c:identifier="handles_make">${returns("Made")}</function>
                 <function name="use_made" c:identifier="handles_use_made">${returns("none")}${takes("Made")}</function>
                 <function name="visit" c:identifier="handles_visit">
                   ${returns("none")}
                   <parameters>
                     <parameter name="func" transfer-ownership="none" scope="call" closure="1">${type("Visit")}</parameter>
                     ${userData("")}
                   </parameters>
                 </function>
                 <function name="use_received" c:identifier="handles_use_received">
                   ${returns("none")}${takes("Received")}
                 </function>
                 <function name="use_foreign" c:identifier="handles_use_foreign">
                   ${returns("none")}${takes("Foreign")}
                 </function>
                 <function name="try_foreign" c:identifier="handles_try_foreign">
                   ${returns("none")}${takes("Foreign", 'nullable="1" allow-none="1"')}
                 </function>
                 <function name="derive" c:identifier="handles_derive">${returns("Derived")}${takes("Foreign")}</function>
                 <function name="use_derived" c:identifier="handles_use_derived">
                   ${returns("none")}${takes("Derived")}
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Handles-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as Handles from "@gtkx/gi/handles";
            export const calls = [
                Handles.useMade(Handles.make()),
                Handles.visit((received: Handles.Received) => Handles.useReceived(received)),
                Handles.tryForeign(null),
                // @ts-expect-error no call returns a Handles.Foreign
                Handles.useForeign,
                // @ts-expect-error no call returns a Handles.Foreign
                Handles.derive,
                // @ts-expect-error only a call no application can make returns a Handles.Derived
                Handles.useDerived,
            ];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "handles", "handles.js"), "utf8");
        const binds = (name: string): boolean => module.includes(`"handles_${name}"`);
        expect(["use_foreign", "derive", "use_derived"].filter(binds)).toEqual([]);
        expect(["make", "use_made", "visit", "use_received", "try_foreign"].every(binds)).toBe(true);
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("Handles.useForeign").outcome).toBe("notFound");
        expect(reference.lookup("Handles.tryForeign").outcome).toBe("page");
    });

    it("takes a callback whose user data refers to it, as in the GIR files of older distributions", async () => {
        using directory = createProject();

        const add = (name: string, before: string, closures: { callback: string; data: string }) => `
            <function name="${name}" c:identifier="g_${name}_add_full">
              <return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>
              <parameters>
                <parameter name="priority" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter>
                ${before}
                <parameter name="function" transfer-ownership="none" scope="notified" ${closures.callback}>
                  <type name="GLib.SourceFunc" c:type="GSourceFunc"/>
                </parameter>
                <parameter name="data" transfer-ownership="none" nullable="1" allow-none="1" ${closures.data}>
                  <type name="gpointer" c:type="gpointer"/>
                </parameter>
                <parameter name="notify" transfer-ownership="none" nullable="1" allow-none="1" scope="async">
                  <type name="GLib.DestroyNotify" c:type="GDestroyNotify"/>
                </parameter>
              </parameters>
            </function>`;

        writeFileSync(
            join(directory.path, "Sources-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Sources" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Sources" c:symbol-prefixes="sources">
                 ${add("idle", "", { callback: 'closure="2" destroy="3"', data: 'closure="1"' })}
                 ${add(
                     "timeout",
                     `<parameter name="interval" transfer-ownership="none">
                        <type name="guint" c:type="guint"/>
                      </parameter>`,
                     { callback: 'destroy="4"', data: 'closure="2"' },
                 )}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Sources-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            import * as Sources from "@gtkx/gi/sources";
            const calls: string[] = [];
            const record = (name: string) => (): boolean => {
                calls.push(name);
                return false;
            };
            Sources.idle(GLib.PRIORITY_DEFAULT, record("idle"));
            Sources.timeout(GLib.PRIORITY_DEFAULT, 0, record("timeout"));
            while (calls.length < 2) GLib.MainContext.default().iteration(true);
            console.log(JSON.stringify(calls.toSorted()));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual(["idle", "timeout"]);
    });

    it("calls every callback of a function that gives them the same user data", async () => {
        using directory = createProject();
        const object = '<type name="GObject.Object" c:type="GObject*"/>';
        const text = '<type name="utf8" c:type="const gchar*"/>';

        const parameter = (name: string, type: string, attributes = "") =>
            `<parameter name="${name}" transfer-ownership="none" ${attributes}>${type}</parameter>`;

        const transform = '<type name="GObject.BindingTransformFunc" c:type="GBindingTransformFunc"/>';

        writeFileSync(
            join(directory.path, "Transforms-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="Gio" version="2.0"/>
               <namespace name="Transforms" version="1.0" shared-library="libgobject-2.0.so.0"
                 c:identifier-prefixes="Transforms" c:symbol-prefixes="transforms">
                 <function name="bind" c:identifier="g_object_bind_property_full">
                   <return-value transfer-ownership="none"><type name="GObject.Binding" c:type="GBinding*"/></return-value>
                   <parameters>
                     ${parameter("source", object)}
                     ${parameter("source_property", text)}
                     ${parameter("target", object)}
                     ${parameter("target_property", text)}
                     ${parameter("flags", '<type name="GObject.BindingFlags" c:type="GBindingFlags"/>')}
                     ${parameter("transform_to", transform, 'nullable="1" scope="notified" closure="7"')}
                     ${parameter("transform_from", transform, 'nullable="1" scope="notified" closure="7" destroy="8"')}
                     ${parameter("user_data", '<type name="gpointer" c:type="gpointer"/>', 'nullable="1"')}
                     ${parameter("notify", '<type name="GLib.DestroyNotify" c:type="GDestroyNotify"/>', 'scope="async"')}
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Transforms-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import { SimpleAction } from "@gtkx/gi/gio";
            import { BindingFlags } from "@gtkx/gi/gobject";
            import * as Transforms from "@gtkx/gi/transforms";
            const calls: string[] = [];
            const record = (name: string) => (): boolean => {
                calls.push(name);
                return false;
            };
            const bind = (to: (() => boolean) | null, from: (() => boolean) | null): void => {
                const source = SimpleAction.new("source", null);
                const target = SimpleAction.new("target", null);
                const binding = Transforms.bind(
                    source, "enabled", target, "enabled", BindingFlags.BIDIRECTIONAL, to, from,
                );
                source.setEnabled(false);
                target.setEnabled(!target.getEnabled());
                binding.unbind();
            };
            bind(record("to"), record("from"));
            bind(record("only to"), null);
            bind(null, record("only from"));
            console.log(JSON.stringify(calls));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual(["to", "from", "only to", "only from"]);
    });

    it("deprecates functions whose callbacks can never do their work", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "GUPnP-1.6.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="GUPnP" version="1.6" shared-library="libgupnp-1.6.so.0"
                 c:identifier-prefixes="GUPnP" c:symbol-prefixes="gupnp">
                 <function name="remove_raw_notify" c:identifier="gupnp_service_proxy_remove_raw_notify">
                   <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                   <parameters>
                     <parameter name="callback" transfer-ownership="none" scope="call" closure="1">
                       <type name="GLib.SourceFunc" c:type="GSourceFunc"/>
                     </parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1">
                       <type name="gpointer" c:type="gpointer"/>
                     </parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Gst-1.0", "GUPnP-1.6", "JavaScriptCore-6.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { debugAddLogFunction, debugRemoveLogFunction } from "@gtkx/gi/gst";
            import { removeRawNotify } from "@gtkx/gi/gupnp";
            import type { Class, Value, ValuePropertyFlags } from "@gtkx/gi/javascriptcore";
            declare const holder: Value;
            declare const flags: ValuePropertyFlags;
            declare const registered: Class;
            const callback = (): void => {};
            holder.objectDefinePropertyAccessor("answer", flags, 0n, callback, callback);
            registered.addConstructor(null, callback, 0n, null);
            registered.addConstructorVariadic(null, callback, 0n);
            registered.addMethod("run", callback, 0n, null);
            registered.addMethodVariadic("run", callback, 0n);
            registered.addProperty("answer", 0n, callback, callback);
            removeRawNotify(() => true);
            debugRemoveLogFunction(callback);
            debugRemoveLogFunction(null);
            debugAddLogFunction(callback);
            registered.getName();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        expect(deprecatedCalls(directory.path, consumer)).toEqual([
            ...Array.from({ length: 8 }, () => true),
            false,
            false,
            false,
        ]);

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const markdown = (name: string): string => {
            const page = reference.lookup(name);

            return page.outcome === "page" ? page.markdown : "";
        };

        expect(markdown("GUPnP.removeRawNotify")).toContain("Deprecated since 2.10");
        expect(markdown("JavaScriptCore.Class")).toContain("Deprecated since 2.10");
        expect(markdown("JavaScriptCore.Value")).toContain("Deprecated since 2.10");
        expect(markdown("Gst.debugRemoveLogFunction")).toContain("function debugRemoveLogFunction(func: null): number");
        expect(markdown("Gst.debugRemoveLogFunction")).toContain("@deprecated Since 2.10.");
    });

    it("binds a constructor that older GLib releases declare as a method both ways", async () => {
        using directory = createProject();
        const bytes = '<type name="Bytes" c:type="GBytes*"/>';

        const size = (name: string) =>
            `<parameter name="${name}" transfer-ownership="none"><type name="gsize" c:type="gsize"/></parameter>`;

        writeFileSync(
            join(directory.path, "Slices-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Slices" version="1.0" shared-library="libgobject-2.0.so.0,libglib-2.0.so.0"
                 c:identifier-prefixes="G" c:symbol-prefixes="g">
                 <record name="Bytes" c:type="GBytes" glib:type-name="GBytes" glib:get-type="g_bytes_get_type"
                   c:symbol-prefix="bytes">
                   <constructor name="new" c:identifier="g_bytes_new">
                     <return-value transfer-ownership="full">${bytes}</return-value>
                     <parameters>
                       <parameter name="data" transfer-ownership="none" nullable="1" allow-none="1">
                         <array length="1" zero-terminated="0" c:type="gconstpointer">
                           <type name="guint8" c:type="guint8"/>
                         </array>
                       </parameter>
                       ${size("size")}
                     </parameters>
                   </constructor>
                   <method name="new_from_bytes" c:identifier="g_bytes_new_from_bytes">
                     <return-value transfer-ownership="full">${bytes}</return-value>
                     <parameters>
                       <instance-parameter name="bytes" transfer-ownership="none">${bytes}</instance-parameter>
                       ${size("offset")}${size("length")}
                     </parameters>
                   </method>
                   <method name="get_size" c:identifier="g_bytes_get_size">
                     <return-value transfer-ownership="none"><type name="gsize" c:type="gsize"/></return-value>
                     <parameters>
                       <instance-parameter name="bytes" transfer-ownership="none">${bytes}</instance-parameter>
                     </parameters>
                   </method>
                 </record>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Slices-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import { Bytes } from "@gtkx/gi/slices";
            const bytes = Bytes.new(new Uint8Array([1, 2, 3, 4]));
            const slices: Bytes[] = [Bytes.newFromBytes(bytes, 1, 2), bytes.newFromBytes(1, 3)];
            console.log(JSON.stringify(slices.map((slice) => slice.getSize())));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([2, 3]);
    });

    it("omits a handle behind more pointers than its alias", async () => {
        using directory = createProject();
        const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;
        const returns = (body: string) => `<return-value transfer-ownership="none">${body}</return-value>`;

        const parameter = (name: string, body: string, attributes = "") =>
            `<parameter name="${name}" transfer-ownership="none" ${attributes}>${body}</parameter>`;

        const none = returns(type("none", "void"));

        const userData = (attributes: string) =>
            parameter("user_data", type("gpointer", "gpointer"), `nullable="1" allow-none="1" ${attributes}`);

        writeFileSync(
            join(directory.path, "Slots-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <namespace name="Slots" version="1.0" shared-library="libslots.so.0"
                 c:identifier-prefixes="Slots" c:symbol-prefixes="slots">
                 <alias name="Slot" c:type="SlotsSlot">${type("gpointer", "gpointer")}</alias>
                 <callback name="Visit" c:type="SlotsVisit">
                   ${none}
                   <parameters>${parameter("slot", type("Slot", "SlotsSlot*"))}${userData('closure="1"')}</parameters>
                 </callback>
                 <function name="get" c:identifier="slots_get">${returns(type("Slot", "SlotsSlot"))}</function>
                 <function name="use" c:identifier="slots_use">
                   ${none}<parameters>${parameter("slot", type("Slot", "SlotsSlot"))}</parameters>
                 </function>
                 <function name="pop" c:identifier="slots_pop">
                   ${none}<parameters>${parameter("slot", type("Slot", "SlotsSlot*"))}</parameters>
                 </function>
                 <function name="peek" c:identifier="slots_peek">${returns(type("Slot", "SlotsSlot*"))}</function>
                 <function name="visit" c:identifier="slots_visit">
                   ${none}
                   <parameters>
                     ${parameter("func", type("Visit", "SlotsVisit"), 'scope="call" closure="1"')}${userData("")}
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Slots-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as Slots from "@gtkx/gi/slots";
            export const calls = [
                Slots.use(Slots.get()),
                // @ts-expect-error C reads or writes handles through the pointer it takes
                Slots.pop,
                // @ts-expect-error C returns a pointer to handles
                Slots.peek,
                // @ts-expect-error the callback receives a pointer to handles
                Slots.visit,
            ];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "slots", "slots.js"), "utf8");
        expect(["pop", "peek", "visit"].filter((name) => module.includes(`"slots_${name}"`))).toEqual([]);
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("Slots.pop").outcome).toBe("notFound");
        expect(reference.lookup("Slots.use").outcome).toBe("page");
    });

    it.each([
        { mode: "leaves out by default", v3RequiredVfuncs: false },
        { mode: "must implement under future.v3RequiredVfuncs", v3RequiredVfuncs: true },
    ])(
        "lists the virtual functions the library calls unchecked that a subclass $mode",
        async ({ v3RequiredVfuncs }) => {
            using directory = createProject();
            const { gi } = resolveStore(directory.path);
            const girPath = resolveGirPath(undefined, directory.path);
            await runCodegen({ libraries: ["Gio-2.0"], girPath, gi, future: { v3RequiredVfuncs } });

            const incomplete = [
                "export class Enumerator extends Gio.FileEnumerator {}",
                "export class Monitor extends Gio.FileMonitor {}",
                "export class Model extends Gio.MenuModel { protected override vfuncIsMutable() { return true; } }",
                "export class FixedModel extends Gio.MenuModel { protected override vfuncGetNItems() { return 0; } }",
                "export class SignalModel extends withSignals(Gio.MenuModel, { done: {} }) {}",
                "export class Stream extends Gio.OutputStream {}",
            ];

            const consumer = `import * as Gio from "@gtkx/gi/gio";
            import { registerClass, withSignals } from "@gtkx/runtime";
            class ShelfBase extends Gio.FileEnumerator {
                protected override vfuncCloseFn(): boolean {
                    return true;
                }
            }
            const Shelf = registerClass(ShelfBase, { typeName: "ConsumerShelf" });
            export class LabelledShelf extends Shelf {}
            export const shelf = new Shelf({ container: Gio.fileNewForPath("/") });
            export class Memory extends Gio.MemoryOutputStream {}
            export class Menu extends Gio.Menu {
                protected override vfuncGetNItems(): number {
                    return super.vfuncGetNItems() + 1;
                }
            }
            ${expectedLines(incomplete, !v3RequiredVfuncs).join("\n")}`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);
        },
    );

    it.each([
        { mode: "accepts an object without by default", v3RequiredConstructProps: false },
        { mode: "requires under future.v3RequiredConstructProps", v3RequiredConstructProps: true },
    ])("lists the properties of GtkSourceView objects that it $mode", async ({ v3RequiredConstructProps }) => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["GtkSource-5"], girPath, gi, jsx, future: { v3RequiredConstructProps } });

        const incomplete = [
            "export const mark = new GtkSource.Mark();",
            'export const named = new GtkSource.Mark({ name: "line" });',
            "export const empty = new GtkSource.Mark({ category: null });",
            "export const loader = new GtkSource.FileLoader({ buffer });",
            "export const saver = new GtkSource.FileSaver({ file });",
            "export const region = new GtkSource.Region({});",
            "export const search = new GtkSource.SearchContext({ highlight: true });",
            "export const element = createElement(GtkSourceMark, {});",
            "export const nullElement = createElement(GtkSourceMark, { category: null });",
        ];

        const consumer = `import * as GtkSource from "@gtkx/gi/gtksource";
            import { GtkSourceMark } from "@gtkx/jsx/gtksource";
            import { createElement } from "react";
            const buffer = new GtkSource.Buffer();
            const file = new GtkSource.File();
            export const complete = [
                new GtkSource.Mark({ category: "bookmark" }),
                new GtkSource.FileLoader({ buffer, file }),
                new GtkSource.FileSaver({ buffer, file }),
                new GtkSource.Region({ buffer }),
                new GtkSource.SearchContext({ buffer }),
                createElement(GtkSourceMark, { category: "bookmark" }),
            ];
            ${expectedLines(incomplete, !v3RequiredConstructProps).join("\n")}`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("leaves pointers that nothing uses out of what callbacks and virtual functions receive", async () => {
        using directory = createProject();
        const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;
        const none = `<return-value transfer-ownership="none">${type("none", "void")}</return-value>`;
        const isTrue = `<return-value transfer-ownership="none">${type("gboolean", "gboolean")}</return-value>`;

        const pointer = (name: string, attributes = "") =>
            `<parameter name="${name}" transfer-ownership="none" nullable="1" ${attributes}>
               ${type("gpointer", "gpointer")}
             </parameter>`;

        writeFileSync(
            join(directory.path, "Progress-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Progress" version="1.0" shared-library="libglib-2.0.so.0,libgio-2.0.so.0"
                 c:identifier-prefixes="G" c:symbol-prefixes="g">
                 <callback name="StepCallback" c:type="SnapdProgressCallback">
                   ${none}
                   <parameters>
                     <parameter name="step" transfer-ownership="none">${type("guint", "guint")}</parameter>
                     ${pointer("deprecated")}
                     ${pointer("user_data", 'closure="2"')}
                   </parameters>
                 </callback>
                 <function name="each_step" c:identifier="g_hash_table_foreach">
                   ${none}
                   <parameters>
                     <parameter name="steps" transfer-ownership="none">
                       <type name="GLib.HashTable" c:type="GHashTable*">
                         ${type("guint", "guint")}${type("guint", "guint")}
                       </type>
                     </parameter>
                     <parameter name="func" transfer-ownership="none" scope="call" closure="2">
                       ${type("StepCallback", "SnapdProgressCallback")}
                     </parameter>
                     ${pointer("user_data")}
                   </parameters>
                 </function>
                 <interface name="Result" c:type="GAsyncResult" glib:type-name="GAsyncResult"
                   glib:get-type="g_async_result_get_type" glib:type-struct="ResultIface">
                   <method name="is_tagged" c:identifier="g_async_result_is_tagged">
                     ${isTrue}
                     <parameters>
                       <instance-parameter name="result" transfer-ownership="none">
                         ${type("Result", "GAsyncResult*")}
                       </instance-parameter>
                       <parameter name="tag" transfer-ownership="none">${type("utf8", "const char*")}</parameter>
                     </parameters>
                   </method>
                 </interface>
                 <record name="ResultIface" c:type="GAsyncResultIface" glib:is-gtype-struct-for="Result">
                   <field name="g_iface">${type("GObject.TypeInterface", "GTypeInterface")}</field>
                   <field name="get_user_data">${type("gpointer", "gpointer")}</field>
                   <field name="get_source_object">${type("gpointer", "gpointer")}</field>
                   <field name="is_tagged">
                     <callback name="is_tagged">
                       ${isTrue}
                       <parameters>
                         <parameter name="result" transfer-ownership="none">${type("Result", "GAsyncResult*")}</parameter>
                         ${pointer("user_data", 'closure="1"')}
                       </parameters>
                     </callback>
                   </field>
                 </record>
                 <class name="Task" c:type="GTask" parent="GObject.Object" glib:type-name="GTask"
                   glib:get-type="g_task_get_type">
                   <implements name="Result"/>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath([directory.path], directory.path);
        await runCodegen({ libraries: ["Progress-1.0"], girPath, gi });

        const consumer = `import * as GObject from "@gtkx/gi/gobject";
            import * as Progress from "@gtkx/gi/progress";
            import { registerClass } from "@gtkx/runtime";
            const received: Record<string, unknown[]> = {};
            Progress.eachStep(new Map([[1, 2]]), (...args: [step: number]) => {
                received.callback = args;
            });
            class ResultBase extends GObject.Object {
                vfuncIsTagged(...args: []): boolean {
                    received.vfunc = args;
                    return true;
                }
            }
            const Result = registerClass(ResultBase, { typeName: "ProgressResult", implements: [Progress.Result] });
            const results = [new Result().isTagged("tag"), new Progress.Task().vfuncIsTagged()];
            console.log(JSON.stringify({ received, results }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ received: { callback: [1], vfunc: [] }, results: [true, true] });
    });

    it("types the result of a call from the class it is given, as a tag name types querySelector", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gdk from "@gtkx/gi/gdk";
            import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            type Row = typeof Gtk.ListBoxRow | typeof Gtk.FlowBoxChild;
            export const read = async (clipboard: Gdk.Clipboard, label: Gtk.Label, stream: Gio.InputStream, row: Row) => {
                const files = await clipboard.readValueAsync(Gdk.FileList, 0, null);
                const uris = await Gdk.contentDeserializeAsync(stream, "text/uri-list", Gdk.FileList, 0, null);
                const box = label.getAncestor(Gtk.Box);
                const container = label.getAncestor(row);
                const widget: Gtk.Widget | null = label.getAncestor(Gtk.Box.prototype.__type__);
                const value: unknown = await clipboard.readValueAsync(Gdk.FileList.prototype.__type__, 0, null);
                const created = GObject.Object.newv(Gtk.Label, []);
                const mistyped = () => {
                    // @ts-expect-error the ancestor of a widget is a widget
                    label.getAncestor(Gdk.Display);
                    // @ts-expect-error a bare GType gives the type GIR declares
                    label.getAncestor(Gtk.Box.prototype.__type__) satisfies Gtk.Box | null;
                    // @ts-expect-error a union of classes gives a union of their instances
                    label.getAncestor(row) satisfies Gtk.ListBoxRow | null;
                };
                return [files.getFiles(), uris.getFiles(), box?.getSpacing(), container?.getIndex(), widget, value, created.getText(), mistyped];
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("documents the constructors of classes and records where an editor shows signature help", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const help = signatureHelp(
            directory.path,
            `import * as GLib from "@gtkx/gi/glib";
            import * as Gdk from "@gtkx/gi/gdk";
            import * as Gtk from "@gtkx/gi/gtk";
            export const button = new Gtk.Button();
            export const color = new Gdk.RGBA();
            export const bytes = new GLib.Bytes(null);
            export const application = new Gtk.Application();
            export const nothing = new Gtk.NothingAction();
            export class LabelledButton extends Gtk.Button {
                constructor() {
                    super();
                }
            }`,
        );

        expect(help.map(({ documentation }) => documentation)).toEqual([
            expect.stringContaining("Gtk.Button"),
            expect.stringContaining("Gdk.RGBA"),
            expect.stringContaining("GLib.Bytes"),
            expect.stringContaining("Gtk.Application"),
            expect.stringContaining("Gtk.NothingAction"),
            expect.stringContaining("Gtk.Button"),
        ]);

        expect(help[2]?.parameters).toEqual([expect.stringMatching(/\S/)]);

        const consumer = `import * as Gdk from "@gtkx/gi/gdk";
            import * as Gtk from "@gtkx/gi/gtk";
            import { type AnyClass, registerClass, type WrapperClass } from "@gtkx/runtime";
            declare const value: unknown;
            export const narrowed = value instanceof Gtk.Button ? value.getLabel() : value instanceof Gdk.RGBA ? value.red : null;
            // @ts-expect-error an abstract class cannot be constructed
            new Gtk.Widget();
            // @ts-expect-error a record whose instances a function creates cannot be constructed
            new Gtk.AccessibleList();
            export class CountingButton extends Gtk.Button {
                count(): number {
                    return this.getLabel()?.length ?? 0;
                }
            }
            export class EmptyWidget extends Gtk.Widget {}
            class TaggedButtonBase extends Gtk.Button {}
            export const TaggedButton = registerClass(TaggedButtonBase, { typeName: "ConsumerTaggedButton" });
            export const tagged: Gtk.Button = new TaggedButton({ label: "tagged" });
            export const counted: number = new CountingButton({ label: "counted" }).count();
            export const labelled: Gtk.Button = Gtk.Button.newWithLabel("label");
            export const prototype: Gtk.Button = Gtk.Button.prototype;
            export const classes: AnyClass<Gtk.Widget>[] = [Gtk.Button, Gtk.Widget];
            export const color: Gdk.RGBA = new Gdk.RGBA({ red: 1 });
            interface ButtonView extends Gtk.Button {}
            export const view: WrapperClass<typeof Gtk.Button, ButtonView> = Gtk.Button;
            export const button: typeof Gtk.Button = view;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("keeps the documentation and every overload of a registered class's constructors", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gtk from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            class TaggedButtonBase extends Gtk.Button {
                /** Creates a tagged button. */
                constructor() {
                    super({ label: "tagged" });
                }
            }
            class CaptionedButtonBase extends Gtk.Button {
                /** Creates a button showing a caption. */
                constructor(caption: string);
                /** Creates a button showing a caption and a tooltip. */
                constructor(caption: string, tooltip: string);
                constructor(caption: string, tooltip?: string) {
                    super({ label: caption, tooltipText: tooltip ?? null });
                }
            }
            class PlainButtonBase extends Gtk.Button {}
            const TaggedButton = registerClass(TaggedButtonBase, { typeName: "ConsumerDocumentedTaggedButton" });
            const CaptionedButton = registerClass(CaptionedButtonBase, { typeName: "ConsumerCaptionedButton" });
            const PlainButton = registerClass(PlainButtonBase, { typeName: "ConsumerPlainButton" });
            export const tagged = new TaggedButton();
            export const captioned = new CaptionedButton("caption");
            export const tooltipped = new CaptionedButton("caption", "tooltip");
            export const plain = new PlainButton({ label: "plain" });`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        expect(signatureHelp(directory.path, consumer).map(({ documentation }) => documentation)).toEqual([
            expect.stringContaining("Gtk.Button"),
            expect.stringContaining("Gtk.Button"),
            "Creates a tagged button.",
            "Creates a button showing a caption.",
            "Creates a button showing a caption and a tooltip.",
            expect.stringContaining("Gtk.Button"),
        ]);

        const spread = `import * as Gtk from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            class SpreadButtonBase extends Gtk.Button {
                next: SpreadButton | null = null;
                constructor(...args: any[]) {
                    super({ label: String(args[0]) });
                }
            }
            const SpreadButton = registerClass(SpreadButtonBase, { typeName: "ConsumerSpreadButton" });
            type SpreadButton = InstanceType<typeof SpreadButton>;
            export const spread: SpreadButton | null = new SpreadButton("spread", 1).next;
            // @ts-expect-error a button has no such method
            new SpreadButton().noSuchMethod();`;

        expect(diagnostics(directory.path, spread)).toEqual([]);
    });

    it("keeps the documentation and every overload of the constructors of a class extending withSignals", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gtk from "@gtkx/gi/gtk";
            import { withSignals } from "@gtkx/runtime";
            class CaptionedButtonBase extends Gtk.Button {
                /** Creates a button showing a caption. */
                constructor(caption: string);
                /** Creates a button showing a caption and a tooltip. */
                constructor(caption: string, tooltip: string);
                constructor(caption: string, tooltip?: string) {
                    super({ label: tooltip === undefined ? caption : \`\${caption} (\${tooltip})\` });
                }
            }
            export class SignalButton extends withSignals(Gtk.Button, { tagged: {} }) {}
            export class SignalCaptioned extends withSignals(CaptionedButtonBase, { tagged: {} }) {}
            export const button = new SignalButton({ label: "signal" });
            export const captioned = new SignalCaptioned("caption");
            export const tooltipped = new SignalCaptioned("caption", "tooltip");`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);

        expect(signatureHelp(directory.path, consumer).map(({ documentation }) => documentation)).toEqual([
            expect.stringContaining("Gtk.Button"),
            expect.stringContaining("Gtk.Button"),
            "Creates a button showing a caption.",
            "Creates a button showing a caption and a tooltip.",
        ]);

        const abstract = `import * as Gtk from "@gtkx/gi/gtk";
            import { withSignals } from "@gtkx/runtime";
            const AbstractBase = withSignals(Gtk.Widget, { poked: {} });
            // @ts-expect-error an abstract class cannot be constructed
            new AbstractBase();
            export class PokedWidget extends AbstractBase {}
            new PokedWidget().on("poked", () => {});`;

        expect(diagnostics(directory.path, abstract, { declaration: true })).toEqual([]);
    });

    it("types the handlers of Gio.File.copyAsync and moveAsync as the callbacks GIO invokes them as", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });
        writeFileSync(join(directory.path, "source.txt"), "GTKX");

        const consumer = `import { File, FileCopyFlags } from "@gtkx/gi/gio";
            const source = File.newForPath("source.txt");
            const copy = File.newForPath("copy.txt");
            const moved = File.newForPath("moved.txt");
            const progress: string[] = [];
            const results: boolean[] = [];
            const pending = setInterval(() => {}, 1000);
            await new Promise<void>((resolve) => {
                source.copyAsync(
                    copy,
                    FileCopyFlags.NONE,
                    0,
                    null,
                    (current: bigint, total: bigint) => progress.push(typeof current, typeof total),
                    (_source, result) => {
                        results.push(source.copyFinish(result));
                        resolve();
                    },
                );
            });
            await new Promise<void>((resolve) => {
                copy.moveAsync(moved, FileCopyFlags.NONE, 0, null, null, (_source, result) => {
                    results.push(copy.moveFinish(result));
                    resolve();
                });
            });
            clearInterval(pending);
            export const mistyped = () => [
                // @ts-expect-error GIO passes the byte counts as bigints
                source.copyAsync(copy, FileCopyFlags.NONE, 0, null, (current: string) => current, () => {}),
                // @ts-expect-error GIO passes the source file and the result to the ready handler
                source.moveAsync(moved, FileCopyFlags.NONE, 0, null, null, (result: Date) => result),
            ];
            console.log(JSON.stringify({ progress: [...new Set(progress)], results, exists: moved.queryExists(null) }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ progress: ["bigint"], results: [true, true], exists: true });
    });

    it("promisifies async methods GIR leaves unpaired and keeps the ready callback they took", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi });
        writeFileSync(join(directory.path, "source.txt"), "GTKX");

        const run = (consumer: string, command = [process.execPath, "consumer.ts"]): unknown => {
            expect(diagnostics(directory.path, consumer)).toEqual([]);
            const [file = "", ...args] = command;

            return JSON.parse(
                execFileSync(file, args, {
                    cwd: directory.path,
                    encoding: "utf8",
                    stdio: "pipe",
                    timeout: 20_000,
                }),
            );
        };

        const files = run(`import { File, FileCopyFlags, FileCreateFlags } from "@gtkx/gi/gio";
            import { Bytes } from "@gtkx/gi/glib";
            const target = File.newForPath("target.txt");
            const encode = (text: string) => new TextEncoder().encode(text);
            const read = (path: string) => new TextDecoder().decode(File.newForPath(path).loadContents(null)[1]);
            const etag: string | null = await target.replaceContentsBytesAsync(
                Bytes.new(encode("promise")),
                null,
                false,
                FileCreateFlags.NONE,
            );
            const awaited = read("target.txt");
            const pending = setInterval(() => {}, 1000);
            const finished = await new Promise<string | null>((resolve) => {
                target.replaceContentsBytesAsync(encode("callback"), null, false, FileCreateFlags.NONE, null, (_source, result) =>
                    resolve(target.replaceContentsFinish(result)[1]),
                );
            });
            clearInterval(pending);
            const progress: bigint[] = [];
            const copied: boolean = await File.newForPath("source.txt").copyAsync(
                File.newForPath("copy.txt"),
                FileCopyFlags.NONE,
                0,
                null,
                (current) => progress.push(current),
            );
            const moved: boolean = await File.newForPath("copy.txt").moveAsync(
                File.newForPath("moved.txt"),
                FileCopyFlags.NONE,
                0,
            );
            console.log(JSON.stringify({
                etags: [typeof etag, typeof finished],
                contents: [awaited, read("target.txt"), read("moved.txt")],
                copied,
                moved,
                progress: progress.length > 0 && progress.every((current) => typeof current === "bigint"),
            }));`);

        expect(files).toEqual({
            etags: ["string", "string"],
            contents: ["promise", "callback", "GTKX"],
            copied: true,
            moved: true,
            progress: true,
        });

        const manager = run(
            `import { BusType, DBusObjectManagerClient, DBusObjectManagerClientFlags } from "@gtkx/gi/gio";
            const manager: DBusObjectManagerClient = await DBusObjectManagerClient.newForBus(
                BusType.SESSION,
                DBusObjectManagerClientFlags.DO_NOT_AUTO_START,
                "org.gtkx.Absent",
                "/org/gtkx/Absent",
            );
            console.log(JSON.stringify({ isManager: manager instanceof DBusObjectManagerClient, owner: manager.getNameOwner() }));`,
            [resolveExecutable("dbus-run-session"), "--", process.execPath, "consumer.ts"],
        );

        expect(manager).toEqual({ isManager: true, owner: null });

        expect(
            deprecatedCalls(
                directory.path,
                `import { File, FileCreateFlags } from "@gtkx/gi/gio";
                declare const file: File;
                void file.replaceContentsBytesAsync(new Uint8Array(), null, false, FileCreateFlags.NONE);
                file.replaceContentsBytesAsync(new Uint8Array(), null, false, FileCreateFlags.NONE, null, () => {});`,
            ),
        ).toEqual([false, true]);

        const reference = loadApiReference({ libraries: ["Gio-2.0"], girPath, resolveFrom: directory.path });
        const page = reference.lookup("Gio.File");

        expect(page.outcome === "page" ? page.markdown : "").toContain(
            "cancellable: NativeInstance<Gio.Cancellable> | null, callback: Gio.AsyncReadyCallback | null): void",
        );
    });

    it("pairs a namespace function with the finish function its documentation names", async () => {
        using directory = createProject();

        const store = (name: string, identifier: string, attributes: string) => `
            <function name="${name}" c:identifier="${identifier}" ${attributes}>
              <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              <parameters>
                <parameter name="label" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
                <parameter name="cancellable" transfer-ownership="none" nullable="1" allow-none="1">
                  <type name="Gio.Cancellable" c:type="GCancellable*"/>
                </parameter>
                <parameter name="callback" transfer-ownership="none" nullable="1" allow-none="1" scope="async"
                  closure="3"><type name="Gio.AsyncReadyCallback" c:type="GAsyncReadyCallback"/></parameter>
                <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1">
                  <type name="gpointer" c:type="gpointer"/>
                </parameter>
              </parameters>
            </function>`;

        writeFileSync(
            join(directory.path, "Secret-1.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="Gio" version="2.0"/>
               <namespace name="Secret" version="1" shared-library="libsecret-1.so.0" c:identifier-prefixes="Secret"
                 c:symbol-prefixes="secret">
                 ${store("password_storev_binary", "secret_password_storev_binary", 'shadows="password_store_binary"')}
                 ${store("password_clearv", "secret_password_clearv", 'shadows="password_clear" glib:finish-func="password_clear_finish"')}
                 <function name="password_store_finish" c:identifier="secret_password_store_finish" throws="1">
                   <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                   <parameters>
                     <parameter name="result" transfer-ownership="none">
                       <type name="Gio.AsyncResult" c:type="GAsyncResult*"/>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="password_clear_finish" c:identifier="secret_password_clear_finish" throws="1">
                   <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                   <parameters>
                     <parameter name="result" transfer-ownership="none">
                       <type name="Gio.AsyncResult" c:type="GAsyncResult*"/>
                     </parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Secret-1"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi: { ...gi, shouldKeepSources: true } });
        expect(sourceDiagnostics(gi.storeDir, "secret")).toEqual([]);

        const consumer = `import * as Secret from "@gtkx/gi/secret";
            export const stored: Promise<boolean> = Secret.passwordStoreBinary("label");
            Secret.passwordStoreBinary("label", null, (_source, result) => Secret.passwordStoreFinish(result));
            export const cleared: Promise<boolean> = Secret.passwordClear("label");
            // @ts-expect-error a function GIR pairs with its finish function returns only a promise
            Secret.passwordClear("label", null, (_source, result) => Secret.passwordClearFinish(result));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        expect(
            deprecatedCalls(
                directory.path,
                `import * as Secret from "@gtkx/gi/secret";
                void Secret.passwordStoreBinary("label");
                Secret.passwordStoreBinary("label", null, () => {});`,
            ),
        ).toEqual([false, true]);

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const page = reference.lookup("Secret.passwordStoreBinary");

        expect(page.outcome === "page" ? page.markdown : "").toContain(
            "function passwordStoreBinary(label: string, cancellable: NativeInstance<Gio.Cancellable> | null, callback: Gio.AsyncReadyCallback | null): void",
        );
    });

    it("passes an argument that follows the callback of an async function and resolves its promise", async () => {
        using directory = createProject();
        const girPath = writeTasksGir(directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Tasks-1"], girPath, gi });

        const consumer = `import type { File } from "@gtkx/gi/gio";
            import * as Tasks from "@gtkx/gi/tasks";
            const created: File = await Tasks.newTmpDirWithFlagsAsync("gtkx-XXXXXX", 0, null, 1);
            const controller = new AbortController();
            controller.abort();
            const aborted = await Tasks.newTmpDirWithFlagsAsync("gtkx-XXXXXX", 0, controller.signal, 1).catch(
                (error: unknown) => error === controller.signal.reason,
            );
            console.log(JSON.stringify([created.getBasename()?.startsWith("gtkx-"), aborted]));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        expect(consumerOutput(directory.path)).toEqual([true, true]);
    });

    it("promisifies a function whose finish function takes the source object", async () => {
        using directory = createProject();
        const girPath = writeTasksGir(directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Tasks-1"], girPath, gi: { ...gi, shouldKeepSources: true } });
        expect(sourceDiagnostics(gi.storeDir, "tasks")).toEqual([]);
        writeFileSync(join(directory.path, "source.txt"), "GTKX");

        const consumer = `import { File } from "@gtkx/gi/gio";
            import { Error as GLibError } from "@gtkx/gi/glib";
            import * as Tasks from "@gtkx/gi/tasks";
            const copy = File.newForPath("copy.txt");
            const copied: boolean = await Tasks.fileCopy(File.newForPath("source.txt"), copy, 0, 0, null, null, null);
            const text = new TextDecoder().decode(copy.loadContents(null)[1]);
            const deleted: boolean = await Tasks.fileDeleteAsync(copy, 0);
            const missing = await Tasks.fileDeleteAsync(copy, 0).catch((error: unknown) => error instanceof GLibError);
            const made: boolean = await Tasks.fileMakeDirectory(File.newForPath("promise"), 0);
            const pending = setInterval(() => {}, 1000);
            const called = await new Promise<boolean>((resolve) => {
                const folder = File.newForPath("callback");
                Tasks.fileMakeDirectory(folder, 0, null, (_source, result) =>
                    resolve(Tasks.fileMakeDirectoryFinish(folder, result)),
                );
            });
            clearInterval(pending);
            console.log(JSON.stringify([copied, text, deleted, missing, made, called]));
            export const refused = (): void => {
                // @ts-expect-error the finish function needs the object
                void Tasks.fileMakeDirectory(null, 0);
                Tasks.fileMakeDirectory(null, 0, null, null);
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        expect(consumerOutput(directory.path)).toEqual([true, "GTKX", true, true, true, true]);

        expect(
            deprecatedCalls(
                directory.path,
                `import type { File } from "@gtkx/gi/gio";
                import * as Tasks from "@gtkx/gi/tasks";
                declare const file: File;
                void Tasks.fileDeleteAsync(file, 0);
                Tasks.fileDeleteAsync(file, 0, null, () => {});`,
            ),
        ).toEqual([false, true]);

        const reference = loadApiReference({ libraries: ["Tasks-1"], girPath, resolveFrom: directory.path });
        const page = reference.lookup("Tasks.fileDeleteAsync");

        expect(page.outcome === "page" ? page.markdown : "").toContain(
            "cancellable: NativeInstance<Gio.Cancellable> | null, callback: Gio.AsyncReadyCallback | null): void",
        );
    });

    it("omits functions that keep reading a borrowed buffer after they return", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0", "GdkPixbuf-2.0", "Gst-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { TlsPassword, TlsPasswordFlags } from "@gtkx/gi/gio";
            import { Pixbuf } from "@gtkx/gi/gdkpixbuf";
            import { Bytes, Variant, VariantType } from "@gtkx/gi/glib";
            import { Buffer, Memory } from "@gtkx/gi/gst";
            const password = TlsPassword.new(TlsPasswordFlags.NONE, "GTKX");
            // @ts-expect-error the variant keeps the array until its destroy notify runs
            void Variant.newFromData;
            // @ts-expect-error the password keeps the array until its destroy notify runs
            void password.setValueFull;
            // @ts-expect-error the pixbuf can keep pointing into the array
            void Pixbuf.newFromInline;
            // @ts-expect-error the buffer keeps the array until its destroy notify runs
            void Buffer.newWrappedFull;
            // @ts-expect-error the memory keeps the array until its destroy notify runs
            void Memory.newWrapped;
            const data = new Uint8Array([1, 2, 3]);
            const variant = Variant.newFromBytes(new VariantType("ay"), Bytes.new(data));
            password.setValue(data);
            data.fill(9);
            console.log(JSON.stringify({
                newFromData: "newFromData" in Variant,
                setValueFull: "setValueFull" in password,
                newFromInline: "newFromInline" in Pixbuf,
                newWrappedFull: "newWrappedFull" in Buffer,
                newWrapped: "newWrapped" in Memory,
                variant: Array.from(variant.getDataAsBytes().getData() ?? []),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            newFromData: false,
            setValueFull: false,
            newFromInline: false,
            newWrappedFull: false,
            newWrapped: false,
            variant: [1, 2, 3],
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (symbol: string) => {
            const result = reference.lookup(symbol);

            return result.outcome === "page" ? result.markdown : "";
        };

        expect(page("GLib.Variant")).toContain("### `newFromBytes`");
        expect(page("GLib.Variant")).not.toContain("### `newFromData`");
        expect(page("Gio.TlsPassword")).toContain("### `setValue`");
        expect(page("Gio.TlsPassword")).not.toContain("### `setValueFull`");
        expect(page("GdkPixbuf.Pixbuf")).toContain("### `newFromBytes`");
        expect(page("GdkPixbuf.Pixbuf")).not.toContain("### `newFromInline`");
        expect(page("Gst.Buffer")).toContain("### `newWrapped`");
        expect(page("Gst.Buffer")).not.toContain("### `newWrappedFull`");
        expect(page("Gst.Memory")).toContain("### `isType`");
        expect(page("Gst.Memory")).not.toContain("### `newWrapped`");
    });

    it("omits functions that keep a borrowed string after they return", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0", "Pango-1.0", "Gst-1.0", "Soup-3.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gst from "@gtkx/gi/gst";
            import * as Pango from "@gtkx/gi/pango";
            import * as Soup from "@gtkx/gi/soup";
            const name = "gtkx-borrowed-string";
            const source = GLib.idleSourceNew();
            const task = Gio.Task.new(null, null, null);
            const value = new GObject.Value();
            value.init(GObject.TYPE_STRING);
            const description = Pango.FontDescription.new();
            const structure = Gst.Structure.newEmpty("initial");
            const id = Gst.IdStr.new();
            // @ts-expect-error the quark table keeps the string
            void GLib.quarkFromStaticString;
            // @ts-expect-error the quark table keeps the string
            void GLib.internStaticString;
            // @ts-expect-error the quark table keeps the string
            void GLib.errorDomainRegisterStatic;
            // @ts-expect-error the source keeps the string
            void source.setStaticName;
            // @ts-expect-error the iterator keeps the strings
            void GLib.UriParamsIter.prototype.init;
            // @ts-expect-error the task keeps the string
            void task.setStaticName;
            // @ts-expect-error the value keeps the string
            void value.setStaticString;
            // @ts-expect-error the value keeps the string
            void value.setInternedString;
            // @ts-expect-error the parameter specification keeps its strings
            void GObject.ParamFlags.STATIC_NAME;
            // @ts-expect-error the parameter specification keeps its strings
            void GObject.ParamFlags.STATIC_NICK;
            // @ts-expect-error the parameter specification keeps its strings
            void GObject.ParamFlags.STATIC_BLURB;
            // @ts-expect-error the parameter specification keeps its strings
            void GObject.PARAM_STATIC_STRINGS;
            // @ts-expect-error the description keeps the string
            void description.setFamilyStatic;
            // @ts-expect-error the description keeps the string
            void description.setFeaturesStatic;
            // @ts-expect-error the description keeps the string
            void description.setVariationsStatic;
            // @ts-expect-error the iterator keeps the text
            void Pango.ScriptIter.new;
            // @ts-expect-error the structure keeps the string
            void Gst.Structure.newStaticStrEmpty;
            // @ts-expect-error the structure keeps the string
            void structure.setNameStaticStr;
            // @ts-expect-error the caps keep the string
            void Gst.Caps.newStaticStrEmptySimple;
            // @ts-expect-error the features keep the string
            void Gst.CapsFeatures.newSingleStaticStr;
            // @ts-expect-error the identifier keeps the string
            void id.setStaticStr;
            // @ts-expect-error the element class keeps the strings
            void Gst.ElementClass.prototype.setStaticMetadata;
            // @ts-expect-error the event keeps the name
            void Gst.Event.newSinkMessage;
            // @ts-expect-error the message can keep or free the buffer
            void Soup.ServerMessage.prototype.setResponse;
            const quark = GLib.quarkFromString(name);
            source.setName(name);
            task.setName(name);
            value.setString(name);
            description.setFamily(name);
            structure.setName(name);
            id.set(name);
            const spec = GObject.paramSpecString(name, name, null, null, GObject.ParamFlags.READWRITE);
            let staticNickRejected = false;
            try {
                GObject.paramSpecString(name, name, null, null, GObject.ParamFlags.READWRITE | 0x40);
            } catch {
                staticNickRejected = true;
            }
            console.log(JSON.stringify({
                removed: [
                    "quarkFromStaticString" in GLib,
                    "internStaticString" in GLib,
                    "errorDomainRegisterStatic" in GLib,
                    "setStaticName" in source,
                    "init" in GLib.UriParamsIter.prototype,
                    "setStaticName" in task,
                    "setStaticString" in value,
                    "setInternedString" in value,
                    "STATIC_NAME" in GObject.ParamFlags,
                    "STATIC_NICK" in GObject.ParamFlags,
                    "STATIC_BLURB" in GObject.ParamFlags,
                    "PRIVATE" in GObject.ParamFlags,
                    "PARAM_STATIC_STRINGS" in GObject,
                    "setFamilyStatic" in description,
                    "setFeaturesStatic" in description,
                    "setVariationsStatic" in description,
                    "new" in Pango.ScriptIter,
                    "newStaticStrEmpty" in Gst.Structure,
                    "setNameStaticStr" in structure,
                    "setValueStaticStr" in structure,
                    "takeValueStaticStr" in structure,
                    "newStaticStrEmptySimple" in Gst.Caps,
                    "setValueStaticStr" in Gst.Caps.prototype,
                    "newSingleStaticStr" in Gst.CapsFeatures,
                    "addStaticStr" in Gst.CapsFeatures.prototype,
                    "setStaticStr" in id,
                    "setStaticStrWithLen" in id,
                    "setStaticMetadata" in Gst.ElementClass.prototype,
                    "addStaticMetadata" in Gst.ElementClass.prototype,
                    "setStaticMetadata" in Gst.DeviceProviderClass.prototype,
                    "addStaticMetadata" in Gst.DeviceProviderClass.prototype,
                    "setResponse" in Soup.ServerMessage.prototype,
                    "newSinkMessage" in Gst.Event,
                ].filter(Boolean).length,
                copies: [
                    GLib.quarkToString(quark),
                    GLib.internString(name),
                    source.getName(),
                    task.getName(),
                    value.getString(),
                    description.getFamily(),
                    structure.getName(),
                    Gst.Structure.newEmpty(name).getName(),
                    Gst.Caps.newEmptySimple(name).toString(),
                    Gst.CapsFeatures.newSingle("gtkx:BorrowedString").getNth(0),
                    id.asStr(),
                    Gst.Event.newCustom(Gst.EventType.SINK_MESSAGE, Gst.Structure.newEmpty(name)).getStructure()?.getName(),
                    spec.getName(),
                    spec.getNick(),
                ],
                staticNickRejected,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            removed: 0,
            copies: [
                ...Array.from({ length: 9 }, () => "gtkx-borrowed-string"),
                "gtkx:BorrowedString",
                ...Array.from({ length: 4 }, () => "gtkx-borrowed-string"),
            ],
            staticNickRejected: true,
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (symbol: string) => {
            const result = reference.lookup(symbol);

            return result.outcome === "page" ? result.markdown : "";
        };

        expect(page("GLib.Source")).toContain("### `setName`");
        expect(page("GLib.Source")).not.toContain("### `setStaticName`");
        expect(page("GObject.Value")).toContain("### `setString`");
        expect(page("GObject.Value")).not.toContain("### `setStaticString`");
        expect(page("Pango.FontDescription")).toContain("### `setFamily`");
        expect(page("Pango.FontDescription")).not.toContain("### `setFamilyStatic`");
        expect(page("Gst.Structure")).toContain("### `newEmpty`");
        expect(page("Gst.Structure")).not.toContain("### `newStaticStrEmpty`");
        expect(page("Gst.Event")).toContain("### `newCustom`");
        expect(page("Gst.Event")).not.toContain("### `newSinkMessage`");
        expect(page("Soup.ServerMessage")).toContain("### `setStatus`");
        expect(page("Soup.ServerMessage")).not.toContain("### `setResponse`");
    });

    it("omits functions that keep a pointer into an argument after they return", async () => {
        using directory = createProject();
        const libraries = ["Gtk-4.0", "Json-1.0", "GstBase-1.0", "GstRtp-1.0", "GstVideo-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as Gst from "@gtkx/gi/gst";
            import * as GstBase from "@gtkx/gi/gstbase";
            import * as GstRtp from "@gtkx/gi/gstrtp";
            import * as GstVideo from "@gtkx/gi/gstvideo";
            import type * as Gtk from "@gtkx/gi/gtk";
            import * as Json from "@gtkx/gi/json";
            import * as Pango from "@gtkx/gi/pango";
            const description = Pango.FontDescription.new();
            // @ts-expect-error the description keeps the merged description's strings
            void description.mergeStatic;
            // @ts-expect-error the context keeps the poll record
            void GLib.MainContext.prototype.addPoll;
            // @ts-expect-error the source keeps the poll record
            void GLib.Source.prototype.addPoll;
            // @ts-expect-error the widget keeps the label without a reference
            export type MnemonicLabel = Gtk.Widget["addMnemonicLabel"];
            // @ts-expect-error the iterator keeps the object without a reference
            void Json.ObjectIter.prototype.init;
            // @ts-expect-error the reader keeps the data
            void GstBase.ByteReader.prototype.init;
            // @ts-expect-error the matrix keeps the video infos
            void GstVideo.VideoMetaTransformMatrix.prototype.init;
            // @ts-expect-error the resource list keeps the record
            void Gio.StaticResource.prototype.init;
            description.merge(Pango.FontDescription.fromString("Cantarell Bold 11"), true);
            Gst.init();
            const rtcp = GstRtp.RTCPBuffer.newTakeData([0x80, 201, 0, 1, 0, 0, 0, 1]);
            const kept = Gst.Buffer.newAllocate(null, 8, null);
            const replaced = Gst.Buffer.newAllocate(null, 4, null);
            if (kept === null || replaced === null) throw new Error("allocation failed");
            const [changed] = Gst.MiniObject.take(replaced.miniObject, kept.miniObject);
            console.log(JSON.stringify({
                removed: [
                    "mergeStatic" in description,
                    "addPoll" in GLib.MainContext.prototype,
                    "removePoll" in GLib.MainContext.prototype,
                    "addPoll" in GLib.Source.prototype,
                    "removePoll" in GLib.Source.prototype,
                    "init" in Json.ObjectIter.prototype,
                    "initOrdered" in Json.ObjectIter.prototype,
                    "init" in GstBase.ByteReader.prototype,
                    "init" in GstBase.BitReader.prototype,
                    "initWithData" in GstBase.ByteWriter.prototype,
                    "init" in GstVideo.VideoMetaTransformMatrix.prototype,
                    "init" in Gio.StaticResource.prototype,
                    "initStart" in Pango.GlyphItemIter.prototype,
                    "initEnd" in Pango.GlyphItemIter.prototype,
                ].filter(Boolean).length,
                family: description.getFamily(),
                rtcp: [GstRtp.RTCPBuffer.validate(rtcp), rtcp.getSize()],
                taken: [changed, kept.miniObject.refcount],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            removed: 0,
            family: "Cantarell",
            rtcp: [true, 8],
            taken: [true, 2],
        });
    });

    it("omits functions that read a string past the copy they receive and binds the safe alternatives", async () => {
        using directory = createProject();
        const libraries = ["PangoCairo-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            import * as Pango from "@gtkx/gi/pango";
            import * as PangoCairo from "@gtkx/gi/pangocairo";
            // @ts-expect-error C writes one attribute per character whatever the count says
            void Pango.defaultBreak;
            // @ts-expect-error C writes one attribute per character whatever the count says
            void Pango.break_;
            // @ts-expect-error C writes one attribute per character whatever the count says
            void Pango.tailorBreak;
            // @ts-expect-error C writes one attribute per character whatever the count says
            void Pango.attrBreak;
            // @ts-expect-error C writes one attribute per character whatever the count says
            void Pango.getLogAttrs;
            // @ts-expect-error C reads the item text inside a separate copy of the paragraph
            void Pango.shapeFull;
            // @ts-expect-error C reads the item text inside a separate copy of the paragraph
            void Pango.shapeWithFlags;
            // @ts-expect-error C reads the text at offsets the item holds
            void Pango.shapeItem;
            // @ts-expect-error C reads the text at offsets the item holds
            void Pango.GlyphItem.prototype.split;
            // @ts-expect-error C reads the text at offsets the item holds
            void Pango.GlyphItem.prototype.applyAttrs;
            // @ts-expect-error C reads the text at offsets the item holds
            void Pango.GlyphItem.prototype.letterSpace;
            // @ts-expect-error C reads the text at offsets the item holds
            void PangoCairo.showGlyphItem;
            // @ts-expect-error C reads before the copy of the string
            void GLib.utf8PrevChar;
            // @ts-expect-error C compares pointers into separate copies
            void GLib.utf8FindNextChar;
            // @ts-expect-error C compares pointers into separate copies
            void GLib.utf8FindPrevChar;
            // @ts-expect-error C compares pointers into separate copies
            void GLib.utf8PointerToOffset;
            // @ts-expect-error C compares pointers into separate copies
            void GLib.Uri.unescapeSegment;
            // @ts-expect-error C compares pointers into separate copies
            void GLib.uriUnescapeSegment;
            // @ts-expect-error C returns a pointer into the copy of the string
            void GLib.VariantType.stringScan;
            // @ts-expect-error C returns a pointer into the copy of the string
            void GLib.variantTypeStringScan;
            // @ts-expect-error C returns a pointer into the copy of the string
            void HarfBuzz.bufferDeserializeGlyphs;
            // @ts-expect-error C returns a pointer into the copy of the string
            void HarfBuzz.bufferDeserializeUnicode;
            // @ts-expect-error C writes a pointer into the copy of a string
            void GLib.variantParse;
            // @ts-expect-error C writes a pointer into the copy of a string
            void GLib.Completion.prototype.completeUtf8;
            // @ts-expect-error the text is parsed whole
            void GLib.Variant.parse(null, "1", null, null);
            const layout = Pango.Layout.new(PangoCairo.FontMap.getDefault().createContext());
            layout.setText("ab c", -1);
            const wordStarts = (attrs: Pango.LogAttr[]) => attrs.map((attr) => attr.isWordStart);
            const parses = (text: string) => {
                try {
                    return GLib.Variant.parse(null, text).print(true);
                } catch {
                    return null;
                }
            };
            console.log(JSON.stringify({
                removed: [
                    "defaultBreak" in Pango,
                    "break_" in Pango,
                    "tailorBreak" in Pango,
                    "attrBreak" in Pango,
                    "getLogAttrs" in Pango,
                    "shapeFull" in Pango,
                    "shapeWithFlags" in Pango,
                    "shapeItem" in Pango,
                    "split" in Pango.GlyphItem.prototype,
                    "applyAttrs" in Pango.GlyphItem.prototype,
                    "letterSpace" in Pango.GlyphItem.prototype,
                    "showGlyphItem" in PangoCairo,
                    "utf8PrevChar" in GLib,
                    "utf8FindNextChar" in GLib,
                    "utf8FindPrevChar" in GLib,
                    "utf8PointerToOffset" in GLib,
                    "unescapeSegment" in GLib.Uri,
                    "uriUnescapeSegment" in GLib,
                    "stringScan" in GLib.VariantType,
                    "variantTypeStringScan" in GLib,
                    "bufferDeserializeGlyphs" in HarfBuzz,
                    "bufferDeserializeUnicode" in HarfBuzz,
                    "variantParse" in GLib,
                    "completeUtf8" in GLib.Completion.prototype,
                ].filter(Boolean).length,
                wordStarts: [wordStarts(layout.getLogAttrs()), wordStarts(layout.getLogAttrsReadonly())],
                parsed: [parses("[1, 2]"), parses("1 2"), GLib.Variant.parse(new GLib.VariantType("ay"), "[3]").print(true)],
                characters: Number(GLib.utf8Strlen("héllo", 3)),
                unescaped: GLib.Uri.unescapeString("a%20b", null),
                validType: [GLib.VariantType.stringIsValid("a{sv}"), GLib.VariantType.stringIsValid("a{sv")],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            removed: 0,
            wordStarts: [
                [1, 0, 0, 1, 0],
                [1, 0, 0, 1, 0],
            ],
            parsed: ["[1, 2]", null, "[byte 0x03]"],
            characters: 2,
            unescaped: "a b",
            validType: [true, false],
        });
    });

    it("passes arrays of strings that GIR types as one string", async () => {
        using directory = createProject();

        const strings = (name: string, cType: string, length: string, lengthType: string) =>
            `<parameter name="${name}" transfer-ownership="none"><type name="utf8" c:type="${cType}"/></parameter>
             <parameter name="${length}" transfer-ownership="none"><type name="${lengthType}" c:type="${lengthType}"/></parameter>`;

        writeFileSync(
            join(directory.path, "Strings-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Strings" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Strings" c:symbol-prefixes="strings">
                 <function name="compile" c:identifier="gst_hip_rtc_compile">
                   <return-value transfer-ownership="full" nullable="1"><type name="utf8" c:type="gchar*"/></return-value>
                   <parameters>
                     <parameter name="source" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
                     ${strings("options", "const gchar**", "num_options", "guint")}
                   </parameters>
                 </function>
                 <function name="update_array" c:identifier="tracker_sparql_connection_update_array_async">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>${strings("sparql", "gchar**", "sparql_length", "gint")}</parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Strings-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import * as Strings from "@gtkx/gi/strings";
            export const compile = (): string | null => Strings.compile("void k() {}", ["-O2", "-g"]);
            export const update = (): void => Strings.updateArray(["INSERT DATA {}", "DELETE DATA {}"]);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("passes lists of strings that end with NULL and that GIR types as one string", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            const shown = (): string[] =>
                ["first", "second", "third"].filter(
                    (domain) => !GLib.logWriterDefaultWouldDrop(GLib.LogLevelFlags.LEVEL_DEBUG, domain),
                );
            const shownFor = (domains: readonly string[] | null): string[] => {
                GLib.logWriterDefaultSetDebugDomains(domains);
                return shown();
            };
            console.log(JSON.stringify([shownFor(["first", "third"]), shownFor([]), shownFor(null)]));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([["first", "third"], [], []]);
    });

    it("omits functions and vtable slots that take a pointer to one number of undeclared extent", async () => {
        using directory = createProject();
        const libraries = ["Gtk-4.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            // @ts-expect-error the reference count is an address the caller shares
            void GLib.atomicRefCountInc;
            // @ts-expect-error the reference count is an address the caller shares
            void GLib.refCountCompare;
            const encoder = new TextEncoder();
            const key = encoder.encode("key");
            const data = encoder.encode("The quick brown fox jumps over the lazy dog");
            const rand = GLib.Rand.newWithSeed(7);
            rand.setSeed(7);
            console.log(JSON.stringify({
                removed: ["atomicRefCountInc" in GLib, "refCountCompare" in GLib].filter(Boolean).length,
                hmac: [
                    GLib.computeHmacForData(GLib.ChecksumType.SHA256, key, data),
                    GLib.computeHmacForBytes(GLib.ChecksumType.SHA256, key, data),
                ],
                seeded: rand.int() === GLib.Rand.newWithSeed(7).int(),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            removed: 0,
            hmac: Array.from({ length: 2 }, () => "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"),
            seeded: true,
        });

        const subclasses = `import { EntryBuffer } from "@gtkx/gi/gtk";
            export abstract class MeasuredBuffer extends EntryBuffer {
                probe(): void {
                    // @ts-expect-error the byte count is written through a pointer
                    void super.vfuncGetText;
                }
            }`;

        expect(diagnostics(directory.path, subclasses)).toEqual([]);
    });

    it("binds the outputs, arrays and vtable slots the override tables describe", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const declarations = `import type * as GLib from "@gtkx/gi/glib";
            import * as Gio from "@gtkx/gi/gio";
            import { Widget } from "@gtkx/gi/gtk";
            export abstract class ExpandingWidget extends Widget {
                protected override vfuncComputeExpand(): [boolean, boolean] {
                    return super.vfuncComputeExpand();
                }
            }
            export abstract class WatchingSettings extends Gio.Settings {
                protected override vfuncChangeEvent(keys: GLib.Quark[]): boolean {
                    return super.vfuncChangeEvent(keys);
                }
            }`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            import { registerClass } from "@gtkx/runtime";
            const SizedAnimation = registerClass(
                class extends GdkPixbuf.PixbufAnimation {
                    protected override vfuncGetSize(): [number, number] {
                        return [3, 4];
                    }
                },
                { typeName: "ConsumerSizedAnimation" },
            );
            const animation = new SizedAnimation();
            const face = HarfBuzz.faceGetEmpty();
            const gsubTag = 0x47535542;
            const missingTag = 0x5a5a5a5a;
            const encoder = new TextEncoder();
            const data = encoder.encode("The quick brown fox jumps over the lazy dog");
            const hmac = GLib.Hmac.new(GLib.ChecksumType.SHA256, encoder.encode("key"));
            if (hmac === null) {
                throw new Error("GLib has no SHA-256 HMAC");
            }
            hmac.update(data.subarray(0, 19));
            hmac.update(data.subarray(19));
            const object = new GObject.Object();
            const handler = object.connect("notify", () => {});
            const cleared = GObject.clearSignalHandler(handler, object);
            console.log(JSON.stringify({
                digest: Array.from(hmac.getDigest(), (byte) => byte.toString(16).padStart(2, "0")).join(""),
                cleared: [Number(cleared), GObject.signalHandlerIsConnected(object, handler)],
                size: [animation.getWidth(), animation.getHeight()],
                language: HarfBuzz.otLayoutScriptFindLanguage(face, gsubTag, 0, missingTag),
                axis: HarfBuzz.otVarFindAxis(face, missingTag).slice(0, 2),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            digest: "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
            cleared: [0, false],
            size: [3, 4],
            language: [0, 0xffff],
            axis: [0, 0xffffffff],
        });
    });

    it("binds the GStreamer results that the direction table stores through undirected pointers", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GstRtp-1.0", "GstTag-1.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const declarations = `import type * as Gst from "@gtkx/gi/gst";
            import type * as GstRtp from "@gtkx/gi/gstrtp";
            import * as GstTag from "@gtkx/gi/gsttag";
            export const quality = (packet: GstRtp.RTCPPacket): [boolean, number, number, number, number] =>
                packet.xrGetVoipQualityMetrics();
            export const entry = (packet: GstRtp.RTCPPacket): GstRtp.RTCPSDESType => packet.sdesCopyEntry()[1];
            export abstract class SizedDemux extends GstTag.TagDemux {
                protected override vfuncIdentifyTag(buffer: Gst.Buffer, startTag: boolean): [boolean, number] {
                    return [startTag, buffer.getSize()];
                }
                protected override vfuncParseTag(
                    buffer: Gst.Buffer,
                    startTag: boolean,
                    tagSize: number,
                ): [GstTag.TagDemuxResult, number, Gst.TagList | null] {
                    return [GstTag.TagDemuxResult.AGAIN, tagSize + buffer.getSize(), null];
                }
            }`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            import * as GstBase from "@gtkx/gi/gstbase";
            import { registerClass } from "@gtkx/runtime";
            Gst.init([]);
            const ScaledParse = registerClass(
                class extends GstBase.BaseParse {
                    protected override vfuncConvert(
                        srcFormat: Gst.Format,
                        srcValue: bigint,
                        destFormat: Gst.Format,
                    ): [boolean, bigint] {
                        return [srcFormat === Gst.Format.BYTES && destFormat === Gst.Format.TIME, srcValue * 1000n];
                    }
                },
                {
                    typeName: "ConsumerScaledParse",
                    classInit: (klass) => {
                        for (const [name, direction] of [["sink", Gst.PadDirection.SINK], ["src", Gst.PadDirection.SRC]] as const) {
                            const template = Gst.PadTemplate.new(name, direction, Gst.PadPresence.ALWAYS, Gst.Caps.newAny());
                            if (template !== null) Gst.ElementClass.prototype.addPadTemplate.call(klass, template);
                        }
                    },
                },
            );
            const query = Gst.Query.newConvert(Gst.Format.BYTES, 42, Gst.Format.TIME);
            const answered = new ScaledParse().getStaticPad("src")?.query(query);
            const [, , , converted] = query.parseConvert();
            console.log(JSON.stringify({ answered, converted: Number(converted) }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ answered: true, converted: 42_000 });
    });

    it("maps RTP and RTCP buffers into records the binding allocates, which end when unmapped", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstRtp-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            import * as GstRtp from "@gtkx/gi/gstrtp";
            Gst.init([]);
            const refused = (use: () => unknown): boolean => {
                try {
                    use();
                    return false;
                } catch {
                    return true;
                }
            };
            const flags = Gst.MapFlags.READ | Gst.MapFlags.WRITE;
            const rtcpData = GstRtp.rtcpBufferNew(1400);
            const [, written] = GstRtp.RTCPBuffer.map(rtcpData, flags);
            const [added, packet] = written.addPacket(GstRtp.RTCPType.RR);
            packet.rrSetSsrc(42);
            const count = written.getPacketCount();
            written.unmap();
            const [, read] = GstRtp.RTCPBuffer.map(rtcpData, Gst.MapFlags.READ);
            const [found, first] = read.getFirstPacket();
            const ssrc = first.rrGetSsrc();
            read.unmap();
            const rtpData = GstRtp.RTPBuffer.newAllocate(16, 0, 0);
            const [mapped, rtp] = GstRtp.RTPBuffer.map(rtpData, flags);
            rtp.setSeq(42);
            const seq = rtp.getSeq();
            rtp.unmap();
            const [valid, invalid] = GstRtp.RTPBuffer.map(Gst.Buffer.newMemdup(new Uint8Array(16)), Gst.MapFlags.READ);
            console.log(JSON.stringify({
                rtcp: [added, count, found, ssrc],
                rtp: [mapped, seq],
                invalid: [valid, refused(() => invalid.getSeq())],
                ended: [
                    refused(() => written.getPacketCount()),
                    refused(() => packet.getType()),
                    refused(() => first.rrGetSsrc()),
                    refused(() => read.unmap()),
                    refused(() => rtp.getSeq()),
                ],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            rtcp: [true, 1, true, 42],
            rtp: [true, 42],
            invalid: [false, true],
            ended: [true, true, true, true, true],
        });
    });

    it("keeps an SDP media and its attributes readable after a message adds it, and releases them", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstSdp-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GstSdp from "@gtkx/gi/gstsdp";
            const collectGarbage = (globalThis as { gc?: () => void }).gc;
            const fill = () => {
                const [, media] = GstSdp.SDPMedia.init();
                media.setMedia("audio");
                media.setProto("RTP/AVP");
                media.addFormat("96");
                media.addAttribute("rtpmap", "96 opus/48000/2");
                return media;
            };
            const add = (media: GstSdp.SDPMedia) => {
                const [, message] = GstSdp.SDPMessage.new();
                message.addMedia(media);
                return message.asText().includes("m=audio 0 RTP/AVP 96");
            };
            const media = fill();
            const attribute = media.getAttribute(0);
            const added = [add(media), add(media), add(fill())];
            let rounds = 0;
            const collect = setInterval(() => {
                collectGarbage?.();
                rounds += 1;
                if (rounds < 10) return;
                clearInterval(collect);
                console.log(JSON.stringify({ added, media: [media.formatsLen(), media.getFormat(0), attribute.value] }));
            }, 10);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["--expose-gc", "consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ added: [true, true, true], media: [1, "96", "96 opus/48000/2"] });
    });

    it("refuses an SDP message after it is uninitialized, and keeps the media read from it", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstSdp-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GstSdp from "@gtkx/gi/gstsdp";
            const refuses = (read: () => unknown): boolean => {
                try {
                    read();
                    return false;
                } catch {
                    return true;
                }
            };
            const text = "v=0\\r\\ns=Call\\r\\nm=audio 0 RTP/AVP 96\\r\\n";
            const [, message] = GstSdp.SDPMessage.newFromText(text);
            const media = message.getMedia(0);
            const before = [message.mediasLen(), media.formatsLen()];
            message.uninit();
            const ended = [refuses(() => message.mediasLen()), refuses(() => media.formatsLen())];
            console.log(JSON.stringify({ before, ended }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ before: [1, 1], ended: [true, false] });
    });

    it("writes the times of an SDP message with and without repeats", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstSdp-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GstSdp from "@gtkx/gi/gstsdp";
            const [, message] = GstSdp.SDPMessage.new();
            const isAdded = [message.addTime("0", "0", []), message.addTime("1", "2", ["7d", "1h"])].every(
                (result) => result === GstSdp.SDPResult.OK,
            );
            const [, copy] = message.copy();
            const texts = [message.asText(), copy.asText()];
            console.log(JSON.stringify({ isAdded, texts }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        const text = "t=0 0\r\nt=1 2\r\nr=7d 1h\r\n";
        expect(JSON.parse(output)).toEqual({ isAdded: true, texts: [text, text] });
    });

    it("keeps the values of SDP elements when their message or media changes", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstSdp-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GstSdp from "@gtkx/gi/gstsdp";
            const refuses = (use: () => unknown): boolean => {
                try {
                    use();
                    return false;
                } catch {
                    return true;
                }
            };
            const [, message] = GstSdp.SDPMessage.new();
            const [, media] = GstSdp.SDPMedia.init();
            const payload = GstSdp.MIKEYPayload.new(GstSdp.MIKEYPayloadType.SP);
            if (payload === null) throw new Error("no payload");
            payload.spSet(0, GstSdp.MIKEYSecProto.MIKEY_SEC_PROTO_SRTP);
            const fill = (name: string) => {
                message.addAttribute(name, name);
                message.addBandwidth(name, 1);
                message.addTime(name, name, ["7d"]);
                message.addZone(name, name);
                media.addAttribute(name, name);
                media.addBandwidth(name, 1);
                media.addConnection("IN", "IP4", name, 1, 1);
                payload.spAddParam(name.length, name);
                const [, added] = GstSdp.SDPMedia.init();
                added.setMedia(name);
                added.addFormat(name);
                message.addMedia(added);
            };
            fill("first");
            fill("second item");
            const element = message.getMedia(0);
            const attribute = message.getAttribute(0);
            const bandwidth = message.getBandwidth(0);
            const time = message.getTime(0);
            const zone = message.getZone(0);
            const mediaAttribute = media.getAttribute(0);
            const mediaBandwidth = media.getBandwidth(0);
            const connection = media.getConnection(0);
            const parameter = payload.spGetParam(0);
            const read = () => [
                element.getMedia(), element.getFormat(0), attribute.key, attribute.value, bandwidth.bwtype, time.start,
                time.stop, zone.time, zone.typedTime, mediaAttribute.key, mediaBandwidth.bwtype, connection.address,
                parameter?.len,
            ];
            const before = read();
            message.removeMedia(0);
            message.removeAttribute(0);
            message.removeBandwidth(0);
            message.removeTime(0);
            message.removeZone(0);
            media.removeAttribute(0);
            media.removeBandwidth(0);
            media.removeConnection(0);
            payload.spRemoveParam(0);
            const removed = read();
            for (let index = 0; index < 50; index++) fill("another " + index);
            const added = read();
            console.log(JSON.stringify({
                before,
                isKept: [removed, added].map((values) => JSON.stringify(values) === JSON.stringify(before)),
                left: [message.getMedia(0).getMedia(), message.getAttribute(0).key, media.getConnection(0).address],
                isReadOnly: refuses(() => (attribute as GstSdp.SDPAttribute).set("key", "value")),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            before: [...Array.from({ length: 12 }, () => "first"), 5],
            isKept: [true, true],
            left: ["second item", "second item", "second item"],
            isReadOnly: true,
        });
    });

    it("finds no SDP element past the end of a message, and changes none", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstSdp-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GstSdp from "@gtkx/gi/gstsdp";
            const text = "v=0\\r\\ns=Call\\r\\nt=0 0\\r\\nm=audio 0 RTP/AVP 96\\r\\n";
            const [, message] = GstSdp.SDPMessage.newFromText(text);
            const media = message.getMedia(0);
            const before = message.asText();
            const found = [
                message.getMedia(1), message.getAttribute(0), message.getBandwidth(0), message.getTime(1),
                message.getZone(0), message.getEmail(0), message.getPhone(0), media.getAttribute(0),
                media.getBandwidth(0), media.getConnection(0),
            ];
            const results = [
                message.removeMedia(1), message.removeAttribute(0), message.removeBandwidth(0), message.removeTime(1),
                message.removeZone(0), message.removeEmail(0), message.removePhone(0), message.replaceEmail(0, "a"),
                message.replacePhone(0, "1"),
            ];
            console.log(JSON.stringify({
                isMissing: found.every((element) => element === null),
                isRefused: results.every((result) => result === GstSdp.SDPResult.EINVAL),
                isUnchanged: message.asText() === before,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ isMissing: true, isRefused: true, isUnchanged: true });
    });

    it("binds the functions whose undirected pointers the override tables give a direction or a length", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GLib-2.0", "HarfBuzz-0.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const declarations = `import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            export const script = (face: HarfBuzz.face_t): [HarfBuzz.bool_t, number, HarfBuzz.tag_t] =>
                HarfBuzz.otLayoutTableSelectScript(face, 0x47535542, [0x6c61746e]);
            export const normalized = (face: HarfBuzz.face_t): number[] => HarfBuzz.otVarNormalizeCoords(face, [400]);
            export const glyphName = (font: HarfBuzz.font_t, glyph: number): [HarfBuzz.bool_t, Uint8Array] =>
                HarfBuzz.fontGetGlyphName(font, glyph, 64);`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            const first = (seed: number[]) => GLib.Rand.newWithSeedArray(seed).int();
            const reseeded = GLib.Rand.newWithSeed(7);
            reseeded.setSeedArray([4, 5, 6]);
            const bytes = (text: string): number[] => [...new TextEncoder().encode(text)];
            const text = (buffer: Uint8Array, length = buffer.indexOf(0)): string =>
                new TextDecoder().decode(buffer.subarray(0, length));
            const [length, characters] = GLib.unicharFullyDecompose("\u01d6", false, 18);
            const [, feature] = HarfBuzz.featureFromString(bytes("kern=0"));
            const buffer = HarfBuzz.bufferCreate();
            HarfBuzz.bufferAddUtf8(buffer, bytes("ab"), 0, -1);
            const [count, serialized, written] = HarfBuzz.bufferSerializeUnicode(
                buffer,
                0,
                2,
                64,
                HarfBuzz.buffer_serialize_format_t.TEXT,
                HarfBuzz.buffer_serialize_flags_t.DEFAULT,
            );
            console.log(JSON.stringify({
                repeats: first([1, 2, 3]) === first([1, 2, 3]),
                differs: first([1, 2, 3]) !== first([4, 5, 6]),
                reseeds: reseeded.int() === first([4, 5, 6]),
                decomposed: [length, characters.slice(0, length).map((character) => character.codePointAt(0))],
                truncated: GLib.unicharFullyDecompose("\u01d6", false, 1),
                feature: [text(HarfBuzz.featureToString(feature, 32)), text(HarfBuzz.featureToString(feature, 3))],
                serialized: [count, text(serialized, written)],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            repeats: true,
            differs: true,
            reseeds: true,
            decomposed: [3, [0x75, 0x308, 0x304]],
            truncated: [3, ["u"]],
            feature: ["-kern", "-k"],
            serialized: [2, "<U+0061=0|U+0062=1>"],
        });
    });

    it("binds the arrays the override tables give a fixed size, or return with their length", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GLib-2.0", "HarfBuzz-0.0", "OSTree-1.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const declarations = `import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            export const design = (font: HarfBuzz.font_t): number[] => HarfBuzz.fontGetVarCoordsDesign(font);
            export const normalized = (font: HarfBuzz.font_t): number[] => HarfBuzz.fontGetVarCoordsNormalized(font);`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            import * as OSTree from "@gtkx/gi/ostree";
            const refusal = (call: () => unknown): string | undefined => {
                try {
                    call();
                } catch (error) {
                    return error instanceof Error ? error.constructor.name : typeof error;
                }
            };
            const empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
            const digest = OSTree.checksumInplaceToBytes(empty);
            const zero = OSTree.checksumToBytes("00".repeat(32));
            console.log(JSON.stringify({
                decomposed: GLib.unicodeCanonicalDecomposition("é").map((character) => character.codePointAt(0)),
                ucs4: GLib.utf8ToUcs4("h\\u00e9\\u{1f600}", -1)[0],
                utf16: GLib.utf8ToUtf16("h\\u{1f600}", -1)[0],
                digest: [digest.length, OSTree.checksumFromBytes(digest) === empty],
                compared: [OSTree.cmpChecksumBytes(digest, digest), Math.sign(OSTree.cmpChecksumBytes(zero, digest))],
                short: refusal(() => OSTree.cmpChecksumBytes(digest, [0xe3, 0xb0])),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            decomposed: [0x65, 0x301],
            ucs4: ["h", "é", "\u{1f600}"],
            utf16: [0x68, 0xd83d, 0xde00],
            digest: [32, true],
            compared: [0, -1],
            short: "RangeError",
        });
    });

    it("takes the capacity of a caller-allocated array whose in-out count GIR declares as an output", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["HarfBuzz-0.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const fontFile = execFileSync(resolveExecutable("fc-match"), ["--format=%{file}", "sans"], {
            encoding: "utf8",
        });

        const consumer = `import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            const face = HarfBuzz.faceCreate(HarfBuzz.blobCreateFromFile(${JSON.stringify(fontFile)}), 0);
            const english = HarfBuzz.languageFromString([...new TextEncoder().encode("en")]);
            const family = HarfBuzz.ot_name_id_predefined_t.FONT_FAMILY;
            const [length, unsized, empty] = HarfBuzz.otNameGetUtf8(face, family, english);
            const [, written, text] = HarfBuzz.otNameGetUtf8(face, family, english, length + 1);
            const [, prefixWritten, prefix] = HarfBuzz.otNameGetUtf16(face, family, english, 3);
            console.log(JSON.stringify({
                named: length > 0,
                unsized: [unsized, empty.length],
                whole: [written === length, text.length === length],
                prefix: [prefixWritten, String.fromCharCode(...prefix) === new TextDecoder().decode(text).slice(0, 2)],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            named: true,
            unsized: [0, 0],
            whole: [true, true],
            prefix: [2, true],
        });
    });

    it("binds the buffers that bit writers and tag lookups fill as arrays of the capacity the caller passes", async () => {
        using directory = createProject();

        const scalar = (name: string, type: string) =>
            `<parameter name="${name}" transfer-ownership="none"><type name="${type}" c:type="${type}"/></parameter>`;

        const writer = (name: string, dataDirection: string, ...parameters: string[]) => `
            <function name="${name}" c:identifier="gst_${name}">
              <return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>
              <parameters>
                ${parameters.join("")}
                <parameter name="data" direction="${dataDirection}" caller-allocates="0" transfer-ownership="full">
                  <type name="guint8" c:type="guint8*"/>
                </parameter>
                <parameter name="size" direction="inout" caller-allocates="0" transfer-ownership="full">
                  <type name="guint" c:type="guint*"/>
                </parameter>
              </parameters>
            </function>`;

        writeFileSync(
            join(directory.path, "GstCodecParsers-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <namespace name="GstCodecParsers" version="1.0" shared-library="libgstcodecparsers-1.0.so.0"
                 c:identifier-prefixes="Gst" c:symbol-prefixes="gst">
                 ${writer("jpeg_bit_writer_restart_interval", "out", scalar("interval", "guint16"))}
                 ${writer("h264_bit_writer_filler", "inout", scalar("start_code", "gboolean"), scalar("num", "guint"))}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GstCodecParsers-1.0", "HarfBuzz-0.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import * as GstCodecParsers from "@gtkx/gi/gstcodecparsers";
            import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            const written = ([result, data, size]: [number, Uint8Array, number]) => [result, [...data], size];
            const tag = (value: number) => new TextDecoder().decode(HarfBuzz.tagToString(value));
            const marathi = HarfBuzz.languageFromString([...new TextEncoder().encode("mr")]);
            const devanagari = HarfBuzz.scriptFromString([...new TextEncoder().encode("Deva")]);
            const [scriptCount, scriptTags, languageCount, languageTags] =
                HarfBuzz.otTagsFromScriptAndLanguage(devanagari, marathi, 2, 4);
            const [, unsizedScripts, , unsizedLanguages] = HarfBuzz.otTagsFromScriptAndLanguage(devanagari, marathi);
            console.log(JSON.stringify({
                restart: written(GstCodecParsers.jpegBitWriterRestartInterval(0x0102, 64)),
                short: written(GstCodecParsers.jpegBitWriterRestartInterval(8, 5)),
                filler: written(GstCodecParsers.h264BitWriterFiller(false, 2, 64)),
                tags: [scriptCount, scriptTags.map(tag), languageCount, languageTags.map(tag)],
                unsized: [unsizedScripts.length, unsizedLanguages.length],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            restart: [0, [0xff, 0xdd, 0x00, 0x04, 0x01, 0x02], 6],
            short: [2, [], 0],
            filler: [0, [0x0c, 0xff, 0xff, 0x80], 4],
            tags: [2, ["dev3", "dev2"], 1, ["MAR "]],
            unsized: [0, 0],
        });
    });

    it.each([
        {
            mode: "as GObject.Value objects by default",
            v3ExactOutputTypes: false,
            element: "GObject.Value",
            reads: `const [name, enabled] = action.getv(["name", "enabled"]);
                const getv = [name?.getString(), enabled?.getBoolean()];
                const samples = ([filled, values]: [boolean, GObject.Value[]]) => [
                    filled,
                    values.map((value) => Number(value.getDouble().toFixed(3))),
                ];
                const written = Gst.valueDeserialize("42") satisfies [boolean, unknown];`,
            written: [false, null],
        },
        {
            mode: "as what each GObject.Value holds under future.v3ExactOutputTypes",
            v3ExactOutputTypes: true,
            element: "unknown",
            reads: `const getv = action.getv(["name", "enabled"]);
                const samples = ([filled, values]: [boolean, unknown[]]) => [
                    filled,
                    values.map((value) => Number(Number(value).toFixed(3))),
                ];
                const count = new GObject.Value();
                count.init(GObject.TYPE_INT);
                const written = [Gst.valueDeserialize(count, "42") satisfies boolean, count.getInt()];`,
            written: [true, 42],
        },
    ])(
        "returns the values that getv and the GStreamer value array getters fill $mode",
        async ({ v3ExactOutputTypes, element, reads, written }) => {
            using directory = createProject();
            const { gi } = resolveStore(directory.path);

            await runCodegen({
                libraries: ["Gtk-4.0", "GstController-1.0"],
                girPath: resolveGirPath(undefined, directory.path),
                gi,
                future: { v3ExactOutputTypes },
            });

            const declarations = `import type * as GObject from "@gtkx/gi/gobject";
            import type * as Gst from "@gtkx/gi/gst";
            import type * as Gtk from "@gtkx/gi/gtk";
            export const read = (object: GObject.Object): ${element}[] => object.getv(["name"]);
            export const sample = (binding: Gst.ControlBinding): [boolean, ${element}[]] =>
                binding.getGValueArray(0, 1, 3);
            export const sampleProperty = (object: Gst.Object): [boolean, ${element}[]] =>
                object.getGValueArray("volume", 0, 1, 3);
            export const write = (store: Gtk.ListStore, iter: Gtk.TreeIter, value: GObject.Value): void => {
                store.set(iter, [0, 1], [value, "text"]);
                store.setValue(iter, 0, value);
                store.setValue(iter, 1, "text");
            };`;

            expect(diagnostics(directory.path, declarations)).toEqual([]);

            const valuesArgument = (namespace: string, cIdentifier: string): string => {
                const module = readFileSync(join(gi.storeDir, namespace, `${namespace}.js`), "utf8");
                const [, call = ""] = module.split(`"${cIdentifier}"`);

                return call.slice(call.indexOf('t.boxed("GValue"'), call.indexOf("returns:"));
            };

            expect(
                [
                    valuesArgument("gobject", "g_object_getv"),
                    valuesArgument("gst", "gst_control_binding_get_g_value_array"),
                    valuesArgument("gst", "gst_object_get_g_value_array"),
                    valuesArgument("gtk", "gtk_list_store_set_valuesv"),
                ].map((argument) => [argument.includes('direction: "out"'), argument.includes('ownership: "full"')]),
            ).toEqual([
                [true, true],
                [true, true],
                [true, true],
                [false, false],
            ]);

            const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gst from "@gtkx/gi/gst";
            import * as GstController from "@gtkx/gi/gstcontroller";
            const action = new Gio.SimpleAction({ name: "open", enabled: false });
            const target = new GstController.LFOControlSource({});
            const source = new GstController.LFOControlSource({ frequency: 1, amplitude: 0.5, offset: 0.5 });
            const binding = GstController.DirectControlBinding.new(target, "offset", source);
            target.addControlBinding(binding);
            const quarter = Number(Gst.SECOND) / 4;
            ${reads}
            console.log(JSON.stringify({
                getv,
                written,
                binding: samples(binding.getGValueArray(0, quarter, 3)),
                object: samples(target.getGValueArray("offset", 0, quarter, 3)),
            }));`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);

            const output = execFileSync(process.execPath, ["consumer.ts"], {
                cwd: directory.path,
                encoding: "utf8",
                stdio: "pipe",
                timeout: 20_000,
            });

            expect(JSON.parse(output)).toEqual({
                getv: ["open", false],
                written,
                binding: [true, [0.5, 1, 0.5]],
                object: [true, [0.5, 1, 0.5]],
            });
        },
    );

    it.each([
        { mode: "a GObject.Value by default", v3ExactOutputTypes: false, type: "GObject.Value | null" },
        { mode: "its content under future.v3ExactOutputTypes", v3ExactOutputTypes: true, type: "unknown" },
    ])("types the value of a drop target as $mode", async ({ v3ExactOutputTypes, type }) => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Gtk-4.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            jsx,
            future: { v3ExactOutputTypes },
        });

        const consumer = `import * as GObject from "@gtkx/gi/gobject";
            import type * as Gtk from "@gtkx/gi/gtk";
            import type { GtkDropTargetProps } from "@gtkx/jsx/gtk";
            import { useProperty } from "@gtkx/react";
            type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
            type Notified = Parameters<NonNullable<GtkDropTargetProps["onNotifyValue"]>>[0];
            export const useValues = (target: Gtk.DropTarget) => {
                const property = target.value;
                const read = GObject.getProperty(target, "value");
                const used = useProperty(target, "value");
                return [property, read, used];
            };
            export const checks: [
                Equal<Gtk.DropTarget["value"], ${type}>,
                Equal<Notified, ${type}>,
                Equal<ReturnType<typeof useValues>, (${type})[]>,
            ] = [true, true, true];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits functions that fill an output array of a fixed extent no parameter states", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GstVideo-1.0", "HarfBuzz-0.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const consumer = `import * as GstVideo from "@gtkx/gi/gstvideo";
            import * as HarfBuzz from "@gtkx/gi/harfbuzz";
            // @ts-expect-error listed as not generated
            void GstVideo.VideoInfo.prototype.alignFull;
            // @ts-expect-error listed as not generated
            void HarfBuzz.unicodeDecomposeCompatibility;
            console.log(JSON.stringify([
                "alignFull" in GstVideo.VideoInfo.prototype,
                "align" in GstVideo.VideoInfo.prototype,
                "unicodeDecomposeCompatibility" in HarfBuzz,
                "unicodeDecompose" in HarfBuzz,
            ]));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([false, true, false, true]);
    });

    it("omits functions that transfer a pointer array of records GTKX cannot copy", async () => {
        using directory = createProject();

        const notes = (cType: string, element = "Note") =>
            `<array name="GLib.PtrArray" c:type="${cType}"><type name="${element}" c:type="Notes${element}*"/></array>`;

        writeFileSync(
            join(directory.path, "Notes-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Notes" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Notes" c:symbol-prefixes="notes">
                 <record name="Note" c:type="NotesNote">
                   <field name="text" writable="1"><type name="utf8" c:type="char*"/></field>
                 </record>
                 <record name="Point" c:type="NotesPoint">
                   <field name="x" writable="1"><type name="gint" c:type="int"/></field>
                 </record>
                 <function name="list_notes" c:identifier="notes_list_notes">
                   <return-value transfer-ownership="full">${notes("GPtrArray*")}</return-value>
                 </function>
                 <function name="parse_notes" c:identifier="notes_parse_notes">
                   <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                   <parameters>
                     <parameter name="notes" direction="out" caller-allocates="0" transfer-ownership="full">
                       ${notes("GPtrArray**")}
                     </parameter>
                   </parameters>
                 </function>
                 <function name="list_points" c:identifier="notes_list_points">
                   <return-value transfer-ownership="full">${notes("GPtrArray*", "Point")}</return-value>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Notes-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as Notes from "@gtkx/gi/notes";
            // @ts-expect-error records that hold a string, which GTKX cannot copy
            void Notes.listNotes;
            // @ts-expect-error records that hold a string, which GTKX cannot copy
            void Notes.parseNotes;
            export const list = (): Notes.Point[] => Notes.listPoints();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits functions that take an array of undeclared extent or one value behind two pointers", async () => {
        using directory = createProject();

        const parameter = (name: string, type: string) =>
            `<parameter name="${name}" transfer-ownership="none">${type}</parameter>`;

        const scalar = (name: string, type: string) => parameter(name, `<type name="${type}" c:type="${type}"/>`);

        const point = (name: string, cType = "ExtentsPoint*") =>
            parameter(name, `<type name="Point" c:type="${cType}"/>`);

        const bytes = (name: string, length = "") =>
            parameter(
                name,
                `<array ${length}zero-terminated="0" c:type="const guint8*"><type name="guint8" c:type="guint8"/></array>`,
            );

        const callable = (name: string, identifier: string, ...parameters: string[]) =>
            `<function name="${name}" c:identifier="${identifier}">
               <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
               <parameters>${parameters.join("")}</parameters>
             </function>`;

        writeFileSync(
            join(directory.path, "Extents-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Extents" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Extents" c:symbol-prefixes="extents">
                 <record name="Point" c:type="ExtentsPoint">
                   <field name="x" writable="1"><type name="gint" c:type="int"/></field>
                   <field name="y" writable="1"><type name="gint" c:type="int"/></field>
                 </record>
                 ${callable("join_names", "extents_join_names", parameter("names", '<type name="utf8" c:type="const char* const*"/>'))}
                 ${callable("parse", "extents_parse", parameter("text", '<type name="utf8" c:type="const char*"/>'), parameter("end", '<type name="utf8" c:type="const char**"/>'))}
                 ${callable("replace_point", "extents_replace_point", point("point", "ExtentsPoint**"))}
                 ${callable("checksum", "extents_checksum", bytes("data"))}
                 ${callable("count_name", "extents_count_name", parameter("name", '<type name="utf8" c:type="const char*"/>'))}
                 ${callable("checksum_counted", "extents_checksum_counted", bytes("data", 'length="1" '), scalar("n_data", "gsize"))}
                 ${callable("set_ranges", "soup_message_headers_set_ranges", point("ranges"), scalar("length", "gint"))}
                 ${callable("free_ranges", "soup_message_headers_free_ranges", point("ranges"))}
                 ${callable("new_from_array", "poppler_path_new_from_array", point("points"), scalar("n_points", "gsize"))}
                 ${callable("add_features", "pango_ot_ruleset_maybe_add_features", point("features", "const ExtentsPoint*"), scalar("n_features", "guint"))}
                 ${callable("get_proclist", "glibtop_get_proclist", point("buf"))}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Extents-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as Extents from "@gtkx/gi/extents";
            // @ts-expect-error an array of strings declared as one string
            void Extents.joinNames;
            // @ts-expect-error a pointer to a string declared as a string
            void Extents.parse;
            // @ts-expect-error a pointer to a record pointer declared as one record
            void Extents.replacePoint;
            // @ts-expect-error an array without a declared length
            void Extents.checksum;
            // @ts-expect-error listed as not generated
            void Extents.freeRanges;
            // @ts-expect-error listed as not generated
            void Extents.getProclist;
            const points = [new Extents.Point({ x: 1, y: 2 }), new Extents.Point({ x: 3, y: 4 })];
            export const calls = (): void => {
                Extents.countName("name");
                Extents.checksumCounted(new Uint8Array([1, 2]));
                Extents.setRanges(points);
                Extents.newFromArray(points);
                Extents.addFeatures(points);
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits the default-library functions and vtable slots whose arguments GIR misdescribes", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const declarations = `import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            import * as Pango from "@gtkx/gi/pango";
            // @ts-expect-error the address of an error declared as one error
            export type GetProperty = Gio.DBusInterfaceGetPropertyFunc;
            // @ts-expect-error listed as not generated
            void Gtk.ListStore.prototype.reorder;
            // @ts-expect-error listed as not generated
            void Pango.GlyphString.prototype.indexToXFull;
            export abstract class NotifyingObject extends GObject.Object {
                probe(): void {
                    // @ts-expect-error an array declared as one parameter specification
                    void super.vfuncDispatchPropertiesChanged;
                }
            }
            export abstract class WatchingProxy extends Gio.DBusProxy {
                probe(): void {
                    // @ts-expect-error an array of strings declared as one string
                    void super.vfuncGPropertiesChanged;
                }
            }`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as Gdk from "@gtkx/gi/gdk";
            import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            // @ts-expect-error an array without a declared length
            void GObject.signalEmitv;
            // @ts-expect-error an array without a declared length
            void GObject.signalChainFromOverridden;
            // @ts-expect-error an array without a declared length
            void Gdk.Texture.prototype.download;
            // @ts-expect-error an array without a declared length
            void Gdk.TextureDownloader.prototype.downloadInto;
            // @ts-expect-error an array without a declared length
            void Gio.InetAddress.newFromBytes;
            // @ts-expect-error listed as not generated
            void Gio.asyncInitableNewvAsync;
            // @ts-expect-error an array of dates declared as one date
            void GLib.Date.prototype.clear;
            // @ts-expect-error listed as not generated
            void GLib.poll;
            // @ts-expect-error listed as not generated
            void GLib.utf8Validate;
            // @ts-expect-error listed as not generated
            void GLib.utf8ValidateLen;
            const path = ${JSON.stringify(join(directory.path, "written.txt"))};
            const channel = GLib.IOChannel.newFile(path, "w");
            const [status, written] = channel.writeChars(new TextEncoder().encode("abc"));
            channel.shutdown(true);
            const texture = Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, new Uint8Array([1, 2, 3, 4]), 4);
            const downloader = Gdk.TextureDownloader.new(texture);
            downloader.setFormat(Gdk.MemoryFormat.R8G8B8A8);
            const [pixels, stride] = downloader.downloadBytes();
            const action = new Gio.SimpleAction({ name: "pick", parameterType: new GLib.VariantType("s") });
            const picked: string[] = [];
            action.on("activate", (parameter) => {
                picked.push(String(parameter?.unpack()));
            });
            action.emit("activate", new GLib.Variant("s", "emitted"));
            console.log(JSON.stringify({
                removed: [
                    "signalEmitv" in GObject,
                    "signalChainFromOverridden" in GObject,
                    "download" in Gdk.Texture.prototype,
                    "downloadInto" in Gdk.TextureDownloader.prototype,
                    "newFromBytes" in Gio.InetAddress,
                    "asyncInitableNewvAsync" in Gio,
                    "clear" in GLib.Date.prototype,
                    "poll" in GLib,
                    "utf8Validate" in GLib,
                    "utf8ValidateLen" in GLib,
                    "vfuncDispatchPropertiesChanged" in GObject.Object.prototype,
                    "vfuncGPropertiesChanged" in Gio.DBusProxy.prototype,
                ].filter(Boolean).length,
                written: [status === GLib.IOStatus.NORMAL, written, new TextDecoder().decode(GLib.fileGetContents(path)[1])],
                downloaded: [Array.from(pixels.getData()), stride],
                address: Gio.InetAddress.newFromString("127.0.0.1")?.toString(),
                picked,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            removed: 0,
            written: [true, 3, "abc"],
            downloaded: [[1, 2, 3, 4], 4],
            address: "127.0.0.1",
            picked: ["emitted"],
        });
    });

    it("reads a union's members that hold pointers only when its tag selects them", async () => {
        using directory = createProject();

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        const record = (name: string, cType: string, ...fields: string[]) =>
            `<record name="${name}" c:type="${cType}">${fields.join("")}</record>`;

        const member = (name: string, value: number) =>
            `<member name="${name}" value="${String(value)}" c:identifier="POPPLER_ACTION_${name.toUpperCase()}"/>`;

        const tag = field("type", "ActionType", "PopplerActionType");
        const title = field("title", "utf8", "gchar*");

        writeFileSync(
            join(directory.path, "Poppler-9.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Poppler" version="9.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Poppler" c:symbol-prefixes="poppler">
                 <enumeration name="ActionType" c:type="PopplerActionType">
                   ${member("unknown", 0)}${member("goto_dest", 2)}${member("uri", 5)}${member("named", 6)}
                 </enumeration>
                 ${record("ActionAny", "PopplerActionAny", tag, title)}
                 ${record("ActionGotoDest", "PopplerActionGotoDest", tag, title, field("dest", "utf8", "gchar*"))}
                 ${record("ActionUri", "PopplerActionUri", tag, title, field("uri", "utf8", "gchar*"))}
                 ${record("ActionNamed", "PopplerActionNamed", tag, title, field("count", "gint", "int"))}
                 <union name="Action" c:type="PopplerAction">
                   ${tag}
                   ${field("any", "ActionAny", "PopplerActionAny")}
                   ${field("goto_dest", "ActionGotoDest", "PopplerActionGotoDest")}
                   ${field("uri", "ActionUri", "PopplerActionUri")}
                   ${field("named", "ActionNamed", "PopplerActionNamed")}
                 </union>
                 ${record("Point", "PopplerPoint", field("x", "gint", "int"), field("y", "gint", "int"))}
                 <union name="Value" c:type="PopplerValue">
                   ${field("v_int", "gint", "int")}
                   ${field("v_string", "utf8", "gchar*")}
                   ${field("point", "Point", "PopplerPoint")}
                   ${field("any", "ActionAny", "PopplerActionAny")}
                 </union>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath([directory.path], directory.path);
        await runCodegen({ libraries: ["Poppler-9.0"], girPath, gi });

        const consumer = `import * as Poppler from "@gtkx/gi/poppler";
            import { alloc, t, wrapHandle, writePointerField } from "@gtkx/runtime/internal";
            const handle = alloc(32);
            const action = wrapHandle(handle, Poppler.Action);
            const value = wrapHandle(alloc(16), Poppler.Value);
            // @ts-expect-error a union without a tag holds no member that holds a pointer for sure
            void value.vString;
            // @ts-expect-error a union without a tag holds no member that holds a pointer for sure
            void value.any;
            const attempt = (member: () => unknown) => {
                try {
                    return member() ?? null;
                } catch {
                    return "refused";
                }
            };
            const readAs = (type: Poppler.ActionType) => {
                writePointerField(handle, t.int32, 0, type);
                return [
                    action.type,
                    attempt(() => action.any.title),
                    attempt(() => action.gotoDest.dest),
                    attempt(() => action.uri.uri),
                    attempt(() => action.named.count),
                ];
            };
            value.vInt = 7;
            console.log(JSON.stringify({
                actions: [
                    readAs(Poppler.ActionType.URI),
                    readAs(Poppler.ActionType.GOTO_DEST),
                    readAs(Poppler.ActionType.NAMED),
                    readAs(Poppler.ActionType.UNKNOWN),
                ],
                values: [value.vInt, value.point.x, "vString" in value, "any" in value],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            actions: [
                [5, null, "refused", null, "refused"],
                [2, null, null, "refused", "refused"],
                [6, null, "refused", "refused", 0],
                [0, null, "refused", "refused", "refused"],
            ],
            values: [7, 7, false, false],
        });

        const page = loadApiReference({ libraries: ["Poppler-9.0"], girPath, resolveFrom: directory.path }).lookup(
            "Poppler.Action",
        );

        expect(page.outcome === "page" ? page.markdown : "").toContain(
            "**Throws** When `type` selects another member.",
        );
    });

    it("omits record fields declared as one value behind two pointers or in place of their array", async () => {
        using directory = createProject();

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        const record = (name: string, cType: string, ...fields: string[]) =>
            `<record name="${name}" c:type="${cType}">${fields.join("")}</record>`;

        writeFileSync(
            join(directory.path, "Fields-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Fields" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Fields" c:symbol-prefixes="fields">
                 ${record("Point", "FieldsPoint", field("x", "gint", "int"), field("y", "gint", "int"))}
                 ${record(
                     "Holder",
                     "FieldsHolder",
                     field("name", "utf8", "gchar*"),
                     field("names", "utf8", "gchar**"),
                     field("point", "Point", "FieldsPoint*"),
                     field("points", "Point", "FieldsPoint**"),
                 )}
                 ${record(
                     "Description",
                     "PangoOTRulesetDescription",
                     field("script", "gint", "int"),
                     field("static_gsub_features", "Point", "const FieldsPoint*"),
                     field("n_static_gsub_features", "guint", "guint"),
                 )}
                 ${record(
                     "Extension",
                     "GstH264SPSExtMVC",
                     field("num_views_minus1", "guint8", "guint8"),
                     field("view", "Point", "FieldsPoint*"),
                 )}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Fields-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import type * as Fields from "@gtkx/gi/fields";
            export const read = (holder: Fields.Holder, description: Fields.Description, extension: Fields.Extension) => [
                holder.name,
                holder.point,
                description.script,
                extension.numViewsMinus1,
                // @ts-expect-error an array of strings declared as one string
                holder.names,
                // @ts-expect-error a pointer to a record pointer declared as one record
                holder.points,
                // @ts-expect-error listed as not generated
                description.staticGsubFeatures,
                // @ts-expect-error listed as not generated
                extension.view,
            ];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits the default-library record fields and option entry functions that GIR misdescribes", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const declarations = `import type * as Gio from "@gtkx/gi/gio";
            import type * as GLib from "@gtkx/gi/glib";
            import type * as GObject from "@gtkx/gi/gobject";
            export const read = (
                input: Gio.InputMessage,
                output: Gio.OutputMessage,
                infos: Gio.FileAttributeInfoList,
                values: GObject.ValueArray,
                log: GLib.TestLogMsg,
            ) => [
                // @ts-expect-error the address of an address declared as one address
                input.address,
                // @ts-expect-error listed as not generated
                output.vectors,
                // @ts-expect-error listed as not generated
                infos.infos,
                // @ts-expect-error listed as not generated
                values.values,
                // @ts-expect-error an array of strings declared as one string
                log.strings,
            ];`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            // @ts-expect-error listed as not generated
            void Gio.Application.prototype.addMainOptionEntries;
            // @ts-expect-error listed as not generated
            void GLib.OptionGroup.prototype.addEntries;
            const app = new Gio.Application({
                applicationId: "org.gtkx.CodegenOptions",
                flags: Gio.ApplicationFlags.NON_UNIQUE,
            });
            app.addMainOption("count", 0, GLib.OptionFlags.NONE, GLib.OptionArg.INT, "How many", "N");
            let count: unknown = null;
            app.on("handle-local-options", (options) => {
                count = options.lookupValue("count", new GLib.VariantType("i"))?.unpack();
                return 0;
            });
            const status = app.run(["codegen-options", "--count", "3"]);
            const list = Gio.FileAttributeInfoList.new();
            list.add("custom::name", Gio.FileAttributeType.STRING, Gio.FileAttributeInfoFlags.NONE);
            console.log(JSON.stringify({
                removed: [
                    "addMainOptionEntries" in Gio.Application.prototype,
                    "addEntries" in GLib.OptionGroup.prototype,
                    "infos" in Gio.FileAttributeInfoList.prototype,
                ].filter(Boolean).length,
                status,
                count,
                looked: list.lookup("custom::name").name,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ removed: 0, status: 0, count: 3, looked: "custom::name" });
    });

    it("omits the D-Bus interface skeleton vtable slot that JavaScript cannot fill", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { DBusInterfaceSkeleton } from "@gtkx/gi/gio";
            export class Skeleton extends DBusInterfaceSkeleton {
                // @ts-expect-error GDBusInterfaceVTable cannot be constructed or filled
                protected override vfuncGetVtable(): never {
                    throw new Error("unreachable");
                }
            }
            console.log(JSON.stringify({
                getInfo: "vfuncGetInfo" in DBusInterfaceSkeleton.prototype,
                getVtable: "vfuncGetVtable" in DBusInterfaceSkeleton.prototype,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ getInfo: true, getVtable: false });
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const result = reference.lookup("Gio.DBusInterfaceSkeleton");
        const page = result.outcome === "page" ? result.markdown : "";
        expect(page).toContain("vfuncGetInfo");
        expect(page).not.toContain("vfuncGetVtable");
    });

    it("omits the D-Bus interface info cache methods and the dynamic type registration functions", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { DBusInterfaceInfo } from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            // @ts-expect-error listed as not generated
            void DBusInterfaceInfo.prototype.cacheBuild;
            // @ts-expect-error listed as not generated
            void DBusInterfaceInfo.prototype.cacheRelease;
            // @ts-expect-error listed as not generated
            void GObject.typeRegisterDynamic;
            // @ts-expect-error listed as not generated
            void GObject.typeAddInterfaceDynamic;
            console.log(JSON.stringify({
                lookupMethod: "lookupMethod" in DBusInterfaceInfo.prototype,
                cacheBuild: "cacheBuild" in DBusInterfaceInfo.prototype,
                cacheRelease: "cacheRelease" in DBusInterfaceInfo.prototype,
                typeRegisterDynamic: "typeRegisterDynamic" in GObject,
                typeAddInterfaceDynamic: "typeAddInterfaceDynamic" in GObject,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            lookupMethod: true,
            cacheBuild: false,
            cacheRelease: false,
            typeRegisterDynamic: false,
            typeAddInterfaceDynamic: false,
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (symbol: string) => {
            const result = reference.lookup(symbol);

            return result.outcome === "page" ? result.markdown : "";
        };

        expect(page("Gio.DBusInterfaceInfo")).toContain("### `lookupMethod`");
        expect(page("Gio.DBusInterfaceInfo")).not.toContain("### `cacheBuild`");
        expect(page("Gio.DBusInterfaceInfo")).not.toContain("### `cacheRelease`");
        expect(reference.lookup("GObject.typeRegisterDynamic").outcome).toBe("notFound");
        expect(reference.lookup("GObject.typeAddInterfaceDynamic").outcome).toBe("notFound");
    });

    it("omits the GStreamer mini object data store, whose value other code reads back", async () => {
        using directory = createProject();
        const libraries = ["Gst-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            // @ts-expect-error listed as not generated
            void Gst.MiniObject.prototype.setQdata;
            console.log(JSON.stringify({
                isWritable: "isWritable" in Gst.MiniObject.prototype,
                setQdata: "setQdata" in Gst.MiniObject.prototype,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ isWritable: true, setQdata: false });
    });

    it("omits members that take, return or give a callback a native address", async () => {
        using directory = createProject();
        const libraries = ["Adw-1", "JavaScriptCore-6.0", "OSTree-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });
        expect(addressDescriptors(gi.storeDir)).toEqual([]);

        const consumer = `import { GLTextureBuilder } from "@gtkx/gi/gdk";
            import { Task } from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            // @ts-expect-error allocation returns an address
            void GLib.malloc0;
            // @ts-expect-error an atomic operation writes through an address
            void GLib.atomicIntSet;
            // @ts-expect-error signal matching compares function and data addresses
            void GObject.signalHandlerFind;
            // @ts-expect-error the fence is an address
            void GLTextureBuilder.prototype.setSync;
            // @ts-expect-error the task data is an address
            void Task.prototype.getTaskData;
            // @ts-expect-error the comparator receives the addresses it compares
            void GLib.Queue.prototype.sort;
            console.log(JSON.stringify({
                malloc0: "malloc0" in GLib,
                atomicIntSet: "atomicIntSet" in GLib,
                signalHandlerFind: "signalHandlerFind" in GObject,
                setSync: "setSync" in GLTextureBuilder.prototype,
                getTaskData: "getTaskData" in Task.prototype,
                sort: "sort" in GLib.Queue.prototype,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            malloc0: false,
            atomicIntSet: false,
            signalHandlerFind: false,
            setSync: false,
            getTaskData: false,
            sort: false,
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const result = reference.lookup("Gdk.GLTextureBuilder");
        const page = result.outcome === "page" ? result.markdown : "";
        expect(page).toContain("### `setContext`");
        expect(page).not.toContain("### `setSync`");
    });

    it("omits the OSTree traversal that adds to a map the caller passes and keeps the one that returns its map", async () => {
        using directory = createProject();
        const libraries = ["OSTree-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = `import type * as OSTree from "@gtkx/gi/ostree";
            export const traversals = (repo: OSTree.Repo) => [
                repo.traverseCommit,
                // @ts-expect-error listed as not generated
                repo.traverseReachableRefs,
            ];`;

        expect(diagnostics(directory.path, declarations)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "ostree", "ostree.js"), "utf8");

        expect(
            ['"ostree_repo_traverse_commit"', '"ostree_repo_traverse_reachable_refs"'].map((symbol) =>
                module.includes(symbol),
            ),
        ).toEqual([true, false]);

        const result = loadApiReference({ libraries, girPath, resolveFrom: directory.path }).lookup("OSTree.Repo");
        const page = result.outcome === "page" ? result.markdown : "";
        expect(page).toContain("### `traverseCommit`");
        expect(page).not.toContain("### `traverseReachableRefs`");
    });

    it("omits the Camel, libgda and libskk functions that GIR misdescribes and keeps those beside them", async () => {
        using directory = createProject();

        const callable = (tag: string, name: string, identifier: string, ...parameters: string[]) => `
            <${tag} name="${name}" c:identifier="${identifier}">
              <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              <parameters>${parameters.join("")}</parameters>
            </${tag}>`;

        const instance = (name: string, cType: string) => `
            <instance-parameter name="self" transfer-ownership="none">
              <type name="${name}" c:type="${cType}"/>
            </instance-parameter>`;

        const parameter = (name: string, type: string, attributes = "") =>
            `<parameter name="${name}" transfer-ownership="none" ${attributes}>${type}</parameter>`;

        const repository = (namespace: string, version: string, library: string, body: string) =>
            writeFileSync(
                join(directory.path, `${namespace}-${version}.gir`),
                `<?xml version="1.0"?>
                 <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
                   xmlns:c="http://www.gtk.org/introspection/c/1.0"
                   xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
                   <include name="GObject" version="2.0"/>
                   <namespace name="${namespace}" version="${version}" shared-library="${library}"
                     c:identifier-prefixes="${namespace}" c:symbol-prefixes="${namespace.toLowerCase()}">${body}</namespace>
                 </repository>`,
            );

        const address = '<type name="HeaderAddress" c:type="CamelHeaderAddress*"/>';

        repository(
            "Camel",
            "1.2",
            "libcamel-1.2.so.67",
            `<record name="HeaderAddress" c:type="CamelHeaderAddress" glib:type-name="CamelHeaderAddress"
               glib:get-type="camel_header_address_get_type">
               <constructor name="new" c:identifier="camel_header_address_new">
                 <return-value transfer-ownership="full">${address}</return-value>
               </constructor>
               ${callable(
                   "method",
                   "add_member",
                   "camel_header_address_add_member",
                   instance("HeaderAddress", "CamelHeaderAddress*"),
                   parameter("member", address),
               )}
               ${callable(
                   "method",
                   "set_members",
                   "camel_header_address_set_members",
                   instance("HeaderAddress", "CamelHeaderAddress*"),
                   parameter("group", `<array c:type="CamelHeaderAddress*">${address}</array>`),
               )}
             </record>
             ${callable("function", "free_sqlized_string", "camel_db_free_sqlized_string", parameter("string", '<type name="utf8" c:type="gchar*"/>'))}`,
        );

        const gdaFunctions = [
            "sql_statement_insert_take_1_values_list",
            "sql_statement_insert_take_extra_values_list",
            "transaction_status_add_event_sql",
            "transaction_status_add_event_sub",
            "transaction_status_add_event_svp",
            "transaction_status_free_events",
        ];

        repository(
            "Gda",
            "6.0",
            "libgda-6.0.so.6",
            gdaFunctions.map((name) => callable("function", name, `gda_${name}`)).join(""),
        );

        repository(
            "Skk",
            "1.0",
            "libskk.so.0",
            `<record name="RuleMetadata" c:type="SkkRuleMetadata" glib:type-name="SkkRuleMetadata"
               glib:get-type="skk_rule_metadata_get_type">
               <field name="name" writable="1"><type name="utf8" c:type="gchar*"/></field>
             </record>
             <class name="Rule" c:type="SkkRule" parent="GObject.Object" glib:type-name="SkkRule"
               glib:get-type="skk_rule_get_type">
               ${callable(
                   "method",
                   "get_metadata",
                   "skk_rule_get_metadata",
                   instance("Rule", "SkkRule*"),
                   parameter(
                       "result",
                       '<type name="RuleMetadata" c:type="SkkRuleMetadata*"/>',
                       'direction="out" caller-allocates="1"',
                   ),
               )}
               <property name="metadata" transfer-ownership="none">
                 <type name="RuleMetadata" c:type="SkkRuleMetadata*"/>
               </property>
             </class>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Camel-1.2", "Gda-6.0", "Skk-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import * as Camel from "@gtkx/gi/camel";
            import * as Gda from "@gtkx/gi/gda";
            import * as Skk from "@gtkx/gi/skk";
            export const add = (group: Camel.HeaderAddress, member: Camel.HeaderAddress): void => group.addMember(member);
            export const name = (rule: Skk.Rule): string | null | undefined => rule.metadata?.name;
            // @ts-expect-error addMember adds each member
            void Camel.HeaderAddress.prototype.setMembers;
            // @ts-expect-error listed as not generated
            void Camel.freeSqlizedString;
            void Gda.sqlStatementInsertTake1ValuesList;
            // @ts-expect-error sqlStatementInsertTake1ValuesList adds each list
            void Gda.sqlStatementInsertTakeExtraValuesList;
            // @ts-expect-error listed as not generated
            void Gda.transactionStatusAddEventSql;
            // @ts-expect-error listed as not generated
            void Gda.transactionStatusAddEventSub;
            // @ts-expect-error listed as not generated
            void Gda.transactionStatusAddEventSvp;
            // @ts-expect-error listed as not generated
            void Gda.transactionStatusFreeEvents;
            // @ts-expect-error the metadata property gives the value
            void Skk.Rule.prototype.getMetadata;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits the VTE text getters that return null whenever they are given an attributes array", async () => {
        using directory = createProject();

        const getter = (name: string, extra = "") => `
            <method name="${name}" c:identifier="vte_terminal_${name}">
              <return-value transfer-ownership="full" nullable="1"><type name="utf8" c:type="char*"/></return-value>
              <parameters>
                <instance-parameter name="terminal" transfer-ownership="none">
                  <type name="Terminal" c:type="VteTerminal*"/>
                </instance-parameter>
                ${extra}
                <parameter name="attributes" direction="out" caller-allocates="1" transfer-ownership="full"
                  nullable="1" optional="1" allow-none="1">
                  <array zero-terminated="0" name="GLib.Array" c:type="GArray*">
                    <type name="CharAttributes"/>
                  </array>
                </parameter>
              </parameters>
            </method>`;

        writeFileSync(
            join(directory.path, "Vte-3.91.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Vte" version="3.91" shared-library="libvte-2.91-gtk4.so.0" c:identifier-prefixes="Vte"
                 c:symbol-prefixes="vte">
                 <record name="CharAttributes" c:type="VteCharAttributes">
                   <field name="row" writable="1"><type name="glong" c:type="long"/></field>
                   <field name="column" writable="1"><type name="glong" c:type="long"/></field>
                 </record>
                 <class name="Terminal" c:symbol-prefix="terminal" c:type="VteTerminal" parent="GObject.Object"
                   glib:type-name="VteTerminal" glib:get-type="vte_terminal_get_type">
                   ${getter("get_text")}
                   ${getter("get_text_include_trailing_spaces")}
                   ${getter(
                       "get_text_range",
                       `<parameter name="start_row" transfer-ownership="none"><type name="glong" c:type="long"/></parameter>
                        <parameter name="end_row" transfer-ownership="none"><type name="glong" c:type="long"/></parameter>`,
                   )}
                   <method name="get_text_format" c:identifier="vte_terminal_get_text_format">
                     <return-value transfer-ownership="full" nullable="1"><type name="utf8" c:type="char*"/></return-value>
                     <parameters>
                       <instance-parameter name="terminal" transfer-ownership="none">
                         <type name="Terminal" c:type="VteTerminal*"/>
                       </instance-parameter>
                       <parameter name="format" transfer-ownership="none"><type name="gint" c:type="int"/></parameter>
                     </parameters>
                   </method>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Vte-3.91"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import { Terminal } from "@gtkx/gi/vte";
            export const read = (terminal: Terminal): string | null => terminal.getTextFormat(1);
            // @ts-expect-error VTE returns null when it is given an attributes array
            void Terminal.prototype.getText;
            // @ts-expect-error VTE returns null when it is given an attributes array
            void Terminal.prototype.getTextIncludeTrailingSpaces;
            // @ts-expect-error VTE returns null when it is given an attributes array
            void Terminal.prototype.getTextRange;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("takes a caller-allocated opaque boxed record, such as a HarfBuzz set, as an argument the caller passes", async () => {
        using directory = createProject();

        const collector = (name: string, record: string, attributes = 'transfer-ownership="none"') => `
            <function name="${name}" c:identifier="sets_${name}">
              <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              <parameters>
                <parameter name="out" direction="out" caller-allocates="1" ${attributes}>
                  <type name="${record}" c:type="sets_${record}*"/>
                </parameter>
              </parameters>
            </function>`;

        writeFileSync(
            join(directory.path, "Sets-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Sets" version="1.0" shared-library="libsets.so.0" c:identifier-prefixes="sets"
                 c:symbol-prefixes="sets">
                 <record name="set_t" c:type="sets_set_t" opaque="1" glib:type-name="sets_set_t"
                   glib:get-type="sets_set_get_type"/>
                 <record name="language_t" c:type="sets_language_t" opaque="1"/>
                 <function name="set_create" c:identifier="sets_set_create">
                   <return-value transfer-ownership="full"><type name="set_t" c:type="sets_set_t*"/></return-value>
                 </function>
                 ${collector("collect", "set_t")}
                 ${collector("collect_nullable", "set_t", 'transfer-ownership="none" nullable="1"')}
                 ${collector("collect_optional", "set_t", 'transfer-ownership="none" optional="1" allow-none="1"')}
                 ${collector("collect_owned", "set_t", 'transfer-ownership="full"')}
                 ${collector("collect_language", "language_t")}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Sets-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as Sets from "@gtkx/gi/sets";
            const set = Sets.setCreate();
            export const collected: void[] = [Sets.collect(set), Sets.collectOwned(set)];
            export const skipped: void[] = [Sets.collectNullable(null), Sets.collectOptional(null)];
            // @ts-expect-error the caller passes the set to add to
            Sets.collect(null);
            // @ts-expect-error the caller cannot allocate a record GLib cannot copy, whose size it does not know
            void Sets.collectLanguage;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "sets", "sets.js"), "utf8");
        const [, ownedCall = ""] = module.split('"sets_collect_owned"');
        expect(ownedCall.slice(0, ownedCall.indexOf("returns:"))).toContain('ownership: "borrowed"');
    });

    it("reads a transfer-full output as not owned when its C type points at const", async () => {
        using directory = createProject();
        const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;

        const array = (cType: string, element: string) =>
            `<array length="1" zero-terminated="0" c:type="${cType}">${element}</array>`;

        const integer = type("gint", "gint");
        const byte = type("guint8", "guint8");
        const string = type("utf8", "gchar*");

        const outputs = [
            { name: "const_array", type: array("const gint**", integer), ownership: ["borrowed"] },
            { name: "const_bytes", type: array("gconstpointer*", byte), ownership: ["borrowed"] },
            { name: "const_string", type: type("utf8", "const gchar**"), ownership: ["borrowed"] },
            { name: "const_record", type: type("GLib.Date", "const GDate**"), ownership: ["borrowed"] },
            { name: "array", type: array("gint**", integer), ownership: ["full"] },
            { name: "bytes", type: array("gpointer*", byte), ownership: ["full"] },
            { name: "string", type: type("utf8", "gchar**"), ownership: ["full"] },
            { name: "record", type: type("GLib.Date", "GDate**"), ownership: ["full"] },
            { name: "strings", type: array("const gchar***", string), ownership: ["full", "full"] },
            {
                name: "container",
                type: array("const gchar***", string),
                ownership: ["borrowed", "full"],
                transfer: "container",
            },
        ];

        writeFileSync(
            join(directory.path, "Outputs-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Outputs" version="1.0" shared-library="liboutputs.so.0" c:identifier-prefixes="Outputs"
                 c:symbol-prefixes="outputs">
                 ${outputs
                     .map(
                         ({ name, type: output, transfer = "full" }) => `
                 <function name="get_${name}" c:identifier="outputs_get_${name}">
                   <return-value transfer-ownership="none">${type("none", "void")}</return-value>
                   <parameters>
                     <parameter name="value" direction="out" caller-allocates="0"
                       transfer-ownership="${transfer}">${output}</parameter>
                     <parameter name="count" direction="out" caller-allocates="0"
                       transfer-ownership="full">${type("guint", "guint*")}</parameter>
                   </parameters>
                 </function>`,
                     )
                     .join("")}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Outputs-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });
        const module = readFileSync(join(gi.storeDir, "outputs", "outputs.js"), "utf8");

        const ownershipFor = (name: string): string[] => {
            const [, call = ""] = module.split(`"outputs_get_${name}"`);

            return call.slice(0, call.indexOf("direction:")).match(/(?<=")(?:borrowed|full)(?=")/gu) ?? [];
        };

        expect(outputs.map(({ name }) => [name, ownershipFor(name)])).toEqual(
            outputs.map(({ name, ownership }) => [name, ownership]),
        );
    });

    it("returns the bytes a callee adds to a caller-allocated GByteArray, such as TLS channel binding data", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Binding-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Binding" version="1.0" shared-library="libbinding.so.0" c:identifier-prefixes="Binding"
                 c:symbol-prefixes="binding">
                 <function name="get_data" c:identifier="binding_get_data" throws="1">
                   <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                   <parameters>
                     <parameter name="type" transfer-ownership="none"><type name="gint" c:type="int"/></parameter>
                     <parameter name="data" direction="out" caller-allocates="1" transfer-ownership="none" optional="1"
                       allow-none="1">
                       <array name="GLib.ByteArray" c:type="GByteArray*"><type name="guint8" c:type="guint8"/></array>
                     </parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Binding-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
            future: { v3NullArrayReturns: true },
        });

        const consumer = `import * as Binding from "@gtkx/gi/binding";
            export const data: [boolean, Uint8Array] = Binding.getData(1);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "binding", "binding.js"), "utf8");
        const [, call = ""] = module.split('"binding_get_data"');
        expect(call.slice(0, call.indexOf("returns:"))).toContain("isCallerAllocated: true");
    });

    it("returns the array a callee allocates through a caller-allocated GArray** as a result that may be null", async () => {
        using directory = createProject();

        const pathFunction = (name: string, cType: string) => `
            <function name="${name}" c:identifier="paths_${name}">
              <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
              <parameters>
                <parameter name="path" direction="out" caller-allocates="1" transfer-ownership="full" nullable="1">
                  <array zero-terminated="0" name="GLib.Array" c:type="${cType}"><type name="gint"/></array>
                </parameter>
              </parameters>
            </function>`;

        writeFileSync(
            join(directory.path, "Paths-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Paths" version="1.0" shared-library="libpaths.so.0" c:identifier-prefixes="Paths"
                 c:symbol-prefixes="paths">
                 ${pathFunction("find", "GArray**")}
                 ${pathFunction("fill", "GArray*")}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Paths-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
            future: { v3NullArrayReturns: true },
        });

        const consumer = `import * as Paths from "@gtkx/gi/paths";
            export const found: [boolean, number[] | null] = Paths.find();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "paths", "paths.js"), "utf8");

        const pathArgument = (cIdentifier: string): string => {
            const [, call = ""] = module.split(`"${cIdentifier}"`);

            return call.slice(0, call.indexOf("returns:"));
        };

        expect(
            ["paths_find", "paths_fill"].map((cIdentifier) => ({
                callerAllocated: pathArgument(cIdentifier).includes("isCallerAllocated: true"),
                null: pathArgument(cIdentifier).includes("preserveArrayNull("),
            })),
        ).toEqual([
            { callerAllocated: false, null: true },
            { callerAllocated: true, null: false },
        ]);
    });

    it("returns the record a callee stores through a caller-allocated pointer type, such as a HarfBuzz language", async () => {
        using directory = createProject();

        const getter = (name: string, record: string, attributes = "") => `
            <function name="${name}" c:identifier="tags_${name}">
              <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              <parameters>
                <parameter name="tag" transfer-ownership="none"><type name="guint32" c:type="guint32"/></parameter>
                <parameter name="script" direction="out" caller-allocates="0" transfer-ownership="full" optional="1">
                  <type name="guint32" c:type="guint32*"/>
                </parameter>
                <parameter name="out" direction="out" caller-allocates="1" transfer-ownership="none" ${attributes}>
                  <type name="${record}" c:type="tags_${record}*"/>
                </parameter>
              </parameters>
            </function>`;

        writeFileSync(
            join(directory.path, "Tags-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Tags" version="1.0" shared-library="libtags.so.0" c:identifier-prefixes="tags"
                 c:symbol-prefixes="tags">
                 <record name="language_t" c:type="tags_language_t" disguised="1" pointer="1"/>
                 <record name="extents_t" c:type="tags_extents_t">
                   <field name="width" writable="1"><type name="gint" c:type="int"/></field>
                 </record>
                 <function name="language_to_string" c:identifier="tags_language_to_string">
                   <return-value transfer-ownership="none"><type name="utf8" c:type="const char*"/></return-value>
                   <parameters>
                     <parameter name="language" transfer-ownership="none">
                       <type name="language_t" c:type="tags_language_t"/>
                     </parameter>
                   </parameters>
                 </function>
                 ${getter("get_language", "language_t")}
                 ${getter("get_optional_language", "language_t", 'optional="1" allow-none="1"')}
                 ${getter("find_language", "language_t", 'nullable="1" optional="1"')}
                 ${getter("get_extents", "extents_t")}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Tags-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as Tags from "@gtkx/gi/tags";
            const [script, language] = Tags.getLanguage(1);
            const [, optional] = Tags.getOptionalLanguage(1);
            const [, found] = Tags.findLanguage(1);
            export const names: string[] = [Tags.languageToString(language), Tags.languageToString(optional)];
            export const scripts: number = script;
            export const isFoundNullable: null extends typeof found ? true : false = true;
            export const isLanguageNullable: null extends typeof language ? true : false = false;
            export const extents: [number, Tags.extents_t] = Tags.getExtents(1);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "tags", "tags.js"), "utf8");

        const callerAllocated = (cIdentifier: string): boolean => {
            const [, call = ""] = module.split(`"${cIdentifier}"`);

            return call.slice(0, call.indexOf("returns:")).includes("isCallerAllocated: true");
        };

        expect(["tags_get_language", "tags_get_extents"].map(callerAllocated)).toEqual([false, true]);
    });

    it("returns a caller-allocated scalar output, such as the length of a TLS password, as an ordinary output", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import { registerClass } from "@gtkx/runtime";
            class FixedPasswordBase extends Gio.TlsPassword {
                protected override vfuncGetValue(): Uint8Array {
                    return new Uint8Array([9, 8, 7]);
                }
            }
            const FixedPassword = registerClass(FixedPasswordBase, { typeName: "ConsumerFixedPassword" });
            const password = Gio.TlsPassword.new(Gio.TlsPasswordFlags.NONE, "consumer");
            password.setValue([0x73, 0x00, 0x63]);
            console.log(JSON.stringify({ value: [...password.getValue()], overridden: [...new FixedPassword().getValue()] }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ value: [0x73, 0x00, 0x63], overridden: [9, 8, 7] });
    });

    it("omits the free functions of values their wrapper frees", async () => {
        using directory = createProject();

        const repository = (namespace: string, attributes: string, body: string) =>
            writeFileSync(
                join(directory.path, `${namespace}.gir`),
                `<?xml version="1.0"?>
                 <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
                   xmlns:c="http://www.gtk.org/introspection/c/1.0">
                   <include name="GObject" version="2.0"/>
                   <namespace ${attributes}>${body}</namespace>
                 </repository>`,
            );

        const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;

        const free = (name: string, identifier: string, parameter: string, parameterType: string) => `
            <function name="${name}" c:identifier="${identifier}">
              <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              <parameters>
                <parameter name="${parameter}" transfer-ownership="none">${parameterType}</parameter>
              </parameters>
            </function>`;

        const record = (name: string, cType: string, members = "") => `
            <record name="${name}" c:type="${cType}">
              <field name="size" writable="1"><type name="guint" c:type="guint"/></field>${members}
            </record>`;

        const method = (name: string, identifier: string, type: string, cType: string) => `
            <method name="${name}" c:identifier="${identifier}">
              <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              <parameters>
                <instance-parameter name="self" transfer-ownership="none"><type name="${type}" c:type="${cType}"/></instance-parameter>
              </parameters>
            </method>`;

        repository(
            "GstCodecParsers-1.0",
            `name="GstCodecParsers" version="1.0" shared-library="libgstcodecparsers-1.0.so.0"
               c:identifier-prefixes="Gst" c:symbol-prefixes="gst"`,
            `${record("VC1BitPlanes", "GstVC1BitPlanes")}
             ${free("vc1_bitplanes_free", "gst_vc1_bitplanes_free", "bitplanes", type("VC1BitPlanes", "GstVC1BitPlanes*"))}
             ${free("vc1_bitplanes_free_1", "gst_vc1_bitplanes_free_1", "bitplanes", type("VC1BitPlanes", "GstVC1BitPlanes*"))}`,
        );

        repository(
            "GstMpegts-1.0",
            `name="GstMpegts" version="1.0" shared-library="libgstmpegts-1.0.so.0" c:identifier-prefixes="GstMpegts"
               c:symbol-prefixes="gst_mpegts"`,
            `${record("AudioPreselectionDescriptor", "GstMpegtsAudioPreselectionDescriptor")}
             ${record(
                 "ISO639LanguageDescriptor",
                 "GstMpegtsISO639LanguageDescriptor",
                 method(
                     "descriptor_free",
                     "gst_mpegts_iso_639_language_descriptor_free",
                     "ISO639LanguageDescriptor",
                     "GstMpegtsISO639LanguageDescriptor*",
                 ),
             )}
             ${record(
                 "Descriptor",
                 "GstMpegtsDescriptor",
                 free(
                     "parse_audio_preselection_free",
                     "gst_mpegts_descriptor_parse_audio_preselection_free",
                     "source",
                     type("AudioPreselectionDescriptor", "GstMpegtsAudioPreselectionDescriptor*"),
                 ),
             )}`,
        );

        repository(
            "GstGL-1.0",
            `name="GstGL" version="1.0" shared-library="libgstgl-1.0.so.0" c:identifier-prefixes="GstGL"
               c:symbol-prefixes="gst_gl"`,
            `${record(
                "GLAllocationParams",
                "GstGLAllocationParams",
                method(
                    "free_data",
                    "gst_gl_allocation_params_free_data",
                    "GLAllocationParams",
                    "GstGLAllocationParams*",
                ),
            )}
             ${record(
                 "GLVideoAllocationParams",
                 "GstGLVideoAllocationParams",
                 method(
                     "free_data",
                     "gst_gl_video_allocation_params_free_data",
                     "GLVideoAllocationParams",
                     "GstGLVideoAllocationParams*",
                 ),
             )}`,
        );

        repository(
            "Pango-1.0",
            `name="Pango" version="1.0" shared-library="libpango-1.0.so.0" c:identifier-prefixes="Pango"
               c:symbol-prefixes="pango"`,
            record(
                "AttrIterator",
                "PangoAttrIterator",
                method("destroy", "pango_attr_iterator_destroy", "AttrIterator", "PangoAttrIterator*"),
            ),
        );

        repository(
            "PangoOT-1.0",
            `name="PangoOT" version="1.0" shared-library="libpangoft2-1.0.so.0" c:identifier-prefixes="PangoOT"
               c:symbol-prefixes="pango_ot"`,
            record("Buffer", "PangoOTBuffer", method("destroy", "pango_ot_buffer_destroy", "Buffer", "PangoOTBuffer*")),
        );

        repository(
            "Secret-1",
            `name="Secret" version="1" shared-library="libsecret-1.so.0" c:identifier-prefixes="Secret"
               c:symbol-prefixes="secret"`,
            record(
                "Value",
                "SecretValue",
                method("unref_to_password", "secret_value_unref_to_password", "Value", "SecretValue*"),
            ),
        );

        repository(
            "ICal-3.0",
            `name="ICal" version="3.0" shared-library="libical.so.3" c:identifier-prefixes="ical" c:symbol-prefixes="ical"`,
            `${record("array", "icalarray")}
             ${free("icalarray_free", "icalarray_free", "array", type("array", "icalarray*"))}
             ${free("icaltimezone_array_free", "icaltimezone_array_free", "timezones", type("array", "icalarray*"))}`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: [
                "GLib-2.0",
                "GstCodecParsers-1.0",
                "GstGL-1.0",
                "GstMpegts-1.0",
                "ICal-3.0",
                "Pango-1.0",
                "PangoOT-1.0",
                "Secret-1",
            ],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import { Node, Queue, Tuples } from "@gtkx/gi/glib";
            import * as GstCodecParsers from "@gtkx/gi/gstcodecparsers";
            import { GLAllocationParams, GLVideoAllocationParams } from "@gtkx/gi/gstgl";
            import { AudioPreselectionDescriptor, Descriptor, ISO639LanguageDescriptor } from "@gtkx/gi/gstmpegts";
            import * as ICal from "@gtkx/gi/ical";
            import { AttrIterator } from "@gtkx/gi/pango";
            import * as PangoOT from "@gtkx/gi/pangoot";
            import * as Secret from "@gtkx/gi/secret";
            export type Freed = [
                Node,
                Queue,
                Tuples,
                GstCodecParsers.VC1BitPlanes,
                AudioPreselectionDescriptor,
                ICal.array,
                GLAllocationParams,
                GLVideoAllocationParams,
                ISO639LanguageDescriptor,
                AttrIterator,
                PangoOT.Buffer,
                Secret.Value,
            ];
            // @ts-expect-error the wrapper frees the node tree
            void Node.prototype.destroy;
            // @ts-expect-error the wrapper frees the queue
            void Queue.prototype.freeFull;
            // @ts-expect-error the wrapper frees the tuples
            void Tuples.prototype.destroy;
            // @ts-expect-error the wrapper frees the bit planes
            void GstCodecParsers.vc1BitplanesFree;
            // @ts-expect-error the wrapper frees the bit planes
            void GstCodecParsers.vc1BitplanesFree1;
            // @ts-expect-error the wrapper frees the descriptor
            void Descriptor.parseAudioPreselectionFree;
            // @ts-expect-error the wrapper frees the array
            void ICal.icalarrayFree;
            // @ts-expect-error the wrapper frees the array
            void ICal.icaltimezoneArrayFree;
            // @ts-expect-error the wrapper frees the parameters
            void GLAllocationParams.prototype.freeData;
            // @ts-expect-error the wrapper frees the parameters
            void GLVideoAllocationParams.prototype.freeData;
            // @ts-expect-error the wrapper frees the descriptor
            void ISO639LanguageDescriptor.prototype.descriptorFree;
            // @ts-expect-error the wrapper frees the iterator
            void AttrIterator.prototype.destroy;
            // @ts-expect-error the wrapper frees the buffer
            void PangoOT.Buffer.prototype.destroy;
            // @ts-expect-error the wrapper releases the value
            void Secret.Value.prototype.unrefToPassword;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits the free functions of lists, tables and entries their wrapper frees", async () => {
        using directory = createProject();

        const parameter = (type: string, name = "value") =>
            `<parameter name="${name}" transfer-ownership="none">${type}</parameter>`;

        const entry = '<type name="Entry" c:type="HeldEntry"/>';
        const pointer = '<type name="Entry" c:type="HeldEntry*"/>';
        const list = `<type name="GLib.List" c:type="GList*">${pointer}</type>`;
        const table = `<type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/><type name="utf8"/></type>`;

        const callable = (name: string, identifier: string, ...parameters: string[]) =>
            `<function name="${name}" c:identifier="${identifier}">
               <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
               <parameters>${parameters.join("")}</parameters>
             </function>`;

        writeFileSync(
            join(directory.path, "Held-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Held" version="1.0" shared-library="libglib-2.0.so.0" c:identifier-prefixes="Held"
                 c:symbol-prefixes="held">
                 <record name="Entry" c:type="HeldEntry">
                   <field name="size" writable="1"><type name="guint" c:type="guint"/></field>
                 </record>
                 ${callable("read_entry", "held_read_entry", parameter(pointer))}
                 ${callable("read_list", "held_read_list", parameter(list))}
                 ${callable("read_table", "held_read_table", parameter(table))}
                 ${callable("mount_free", "g_unix_mount_free", parameter(pointer))}
                 ${callable("info_clear", "gi_base_info_clear", parameter(pointer))}
                 ${callable("component_free", "gst_mpegts_dvb_component_descriptor_free", parameter(pointer))}
                 ${callable("range_free", "gst_rtsp_range_free", parameter(pointer))}
                 ${callable(
                     "target_table_free",
                     "gtk_target_table_free",
                     parameter(`<array length="1" zero-terminated="0" c:type="HeldEntry*">${entry}</array>`),
                     parameter('<type name="gint" c:type="gint"/>', "n_values"),
                 )}
                 ${callable("free_annot_mapping", "poppler_page_free_annot_mapping", parameter(list))}
                 ${callable("free_form_field_mapping", "poppler_page_free_form_field_mapping", parameter(list))}
                 ${callable("free_image_mapping", "poppler_page_free_image_mapping", parameter(list))}
                 ${callable("free_link_mapping", "poppler_page_free_link_mapping", parameter(list))}
                 ${callable("free_text_attributes", "poppler_page_free_text_attributes", parameter(list))}
                 ${callable("selection_region_free", "poppler_page_selection_region_free", parameter(list))}
                 ${callable("free_param_list", "soup_header_free_param_list", parameter(table))}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Held-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import * as Held from "@gtkx/gi/held";
            // @ts-expect-error the wrapper frees the mount entry
            void Held.mountFree;
            // @ts-expect-error the wrapper releases the info
            void Held.infoClear;
            // @ts-expect-error the wrapper frees the descriptor
            void Held.componentFree;
            // @ts-expect-error the wrapper frees the range
            void Held.rangeFree;
            // @ts-expect-error GTKX frees the array it passes
            void Held.targetTableFree;
            // @ts-expect-error GTKX frees the list it passes
            void Held.freeAnnotMapping;
            // @ts-expect-error GTKX frees the list it passes
            void Held.freeFormFieldMapping;
            // @ts-expect-error GTKX frees the list it passes
            void Held.freeImageMapping;
            // @ts-expect-error GTKX frees the list it passes
            void Held.freeLinkMapping;
            // @ts-expect-error GTKX frees the list it passes
            void Held.freeTextAttributes;
            // @ts-expect-error GTKX frees the list it passes
            void Held.selectionRegionFree;
            // @ts-expect-error GTKX releases the table it passes
            void Held.freeParamList;
            export const read = (entry: Held.Entry): void => {
                Held.readEntry(entry);
                Held.readList([entry]);
                Held.readTable(new Map([["name", "value"]]));
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("omits fieldless records and interface type structs no application can obtain, and calls taking them", async () => {
        using directory = createProject();

        const record = (name: string, members = "") =>
            `<record name="${name}" c:type="Shapes${name}">${members}</record>`;

        const takes = (name: string, type: string, attributes = "") =>
            `<parameters><parameter name="${name}" transfer-ownership="none" ${attributes}>
               <type name="${type}" c:type="Shapes${type}*"/></parameter></parameters>`;

        const returnsNothing =
            '<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>';

        writeFileSync(
            join(directory.path, "Shapes-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Shapes" version="1.0" shared-library="libgobject-2.0.so.0,libglib-2.0.so.0"
                 c:identifier-prefixes="Shapes" c:symbol-prefixes="shapes">
                 ${record("Kept")}
                 ${record("Filled", '<field name="count"><type name="gint" c:type="int"/></field>')}
                 <interface name="Plugin" c:type="GTypePlugin" glib:type-name="GTypePlugin"
                   glib:get-type="g_type_plugin_get_type" glib:type-struct="PluginInterface"/>
                 <record name="PluginInterface" c:type="GTypePluginClass" glib:is-gtype-struct-for="Plugin">
                   <field name="base_iface"><type name="GObject.TypeInterface" c:type="GTypeInterface"/></field>
                 </record>
                 ${record("Received")}
                 ${record("Optional")}
                 ${record("Hidden")}
                 ${record(
                     "Orphan",
                     `<method name="name" c:identifier="g_get_prgname">
                        <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
                        <parameters><instance-parameter name="orphan" transfer-ownership="none">
                          <type name="Orphan" c:type="ShapesOrphan*"/></instance-parameter></parameters>
                      </method>`,
                 )}
                 <callback name="ReceivedFunc" c:type="ShapesReceivedFunc">
                   ${returnsNothing}
                   <parameters>
                     <parameter name="received" transfer-ownership="none">
                       <type name="Received" c:type="ShapesReceived*"/>
                     </parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1" closure="1">
                       <type name="gpointer" c:type="gpointer"/>
                     </parameter>
                   </parameters>
                 </callback>
                 <function name="kept" c:identifier="g_get_prgname">
                   <return-value transfer-ownership="none"><type name="Kept" c:type="ShapesKept*"/></return-value>
                 </function>
                 <function name="each" c:identifier="g_list_foreach">
                   ${returnsNothing}
                   <parameters>
                     <parameter name="func" transfer-ownership="none" scope="call" closure="1">
                       <type name="ReceivedFunc" c:type="ShapesReceivedFunc"/>
                     </parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1">
                       <type name="gpointer" c:type="gpointer"/>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="configure" c:identifier="g_free">
                   ${returnsNothing}${takes("options", "Optional", 'nullable="1" allow-none="1"')}
                 </function>
                 <function name="consume" c:identifier="g_free">${returnsNothing}${takes("hidden", "Hidden")}</function>
                 <function name="fill" c:identifier="g_free">${returnsNothing}${takes("filled", "Filled")}</function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Shapes-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir)).toEqual([]);

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            import * as Shapes from "@gtkx/gi/shapes";
            export type Declared = [Shapes.Kept, Shapes.Received, Shapes.Optional, Shapes.Filled, GLib.Queue];
            export const fill = (filled: Shapes.Filled): void => Shapes.fill(filled);
            export const each = (): void => Shapes.each((received: Shapes.Received) => void received);
            export const configure = (): void => Shapes.configure(null);
            // @ts-expect-error no application can obtain one
            export type Hidden = Shapes.Hidden;
            // @ts-expect-error no application can obtain one
            export type Orphan = Shapes.Orphan;
            // @ts-expect-error no application can obtain one
            export type Timer = GLib.Timer;
            // @ts-expect-error no application can obtain one
            export type StringChunk = GLib.StringChunk;
            // @ts-expect-error an interface's type struct only describes its virtual methods
            export type PluginInterface = Shapes.PluginInterface;
            // @ts-expect-error no application can pass the record it takes
            void Shapes.consume;
            console.log(JSON.stringify([
                ["Kept", "Received", "Optional", "Filled", "fill", "Plugin"].map((name) => name in Shapes),
                ["Hidden", "Orphan", "consume", "PluginInterface"].map((name) => name in Shapes),
                ["Queue", "Timer", "StringChunk"].map((name) => name in GLib),
            ]));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([
            [true, true, true, true, true, true],
            [false, false, false, false],
            [true, false, false],
        ]);
    });

    it("fills the user data GIR leaves unannotated beside a callback with the binding's closure data", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Task } from "@gtkx/gi/gio";
            import { OptionGroup } from "@gtkx/gi/glib";
            const group = OptionGroup.new("probe", "Probe options", "Show probe options", null);
            // @ts-expect-error the option callbacks receive the binding's own user data
            const stale = () => OptionGroup.new("probe", "Probe options", "Show probe options", 0x1234n, null);
            const task = Task.new(null, null, null);
            let destroyed = 0;
            task.setTaskData(() => {
                destroyed += 1;
            });
            task.setTaskData(null);
            console.log(JSON.stringify({ group: group instanceof OptionGroup, stale: typeof stale, destroyed }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ group: true, stale: "function", destroyed: 1 });
    });

    it("keeps fundamental types without instances as GType holders and omits every member that takes or returns one", async () => {
        using directory = createProject();
        const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;
        const returns = (body: string) => `<return-value transfer-ownership="none">${body}</return-value>`;

        const takes = (name: string, body: string) =>
            `<parameter name="${name}" transfer-ownership="none">${body}</parameter>`;

        const self = (name: string, cType: string) =>
            `<instance-parameter name="self" transfer-ownership="none">${type(name, cType)}</instance-parameter>`;

        const signature = (result: string, ...parameters: string[]) =>
            `${returns(result)}<parameters>${parameters.join("")}</parameters>`;

        const callable = (tag: string, name: string, identifier: string, body: string) =>
            `<${tag} name="${name}" c:identifier="${identifier}">${body}</${tag}>`;

        const none = type("none", "void");
        const kind = type("Kind", "KindsKind");

        const virtual = (name: string, ...parameters: string[]) =>
            `<virtual-method name="${name}">${signature(none, self("Element", "KindsElement*"), ...parameters)}</virtual-method>`;

        writeFileSync(
            join(directory.path, "Kinds-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Kinds" version="1.0" shared-library="libkinds.so" c:identifier-prefixes="Kinds"
                 c:symbol-prefixes="kinds">
                 <alias name="ElementRef" c:type="KindsElementRef">${type("Element", "KindsElement*")}</alias>
                 <alias name="KindAlias" c:type="KindsKindAlias">${kind}</alias>
                 <class name="Kind" c:symbol-prefix="kind" glib:type-name="KindsKind"
                   glib:get-type="kinds_kind_get_type" glib:fundamental="1">
                   ${callable("method", "name", "kinds_kind_name", signature(type("utf8", "const gchar*"), self("Kind", "KindsKind")))}
                   ${callable("function", "from_name", "kinds_kind_from_name", signature(kind, takes("name", type("utf8", "const gchar*"))))}
                 </class>
                 <class name="List" c:type="KindsList" c:symbol-prefix="list" glib:type-name="KindsList"
                   glib:get-type="kinds_list_get_type" glib:fundamental="1">
                   ${callable("function", "get_size", "kinds_list_get_size", signature(type("guint", "guint"), takes("value", type("GObject.Value", "const GValue*"))))}
                 </class>
                 <class name="FlagList" c:symbol-prefix="flag_list" parent="List" glib:type-name="KindsFlagList"
                   glib:get-type="kinds_flag_list_get_type" glib:fundamental="1"/>
                 <class name="Node" c:type="KindsNode" c:symbol-prefix="node" glib:type-name="KindsNode"
                   glib:get-type="kinds_node_get_type" glib:fundamental="1" glib:ref-func="kinds_node_ref"
                   glib:unref-func="kinds_node_unref">
                   ${callable("method", "get_depth", "kinds_node_get_depth", signature(type("gint", "gint"), self("Node", "KindsNode*")))}
                   ${callable("method", "get_kind", "kinds_node_get_kind", signature(kind, self("Node", "KindsNode*")))}
                 </class>
                 <class name="Leaf" c:type="KindsLeaf" c:symbol-prefix="leaf" parent="Node" glib:type-name="KindsLeaf"
                   glib:get-type="kinds_leaf_get_type" glib:fundamental="1">
                   ${callable("method", "get_weight", "kinds_leaf_get_weight", signature(type("gint", "gint"), self("Leaf", "KindsLeaf*")))}
                 </class>
                 <class name="Info" c:symbol-prefix="info" glib:type-name="KindsInfo"
                   glib:get-type="kinds_info_get_type" glib:fundamental="1">
                   ${callable("method", "ref", "kinds_info_ref", signature(type("Info", "KindsInfo*"), self("Info", "KindsInfo*")))}
                   ${callable("method", "unref", "kinds_info_unref", signature(none, self("Info", "KindsInfo*")))}
                   ${callable("method", "get_name", "kinds_info_get_name", signature(type("utf8", "const gchar*"), self("Info", "KindsInfo*")))}
                 </class>
                 <class name="Element" c:symbol-prefix="element" parent="GObject.Object" glib:type-name="KindsElement"
                   glib:get-type="kinds_element_get_type" glib:type-struct="ElementClass">
                   ${virtual("refresh")}${virtual("convert", takes("kind", kind))}
                   ${callable("method", "get_label", "kinds_element_get_label", signature(type("utf8", "const gchar*"), self("Element", "KindsElement*")))}
                   ${callable("method", "set_kind", "kinds_element_set_kind", signature(none, self("Element", "KindsElement*"), takes("kind", kind)))}
                   <property name="label" writable="1" transfer-ownership="none">${type("utf8", "gchar*")}</property>
                   <property name="kind" writable="1" transfer-ownership="none">${type("Kind", "")}</property>
                   <property name="items" writable="1" transfer-ownership="none">${type("List", "")}</property>
                   <glib:signal name="renamed" when="last">${returns(none)}<parameters>${takes("label", type("utf8", "gchar*"))}</parameters></glib:signal>
                   <glib:signal name="changed" when="last">${returns(none)}<parameters>${takes("kind", kind)}</parameters></glib:signal>
                 </class>
                 <record name="ElementClass" c:type="KindsElementClass" glib:is-gtype-struct-for="Element">
                   <field name="parent_class">${type("GObject.ObjectClass", "GObjectClass")}</field>
                   <field name="refresh"><callback name="refresh">${returns(none)}<parameters>${takes("self", type("Element", "KindsElement*"))}</parameters></callback></field>
                   <field name="convert"><callback name="convert">${returns(none)}<parameters>${takes("self", type("Element", "KindsElement*"))}${takes("kind", kind)}</parameters></callback></field>
                 </record>
                 <callback name="KindFunc" c:type="KindsKindFunc">${returns(none)}<parameters>${takes("kind", kind)}</parameters></callback>
                 <record name="Pair" c:type="KindsPair">
                   <field name="count" writable="1">${type("gint", "gint")}</field>
                   <field name="kind" writable="1">${kind}</field>
                 </record>
                 ${callable("function", "each_kind", "kinds_each_kind", signature(none, takes("func", type("KindFunc", "KindsKindFunc"))))}
                 ${callable("function", "kind_parent", "kinds_kind_parent", signature(kind, takes("kind", kind)))}
                 ${callable("function", "first_element", "kinds_first_element", signature(type("ElementRef", "KindsElementRef")))}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Kinds-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "kinds")).toEqual([]);

        const consumer = `import * as GObject from "@gtkx/gi/gobject";
            import * as Kinds from "@gtkx/gi/kinds";
            export const hold = (kind: Kinds.Kind, list: Kinds.FlagList, node: Kinds.Node, instance: GObject.TypeInstance) => {
                const value = new GObject.Value();
                value.init(Kinds.List);
                value.init(Kinds.FlagList);
                const size: number = Kinds.List.getSize(value);
                // @ts-expect-error a kind cannot be constructed
                void new Kinds.Kind();
                // @ts-expect-error a kind is not a type instance
                const asInstance: GObject.TypeInstance = kind;
                // @ts-expect-error a type instance is not a kind
                const fromInstance: Kinds.Kind = instance;
                // @ts-expect-error a fundamental instance is not a kind
                const fromNode: Kinds.Kind = node;
                // @ts-expect-error a kind is not a fundamental instance
                const asNode: Kinds.Node = kind;
                // @ts-expect-error a flag list is not a list instance either
                const asInstanceList: GObject.TypeInstance = list;
                // @ts-expect-error a kind has no instance methods
                void kind.name;
                // @ts-expect-error a function returning a kind returns no instance
                void Kinds.Kind.fromName;
                return [size, asInstance, fromInstance, fromNode, asNode, asInstanceList];
            };
            export const read = (node: Kinds.Node, leaf: Kinds.Leaf, info: Kinds.Info, element: Kinds.Element, pair: Kinds.Pair) => {
                const kept = [node.getDepth(), leaf.getWeight(), leaf.getDepth(), info.getName(), element.getLabel(), element.label, pair.count];
                element.on("renamed", (label) => kept.push(label));
                const first: Kinds.ElementRef | null = Kinds.firstElement();
                // @ts-expect-error the node's kind is not an instance
                void node.getKind;
                // @ts-expect-error the element's kind is not an instance
                void element.setKind;
                // @ts-expect-error the kind property holds no instance
                void element.kind;
                // @ts-expect-error the list property holds no instance
                void element.items;
                // @ts-expect-error the signal passes no instance
                element.on("changed", () => {});
                // @ts-expect-error the field holds no instance
                void pair.kind;
                return [kept, first];
            };
            // @ts-expect-error the callback receives no instance
            export type KindFunc = Kinds.KindFunc;
            // @ts-expect-error an alias of a kind has no instances
            export type KindAlias = Kinds.KindAlias;
            export abstract class Refreshing extends Kinds.Element {
                probe(): void {
                    void super.vfuncRefresh;
                    // @ts-expect-error the virtual method receives no instance
                    void super.vfuncConvert;
                }
            }
            // @ts-expect-error the function takes a callback that receives no instance
            void Kinds.eachKind;
            // @ts-expect-error the function takes and returns no instance
            void Kinds.kindParent;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const module = readFileSync(join(gi.storeDir, "kinds", "kinds.js"), "utf8").split("\n");

        expect(module.filter((line) => /"Kinds(Kind|List|FlagList)"/u.test(line))).toEqual(
            [
                '$registerElementMetadata("KindsKind", {}, {});',
                '$registerElementMetadata("KindsList", {}, {});',
                '$registerElementMetadata("KindsFlagList", {}, {});',
            ].map((line) => `\t${line}`),
        );

        expect(module.filter((line) => line.includes("kinds_kind_get_type"))).toEqual([
            '\t$registerWrapperClass($Kind, $resolveType("libkinds.so", "kinds_kind_get_type"));',
        ]);
    });

    it("passes a pointer type a library names back to it as an opaque handle", async () => {
        using directory = createProject();

        const returns = (type: string, cType: string) =>
            `<return-value transfer-ownership="none"><type name="${type}" c:type="${cType}"/></return-value>`;

        const takes = (...types: [string, string][]) =>
            `<parameters>${types
                .map(
                    ([type, cType], index) =>
                        `<parameter name="arg${String(index)}" transfer-ownership="none"><type name="${type}" c:type="${cType}"/></parameter>`,
                )
                .join("")}</parameters>`;

        writeFileSync(
            join(directory.path, "Opaque-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Opaque" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Opaque" c:symbol-prefixes="opaque">
                 <alias name="Name" c:type="OpaqueName"><type name="gconstpointer" c:type="gconstpointer"/></alias>
                 <alias name="Other" c:type="OpaqueOther"><type name="gconstpointer" c:type="gconstpointer"/></alias>
                 <function name="intern" c:identifier="g_quark_from_string">
                   ${returns("guint32", "GQuark")}${takes(["utf8", "const gchar*"])}
                 </function>
                 <function name="name" c:identifier="g_quark_to_string">
                   ${returns("Name", "OpaqueName")}${takes(["guint32", "GQuark"])}
                 </function>
                 <function name="same" c:identifier="g_str_equal">
                   ${returns("gboolean", "gboolean")}${takes(["Name", "OpaqueName"], ["Name", "OpaqueName"])}
                 </function>
                 <function name="other" c:identifier="g_intern_string">
                   ${returns("Other", "OpaqueOther")}${takes(["utf8", "const gchar*"])}
                 </function>
                 <function name="address" c:identifier="g_quark_to_string">
                   ${returns("gconstpointer", "gconstpointer")}${takes(["guint32", "GQuark"])}
                 </function>
                 <function name="hash" c:identifier="g_str_hash">
                   ${returns("guint", "guint")}${takes(["gconstpointer", "gconstpointer"])}
                 </function>
                 <function name="word_hash" c:identifier="g_str_hash">
                   ${returns("guint", "guint")}${takes(["guintptr", "guintptr"])}
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Opaque-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "opaque")).toEqual([]);

        const consumer = `import * as Opaque from "@gtkx/gi/opaque";
            import { intern, type Name, name, other, same } from "@gtkx/gi/opaque";
            import { t } from "@gtkx/runtime/internal";
            const probe: Name = name(intern("probe"));
            // @ts-expect-error an address is not a name
            const forged: Name = 0x1234n;
            const throws = (action: () => unknown): boolean => {
                try {
                    action();
                } catch {
                    return true;
                }
                return false;
            };
            const otherName: unknown = other("probe");
            const memory: unknown = new Uint8Array(8);
            const unnamed: unknown = t.bind("libglib-2.0.so.0", "g_quark_to_string", [t.uint32], t.buffer)(intern("probe"));
            console.log(JSON.stringify({
                same: same(probe, name(intern("probe"))),
                other: same(probe, name(intern("other"))),
                otherName: throws(() => same(otherName as Name, probe)),
                unnamed: throws(() => same(unnamed as Name, probe)),
                memory: throws(() => same(memory as Name, probe)),
                name: typeof probe,
                forged: typeof forged,
                address: "address" in Opaque,
                hash: "hash" in Opaque,
                wordHash: "wordHash" in Opaque,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            same: true,
            other: false,
            otherName: true,
            unnamed: true,
            memory: true,
            name: "object",
            forged: "bigint",
            address: false,
            hash: false,
            wordHash: false,
        });
    });

    it("passes GStreamer's analytics type wildcard as null where an analytics type is taken", async () => {
        using directory = createProject();
        const library = join(directory.path, "libgtkx-analytics.so");

        const flags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
            encoding: "utf8",
        });

        execFileSync(resolveExecutable("gcc"), [
            "-shared",
            "-fPIC",
            "-Wall",
            "-Wextra",
            "-Werror",
            join(import.meta.dirname, "fixtures/analytics.c"),
            "-o",
            library,
            ...flags.trim().split(/\s+/),
        ]);

        const typeParameter =
            '<parameter name="type" transfer-ownership="none"><type name="MtdType" c:type="GstAnalyticsMtdType"/></parameter>';

        writeFileSync(
            join(directory.path, "GstAnalytics-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <namespace name="GstAnalytics" version="1.0" shared-library="${library}"
                 c:identifier-prefixes="GstAnalytics" c:symbol-prefixes="gst_analytics">
                 <alias name="MtdType" c:type="GstAnalyticsMtdType"><type name="guintptr" c:type="guintptr"/></alias>
                 <constant name="MTD_TYPE_ANY" value="0" c:type="GST_ANALYTICS_MTD_TYPE_ANY">
                   <type name="gint" c:type="gint"/>
                 </constant>
                 <record name="RelationMeta" c:type="GstAnalyticsRelationMeta">
                   <field name="rel_order" writable="1"><type name="guint" c:type="guint"/></field>
                   <method name="get_mtd" c:identifier="gst_analytics_relation_meta_get_mtd">
                     <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                     <parameters>
                       <instance-parameter name="meta" transfer-ownership="none">
                         <type name="RelationMeta" c:type="GstAnalyticsRelationMeta*"/>
                       </instance-parameter>
                       <parameter name="an_meta_id" transfer-ownership="none"><type name="guint" c:type="guint"/></parameter>
                       ${typeParameter}
                     </parameters>
                   </method>
                 </record>
                 <function name="mtd_type_get_name" c:identifier="gst_analytics_mtd_type_get_name">
                   <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
                   <parameters>${typeParameter}</parameters>
                 </function>
                 <function name="od_mtd_get_mtd_type" c:identifier="gst_analytics_od_mtd_get_mtd_type">
                   <return-value transfer-ownership="none"><type name="MtdType" c:type="GstAnalyticsMtdType"/></return-value>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["GstAnalytics-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as GstAnalytics from "@gtkx/gi/gstanalytics";
            declare const meta: GstAnalytics.RelationMeta;
            export const find = (type: GstAnalytics.MtdType): boolean[] =>
                [meta.getMtd(0, GstAnalytics.MTD_TYPE_ANY), meta.getMtd(0, type)];
            const wildcard: null = GstAnalytics.MTD_TYPE_ANY;
            console.log(JSON.stringify({
                wildcard,
                any: GstAnalytics.mtdTypeGetName(GstAnalytics.MTD_TYPE_ANY),
                objectDetection: GstAnalytics.mtdTypeGetName(GstAnalytics.odMtdGetMtdType()),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ wildcard: null, any: "ANY", objectDetection: "object-detection" });

        const page = loadApiReference({ libraries, girPath, resolveFrom: directory.path }).lookup(
            "GstAnalytics.MTD_TYPE_ANY",
        );

        expect(page.outcome === "page" ? page.markdown : "").toContain(
            "const MTD_TYPE_ANY: GstAnalytics.MtdType | null = null",
        );
    });

    it("reads read-only container properties by name as their GIR, or the getter it names, types them", async () => {
        using directory = createProject();
        const library = join(directory.path, "libgtkx-shelf.so");

        const flags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
            encoding: "utf8",
        });

        execFileSync(resolveExecutable("gcc"), [
            "-shared",
            "-fPIC",
            "-Wall",
            "-Wextra",
            "-Werror",
            join(import.meta.dirname, "fixtures/shelf.c"),
            "-o",
            library,
            ...flags.trim().split(/\s+/),
        ]);

        const property = (name: string, type: string, getter?: string) =>
            `<property name="${name}" writable="0" transfer-ownership="none" ${getter === undefined ? "" : `getter="${getter}"`}>
               ${type}
             </property>`;

        const pointer = '<type name="gpointer" c:type="gpointer"/>';
        const shelf = '<instance-parameter name="self"><type name="Shelf" c:type="GtkxShelf*"/></instance-parameter>';

        const getter = (property: string, type: string) =>
            `<method name="get_${property}" c:identifier="gtkx_shelf_get_${property}">
               <return-value transfer-ownership="none">${type}</return-value>
               <parameters>${shelf}</parameters>
             </method>`;

        writeFileSync(
            join(directory.path, "Shelf-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Shelf" version="1.0" shared-library="${library}"
                 c:identifier-prefixes="Gtkx" c:symbol-prefixes="gtkx">
                 <class name="Shelf" c:type="GtkxShelf" parent="GObject.Object" glib:type-name="GtkxShelf"
                   glib:get-type="gtkx_shelf_get_type">
                   <constructor name="new" c:identifier="gtkx_shelf_new">
                     <return-value transfer-ownership="full"><type name="Shelf" c:type="GtkxShelf*"/></return-value>
                   </constructor>
                   <method name="get_volumes" c:identifier="gtkx_shelf_get_volumes">
                     <return-value transfer-ownership="full">
                       <type name="GLib.List" c:type="GList*"><type name="GObject.Object"/></type>
                     </return-value>
                     <parameters>${shelf}</parameters>
                   </method>
                   <method name="add_volume" c:identifier="gtkx_shelf_add_volume">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       ${shelf}
                       <parameter name="volume" transfer-ownership="none">
                         <type name="GObject.Object" c:type="GObject*"/>
                       </parameter>
                     </parameters>
                   </method>
                   ${getter("boxes", '<array name="GLib.PtrArray"><type name="GLib.Bytes"/></array>')}
                   ${getter("contents", '<type name="GLib.HashTable"><type name="utf8"/><type name="utf8"/></type>')}
                   ${getter("loans", '<type name="GLib.List" c:type="GList*"><type name="GObject.Object"/></type>')}
                   <property name="volumes" introspectable="0" transfer-ownership="none">
                     <attribute name="org.gtk.Property.get" value="gtkx_shelf_get_volumes"/>
                     <type/>
                   </property>
                   ${property("items", '<array name="GLib.PtrArray"><type name="GObject.Object"/></array>')}
                   ${property("names", '<type name="GLib.List"><type name="utf8"/></type>')}
                   ${property("labels", '<type name="GLib.HashTable"><type name="utf8"/><type name="utf8"/></type>')}
                   ${property("boxes", `<array name="GLib.PtrArray">${pointer}</array>`, "get_boxes")}
                   ${property("contents", `<type name="GLib.HashTable">${pointer}${pointer}</type>`, "get_contents")}
                   ${property("loans", `<array name="GLib.PtrArray">${pointer}</array>`, "get_loans")}
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Shelf-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import type * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import { Shelf } from "@gtkx/gi/shelf";
            const shelf = Shelf.new();
            const items: GObject.Object[] | null = GObject.getProperty(shelf, "items");
            const names: string[] | null = GObject.getProperty(shelf, "names");
            const labels = GObject.getProperty(shelf, "labels");
            const readVolumes = (): GObject.Object[] => GObject.getProperty(shelf, "volumes");
            const noVolumes = readVolumes();
            const volume = new GObject.Object({});
            shelf.addVolume(volume);
            const volumes: GObject.Object[] = shelf.volumes;
            const boxes: GLib.Bytes[] = GObject.getProperty(shelf, "boxes");
            const contents: Map<string, string> = GObject.getProperty(shelf, "contents");
            // @ts-expect-error the GIR declares another kind of list for the getter
            shelf.loans;
            console.log(JSON.stringify({
                boxes: [boxes, shelf.boxes].map((read) => read.map((box) => box.getSize())),
                contents: [contents, shelf.contents].map((read) => Object.fromEntries(read)),
                noVolumes,
                volumes: [readVolumes(), volumes].map((read) => read.map((item) => item === volume)),
                items: items?.map((item) => item instanceof GObject.Object),
                names,
                labels: labels === null ? null : Object.fromEntries(labels),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            noVolumes: [],
            volumes: [[true], [true]],
            boxes: [[3], [3]],
            contents: [{ mode: "shuffle" }, { mode: "shuffle" }],
            items: [true, true],
            names: ["first", "second"],
            labels: { mode: "shuffle" },
        });
    });

    it.each([
        {
            mode: "as GObject.Value objects by default",
            v3ExactOutputTypes: false,
            reads: `const content = (value: GObject.Value | null | undefined): string | null | undefined => value?.getString();
                const filled = field.getValue() satisfies [boolean, unknown];
                const values: (GObject.Value | null)[] = [field.value, GObject.getProperty(field, "value"), ...bound];
                const parts: GObject.Value[] = field.getParts();
                const details: Map<string, GObject.Value> = field.getDetails();
                const read = {
                    filled: filled[0],
                    values: values.map(content),
                    parts: [content(parts[0]), parts[1]?.getInt()],
                    details: content(details.get("content")),
                };`,
            filled: false,
        },
        {
            mode: "as what each GObject.Value holds under future.v3ExactOutputTypes",
            v3ExactOutputTypes: true,
            reads: `const written = new GObject.Value();
                written.init(GObject.TYPE_STRING);
                const filled: boolean = field.getValue(written);
                // @ts-expect-error the property gives the content
                field.value satisfies GObject.Value | null;
                // @ts-expect-error the property gives the content
                GObject.getProperty(field, "value") satisfies GObject.Value | null;
                // @ts-expect-error the list holds the contents
                field.getParts() satisfies GObject.Value[];
                // @ts-expect-error the map holds the contents
                field.getDetails() satisfies Map<string, GObject.Value>;
                const read = {
                    filled: [filled, written.getString()],
                    values: [field.value, GObject.getProperty(field, "value"), ...bound],
                    parts: field.getParts(),
                    details: field.getDetails().get("content"),
                };`,
            filled: [true, "second"],
        },
    ])(
        "gives the values of a property, a list and a hash table $mode",
        async ({ v3ExactOutputTypes, reads, filled }) => {
            using directory = createProject();
            const library = join(directory.path, "libgtkx-certificate-field.so");

            const flags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
                encoding: "utf8",
            });

            execFileSync(resolveExecutable("gcc"), [
                "-shared",
                "-fPIC",
                "-Wall",
                "-Wextra",
                "-Werror",
                join(import.meta.dirname, "fixtures/certificate-field.c"),
                "-o",
                library,
                ...flags.trim().split(/\s+/),
            ]);

            const value = '<type name="GObject.Value" c:type="GValue*"/>';
            const values = `<type name="GLib.List" c:type="GList*">${value}</type>`;

            const method = (name: string, returns: string, parameters = "", identifier = `gtkx_field_${name}`) =>
                `<method name="${name}" c:identifier="${identifier}">
               <return-value transfer-ownership="full">${returns}</return-value>
               <parameters>
                 <instance-parameter name="self" transfer-ownership="none"><type name="Field" c:type="GtkxField*"/></instance-parameter>
                 ${parameters}
               </parameters>
             </method>`;

            const nothing = '<type name="none" c:type="void"/>';

            writeFileSync(
                join(directory.path, "Fields-1.0.gir"),
                `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Fields" version="1.0" shared-library="${library}"
                 c:identifier-prefixes="Gtkx" c:symbol-prefixes="gtkx">
                 <class name="Field" c:type="GtkxField" parent="GObject.Object" glib:type-name="GtkxField"
                   glib:get-type="gtkx_field_get_type">
                   <constructor name="new" c:identifier="gtkx_field_new">
                     <return-value transfer-ownership="full"><type name="Field" c:type="GtkxField*"/></return-value>
                   </constructor>
                   ${method("set_content", nothing, `<parameter name="values" transfer-ownership="none">${values}</parameter>`)}
                   ${method("take_content", nothing, `<parameter name="value" transfer-ownership="full">${value}</parameter>`)}
                   ${method(
                       "get_value",
                       '<type name="gboolean" c:type="gboolean"/>',
                       `<parameter name="value" direction="out" caller-allocates="1" transfer-ownership="none">${value}</parameter>`,
                       "gcr_certificate_field_get_value",
                   )}
                   ${method("get_parts", values)}
                   ${method("get_details", `<type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/>${value}</type>`)}
                   <property name="value" writable="0" transfer-ownership="none"><type name="GObject.Value"/></property>
                 </class>
               </namespace>
             </repository>`,
            );

            const { gi } = resolveStore(directory.path);

            await runCodegen({
                libraries: ["Fields-1.0"],
                girPath: resolveGirPath([directory.path], directory.path),
                gi,
                future: { v3ExactOutputTypes },
            });

            const consumer = `import { Field } from "@gtkx/gi/fields";
            import * as GObject from "@gtkx/gi/gobject";
            const field = Field.new();
            const empty = [field.value, GObject.getProperty(field, "value")];
            const bound: Field["value"][] = [];
            field.bindPropertyFull("value", new GObject.BindingGroup(), "source", GObject.BindingFlags.DEFAULT, (_binding, value) => {
                bound.push(value);
                return [false, null];
            }, null);
            field.takeContent("first");
            const built = new GObject.Value();
            built.init(GObject.TYPE_STRING);
            built.setString("second");
            field.setContent([1, built]);
            ${reads}
            console.log(JSON.stringify({ empty, ...read }));`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);

            const output = execFileSync(process.execPath, ["consumer.ts"], {
                cwd: directory.path,
                encoding: "utf8",
                stdio: "pipe",
                timeout: 20_000,
            });

            expect(JSON.parse(output)).toEqual({
                empty: [null, null],
                filled,
                values: ["second", "second", "first", "second"],
                parts: ["second", 2],
                details: "second",
            });
        },
    );

    it("turns an object into text when its to_string function takes arguments or returns several values", async () => {
        using directory = createProject();

        const record = (name: string, getType: string, members: string) =>
            `<record name="${name}" c:type="G${name}" glib:type-name="G${name}" glib:get-type="${getType}">${members}</record>`;

        const instance = (name: string) =>
            `<instance-parameter name="self" transfer-ownership="none"><type name="${name}" c:type="G${name}*"/></instance-parameter>`;

        const text = '<return-value transfer-ownership="full"><type name="utf8" c:type="gchar*"/></return-value>';

        writeFileSync(
            join(directory.path, "Texts-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Texts" version="1.0" shared-library="libglib-2.0.so.0,libgobject-2.0.so.0"
                 c:identifier-prefixes="G" c:symbol-prefixes="g">
                 ${record(
                     "DateTime",
                     "g_date_time_get_type",
                     `<constructor name="new" c:identifier="g_date_time_new_from_unix_utc">
                        <return-value transfer-ownership="full"><type name="DateTime" c:type="GDateTime*"/></return-value>
                        <parameters>
                          <parameter name="t" transfer-ownership="none"><type name="gint64" c:type="gint64"/></parameter>
                        </parameters>
                      </constructor>
                      <method name="to_string" c:identifier="g_date_time_format">
                        ${text}
                        <parameters>
                          ${instance("DateTime")}
                          <parameter name="args" transfer-ownership="none">
                            <type name="utf8" c:type="const gchar*"/>
                          </parameter>
                        </parameters>
                      </method>`,
                 )}
                 ${record(
                     "KeyFile",
                     "g_key_file_get_type",
                     `<constructor name="new" c:identifier="g_key_file_new">
                        <return-value transfer-ownership="full"><type name="KeyFile" c:type="GKeyFile*"/></return-value>
                      </constructor>
                      <method name="to_string" c:identifier="g_key_file_to_data" throws="1">
                        ${text}
                        <parameters>
                          ${instance("KeyFile")}
                          <parameter name="length" direction="out" caller-allocates="0" transfer-ownership="full"
                            optional="1">
                            <type name="gsize" c:type="gsize*"/>
                          </parameter>
                        </parameters>
                      </method>`,
                 )}
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Texts-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        const consumer = `import { DateTime, KeyFile } from "@gtkx/gi/texts";
            const date = DateTime.new(0);
            const file = KeyFile.new();
            const year: string = date.toString("%Y");
            const contents: [string, number] = file.toString();
            // @ts-expect-error the format is a string
            void (() => date.toString(1970));
            // @ts-expect-error the function requires a format
            void (() => date.toString());
            console.log(JSON.stringify({ year, contents, texts: [\`\${date}\`, String(date), \`\${file}\`, "" + file] }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        expect(sourceDiagnostics(gi.storeDir, "texts")).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        const objectText = Object.prototype.toString.call({});

        expect(JSON.parse(output)).toEqual({
            year: "1970",
            contents: ["", 0],
            texts: [objectText, objectText, objectText, objectText],
        });
    });

    it("binds polkit agent registration through a named handle and the default object path", async () => {
        using directory = createProject();

        const register = (name: string, identifier: string) => `
            <method name="${name}" c:identifier="${identifier}" throws="1">
              <return-value transfer-ownership="full" nullable="1"><type name="gpointer" c:type="gpointer"/></return-value>
              <parameters>
                <instance-parameter name="listener" transfer-ownership="none">
                  <type name="Listener" c:type="PolkitAgentListener*"/>
                </instance-parameter>
                <parameter name="object_path" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
              </parameters>
            </method>`;

        writeFileSync(
            join(directory.path, "PolkitAgent-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="PolkitAgent" version="1.0" shared-library="libpolkit-agent-1.so.0"
                 c:identifier-prefixes="PolkitAgent" c:symbol-prefixes="polkit_agent">
                 <class name="Listener" c:symbol-prefix="listener" c:type="PolkitAgentListener" parent="GObject.Object"
                   abstract="1" glib:type-name="PolkitAgentListener" glib:get-type="polkit_agent_listener_get_type">
                   <function name="unregister" c:identifier="polkit_agent_listener_unregister">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       <parameter name="registration_handle" transfer-ownership="none" nullable="1" allow-none="1">
                         <type name="gpointer" c:type="gpointer"/>
                       </parameter>
                     </parameters>
                   </function>
                   ${register("register", "polkit_agent_listener_register")}
                   ${register("register_with_options", "polkit_agent_listener_register_with_options")}
                 </class>
               </namespace>
             </repository>`,
        );

        const libraries = ["PolkitAgent-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import * as PolkitAgent from "@gtkx/gi/polkitagent";
            import type { OpaquePointer } from "@gtkx/runtime";
            declare const listener: PolkitAgent.Listener;
            declare const clock: OpaquePointer<"Gst.ClockID">;
            const handles: (PolkitAgent.RegistrationHandle | null)[] = [
                listener.register("/org/gtkx/Agent"),
                listener.registerWithOptions("/org/gtkx/Agent"),
                listener.register(null),
                listener.registerWithOptions(null),
            ];
            for (const handle of handles) {
                if (handle !== null) PolkitAgent.Listener.unregister(handle);
            }
            // @ts-expect-error a registration handle is not an address
            PolkitAgent.Listener.unregister(0x1234n);
            // @ts-expect-error unregistering reads through the handle
            PolkitAgent.Listener.unregister(null);
            // @ts-expect-error a handle another library names is not a registration handle
            PolkitAgent.Listener.unregister(clock);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("PolkitAgent.RegistrationHandle")).toMatchObject({ outcome: "page" });
    });

    it("types a constructor whose library documents a NULL result as nullable", async () => {
        using directory = createProject();

        const constructor = (name: string, identifier: string) => `
            <constructor name="${name}" c:identifier="${identifier}">
              <return-value transfer-ownership="full"><type name="Client" c:type="UpClient*"/></return-value>
            </constructor>`;

        writeFileSync(
            join(directory.path, "UPowerGlib-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="UPowerGlib" version="1.0" shared-library="libupower-glib.so.3"
                 c:identifier-prefixes="Up" c:symbol-prefixes="up">
                 <class name="Client" c:symbol-prefix="client" c:type="UpClient" parent="GObject.Object"
                   glib:type-name="UpClient" glib:get-type="up_client_get_type">
                   ${constructor("new", "up_client_new")}${constructor("new_full", "up_client_new_full")}
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["UPowerGlib-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import * as UPowerGlib from "@gtkx/gi/upowerglib";
            export const unreachable: null extends ReturnType<typeof UPowerGlib.Client.new> ? true : false = true;
            export const always: UPowerGlib.Client = UPowerGlib.Client.newFull();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("keeps null out of the setters, properties and props whose library refuses it", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import { GApplication, GSimpleAction } from "@gtkx/jsx/gio";
            import { createElement } from "react";
            declare const app: Gio.Application;
            declare const action: Gio.SimpleAction;
            declare const notification: Gio.Notification;
            notification.setBody("Saved");
            app.version = "1.0";
            app.applicationId = null;
            export const kept = [
                new Gio.Application({ version: "1.0", applicationId: null }),
                new Gio.SimpleAction({ name: "save", state: null }),
                createElement(GApplication, { version: "1.0", applicationId: null }),
            ];
            // @ts-expect-error GIO refuses a null notification body
            notification.setBody(null);
            // @ts-expect-error GIO refuses a null application version
            app.version = null;
            // @ts-expect-error GIO refuses a null application version
            export const constructed = new Gio.Application({ version: null });
            // @ts-expect-error GIO refuses a null application version
            export const rendered = createElement(GApplication, { version: null });
            // @ts-expect-error GIO refuses a null state once the action is constructed
            action.state = null;
            // @ts-expect-error GIO refuses a null state once the action is constructed
            export const stateless = createElement(GSimpleAction, { name: "save", state: null });`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("keeps a count that sizes a pointer array read-only", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Pango-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { OutputMessage } from "@gtkx/gi/gio";
            import { ValueArray } from "@gtkx/gi/gobject";
            import { GlyphString } from "@gtkx/gi/pango";
            const glyphs = new GlyphString();
            glyphs.setSize(3);
            const stale = (message: OutputMessage, values: ValueArray) => {
                // @ts-expect-error the glyph count sizes the glyph array
                glyphs.numGlyphs = 64;
                // @ts-expect-error the vector count sizes the vector array
                message.numVectors = 64;
                // @ts-expect-error the value count sizes the value array
                values.nValues = 64;
            };
            console.log(JSON.stringify({
                numGlyphs: glyphs.numGlyphs,
                glyphs: glyphs.glyphs.length,
                setter: Object.getOwnPropertyDescriptor(GlyphString.prototype, "numGlyphs")?.set === undefined,
                stale: typeof stale,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ numGlyphs: 3, glyphs: 3, setter: true, stale: "function" });
    });

    it("reads an array of values a record points to with the count it stores, such as a signal's parameter types", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            Gio.ListStore.new(GObject.Object);
            const changed = GObject.signalQuery(GObject.signalLookup("items-changed", Gio.ListStore));
            const notify = GObject.signalQuery(GObject.signalLookup("notify", GObject.Object));
            const paramTypes: GObject.Type[] = changed.paramTypes;
            const assign = () => {
                // @ts-expect-error the parameter types are read-only
                changed.paramTypes = paramTypes;
            };
            console.log(JSON.stringify({
                nParams: changed.nParams,
                paramTypes: paramTypes.map((type) => GObject.typeName(type)),
                notify: notify.paramTypes.map((type) => GObject.typeName(type)),
                setter: Object.getOwnPropertyDescriptor(GObject.SignalQuery.prototype, "paramTypes")?.set === undefined,
                assign: typeof assign,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            nParams: 3,
            paramTypes: ["guint", "guint", "guint"],
            notify: ["GParam"],
            setter: true,
            assign: "function",
        });
    });

    it("passes no length that JavaScript reads from an array to any call", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Adw-1"], girPath: resolveGirPath(undefined, directory.path), gi });
        expect(lengthPassingSymbols(gi.storeDir)).toEqual([]);
    });

    it("sizes each PIN of an asynchronous Gck PIN change by its own length", async () => {
        using directory = createProject();

        const self = `<instance-parameter name="self" transfer-ownership="none">
                <type name="Session" c:type="GckSession*"/>
              </instance-parameter>`;

        const pin = (name: string, length: number) => `
              <parameter name="${name}" transfer-ownership="none" nullable="1" allow-none="1">
                <array length="${String(length)}" zero-terminated="0" c:type="const guchar*">
                  <type name="guint8" c:type="guchar"/>
                </array>
              </parameter>
              <parameter name="n_${name}" transfer-ownership="none"><type name="gsize" c:type="gsize"/></parameter>`;

        const cancellable = `<parameter name="cancellable" transfer-ownership="none" nullable="1" allow-none="1">
                <type name="Gio.Cancellable" c:type="GCancellable*"/>
              </parameter>`;

        writeFileSync(
            join(directory.path, "Gck-2.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <include name="Gio" version="2.0"/>
               <namespace name="Gck" version="2" shared-library="libgck-2.so.2" c:identifier-prefixes="Gck"
                 c:symbol-prefixes="gck">
                 <class name="Session" c:symbol-prefix="session" c:type="GckSession" parent="GObject.Object"
                   glib:type-name="GckSession" glib:get-type="gck_session_get_type">
                   <method name="set_pin" c:identifier="gck_session_set_pin" throws="1" glib:async-func="set_pin_async">
                     <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                     <parameters>${self}${pin("old_pin", 1)}${pin("new_pin", 3)}${cancellable}</parameters>
                   </method>
                   <method name="set_pin_async" c:identifier="gck_session_set_pin_async"
                     glib:finish-func="set_pin_finish" glib:sync-func="set_pin">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       ${self}${pin("old_pin", 3)}${pin("new_pin", 3)}${cancellable}
                       <parameter name="callback" transfer-ownership="none" nullable="1" allow-none="1" scope="async"
                         closure="6"><type name="Gio.AsyncReadyCallback" c:type="GAsyncReadyCallback"/></parameter>
                       <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1">
                         <type name="gpointer" c:type="gpointer"/>
                       </parameter>
                     </parameters>
                   </method>
                   <method name="set_pin_finish" c:identifier="gck_session_set_pin_finish" throws="1">
                     <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                     <parameters>
                       ${self}
                       <parameter name="result" transfer-ownership="none">
                         <type name="Gio.AsyncResult" c:type="GAsyncResult*"/>
                       </parameter>
                     </parameters>
                   </method>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gck-2"], girPath: resolveGirPath([directory.path], directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import type { Session } from "@gtkx/gi/gck";
                const oldPin = new Uint8Array([1, 2, 3, 4]);
                const newPin = new Uint8Array([5, 6, 7, 8, 9, 0]);
                export const change = (session: Session): [boolean, Promise<boolean>] => [
                    session.setPin(oldPin, newPin, null),
                    session.setPinAsync(oldPin, newPin),
                ];`,
            ),
        ).toEqual([]);

        expect(lengthPassingSymbols(gi.storeDir)).toEqual([]);
    });

    it("throws before the call when arrays that share one count differ in length", async () => {
        using directory = createProject();

        const byteArray = `<array length="2" zero-terminated="0" c:type="const void*">
                <type name="guint8" c:type="guint8"/>
              </array>`;

        const size = `<parameter name="size" transfer-ownership="none"><type name="gsize" c:type="size_t"/></parameter>`;

        writeFileSync(
            join(directory.path, "Shared-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <namespace name="Shared" version="1.0" shared-library="libc.so.6" c:identifier-prefixes="Shared"
                 c:symbol-prefixes="shared">
                 <function name="compare" c:identifier="memcmp">
                   <return-value transfer-ownership="none"><type name="gint" c:type="int"/></return-value>
                   <parameters>
                     <parameter name="first" transfer-ownership="none">${byteArray}</parameter>
                     <parameter name="second" transfer-ownership="none">${byteArray}</parameter>
                     ${size}
                   </parameters>
                 </function>
                 <function name="copy" c:identifier="memcpy">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="destination" direction="out" caller-allocates="1" transfer-ownership="none">
                       ${byteArray}
                     </parameter>
                     <parameter name="source" transfer-ownership="none">${byteArray}</parameter>
                     ${size}
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Shared-1.0", "GstAudio-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
        });

        const consumer = `import { SpawnFlags, spawnAsyncWithPipesAndFds } from "@gtkx/gi/glib";
            import { Element, ElementFactory, init } from "@gtkx/gi/gst";
            import * as GstAudio from "@gtkx/gi/gstaudio";
            import { compare, copy } from "@gtkx/gi/shared";
            init([]);
            const isRangeError = (call: () => unknown): boolean => {
                try {
                    call();
                    return false;
                } catch (error) {
                    return error instanceof RangeError;
                }
            };
            const make = (names: string[] | null, values: string[] | null): Element | null =>
                ElementFactory.makeWithProperties("fakesrc", names, values);
            const spawn = (sourceFds: number[] | null, targetFds: number[] | null): boolean =>
                spawnAsyncWithPipesAndFds(null, ["true"], null, SpawnFlags.SEARCH_PATH, null, -1, -1, -1, sourceFds, targetFds)[0];
            const claiming = (values: number[], claimed: number): Uint8Array => {
                const backing = new Uint8Array(claimed).fill(9);
                backing.set(values);
                return Object.defineProperty(backing.subarray(0, values.length), "length", { value: claimed });
            };
            console.log(JSON.stringify({
                compared: [compare([1, 2, 3], [1, 2, 3]), Math.sign(compare(new Uint8Array([1, 2, 4]), [1, 2, 3]))],
                copied: Array.from(copy([7, 8, 9])),
                copiedClaiming: Array.from(copy(claiming([7, 8, 9], 64))),
                made: [make(["name"], ["named"])?.getName(), make(null, null) instanceof Element, make([], null) instanceof Element],
                spawned: [spawn([1], [10]), spawn(null, null), spawn([], null)],
                dsdConvert: "dsdConvert" in GstAudio,
                rejected: [
                    isRangeError(() => compare([1, 2], [1, 2, 3])),
                    isRangeError(() => compare([1, 2, 3], [1, 2])),
                    isRangeError(() => make(["name", "name"], ["named"])),
                    isRangeError(() => make(null, ["named"])),
                    isRangeError(() => spawn([1, 2], [10])),
                    isRangeError(() => spawn(null, [10])),
                    isRangeError(() => compare(new Uint8Array([1, 2, 3]), claiming([1, 2], 3))),
                    isRangeError(() => compare(claiming([1, 2], 3), new Uint8Array([1, 2, 3]))),
                ],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            compared: [0, 1],
            copied: [7, 8, 9],
            copiedClaiming: [7, 8, 9],
            made: ["named", true, true],
            spawned: [true, true, true],
            dsdConvert: false,
            rejected: [true, true, true, true, true, true, true, true],
        });
    });

    it("refuses a string length that runs past the string it measures", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { String as GString, UriParamsFlags, uriParseParams, utf8Substring } from "@gtkx/gi/glib";
            const isRangeError = (call: () => unknown): boolean => {
                try {
                    call();
                    return false;
                } catch (error) {
                    return error instanceof RangeError;
                }
            };
            const appended = (value: string, length: number): string | null =>
                GString.new("").appendLen(value, length).str;
            console.log(JSON.stringify({
                appended: [appended("abc", 2), appended("abc", -1), appended("abc", -5), appended("é", 2)],
                substring: [utf8Substring("héllo", 1, 3), utf8Substring("héllo", 0, -1)],
                rejected: [
                    isRangeError(() => appended("a", 63)),
                    isRangeError(() => appended("é", 3)),
                    isRangeError(() => uriParseParams("a=1", -2, "&", UriParamsFlags.NONE)),
                    isRangeError(() => utf8Substring("hé", 0, 3)),
                ],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            appended: ["ab", "abc", "abc", "é"],
            substring: ["él", "héllo"],
            rejected: [true, true, true, true],
        });
    });

    it("emits signals without the count of arrays under the flag, which emission takes from the arrays", async () => {
        using directory = createProject();

        const bytes = (name: string, attributes = "") => `
              <parameter name="${name}" transfer-ownership="none"${attributes}>
                <array length="2" zero-terminated="0" c:type="gpointer"><type name="guint8" c:type="guint8"/></array>
              </parameter>`;

        writeFileSync(
            join(directory.path, "Pairs-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Pairs" version="1.0" shared-library="libpairs.so" c:identifier-prefixes="Pairs"
                 c:symbol-prefixes="pairs">
                 <class name="Probe" c:type="PairsProbe" parent="GObject.Object" glib:type-name="PairsProbe"
                   glib:get-type="pairs_probe_get_type">
                   <glib:signal name="matched" when="last">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       ${bytes("first")}${bytes("second", ' nullable="1" allow-none="1"')}
                       <parameter name="count" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter>
                     </parameters>
                   </glib:signal>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Pairs-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
            future: { v3SignalHandlerArguments: true },
        });

        expect(sourceDiagnostics(gi.storeDir)).toEqual([]);

        const consumer = `import type { Probe } from "@gtkx/gi/pairs";
            export const emit = (probe: Probe) => {
                probe.emit("matched", [1, 2], new Uint8Array([3, 4]));
                probe.emit("matched", [], null);
                // @ts-expect-error the emission takes no count
                probe.emit("matched", [1, 2], [3, 4], 2);
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        expect(valuelessEmissionArguments(gi.storeDir)).toEqual(['"matched":2']);
    });

    it("rejects a namespace that lacks a callback type whose skipped calls run a C function", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Gst-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0">
               <namespace name="Gst" version="1.0" shared-library="libgstreamer-1.0.so.0" c:prefix="Gst"/>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await expect(
            runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi }),
        ).rejects.toThrow();
    });

    it("passes buffers and messages through GStreamer callbacks skipped while the main thread blocks", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Gst-1.0", "GstBase-1.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            import * as GstBase from "@gtkx/gi/gstbase";
            Gst.init([]);
            const pipeline = Gst.parseLaunch("fakesrc num-buffers=5 name=src ! fakesink name=sink sync=false");
            if (!(pipeline instanceof Gst.Pipeline)) throw new TypeError("not a pipeline");
            const sink = pipeline.getByName("sink");
            if (!(sink instanceof GstBase.BaseSink)) throw new TypeError("not a sink");
            const bus = pipeline.getBus();
            pipeline.getByName("src")?.getStaticPad("src")?.addProbe(Gst.PadProbeType.BUFFER, () => Gst.PadProbeReturn.OK);
            bus.setSyncHandler(() => Gst.BusSyncReply.PASS);
            pipeline.setState(Gst.State.PLAYING);
            const eos = bus.timedPopFiltered(5_000_000_000n, Gst.MessageType.EOS);
            const [, rendered] = sink.getStats().getUint64("rendered");
            pipeline.setState(Gst.State.NULL);
            bus.setSyncHandler(null);
            console.log(JSON.stringify({ eos: eos !== null, rendered: Number(rendered) }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ eos: true, rendered: 5 });
    });

    it("runs a pad's default event function in place of a JavaScript one skipped while the main thread blocks", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GLib from "@gtkx/gi/glib";
            import * as Gst from "@gtkx/gi/gst";
            Gst.init([]);
            const pipeline = Gst.Pipeline.new(null);
            const source = Gst.ElementFactory.make("videotestsrc", null);
            if (source === null) throw new TypeError("no videotestsrc");
            source.setProperty("num-buffers", 5);
            pipeline.add(source);
            const sink = Gst.Pad.new("sink", Gst.PadDirection.SINK);
            sink.setChainFunctionFull(() => Gst.FlowReturn.OK);
            sink.setEventFunctionFull(() => true);
            sink.setActive(true);
            source.getStaticPad("src")?.link(sink);
            pipeline.setState(Gst.State.PLAYING);
            GLib.usleep(1_000_000);
            const error = pipeline.getBus().timedPopFiltered(0n, Gst.MessageType.ERROR);
            pipeline.setState(Gst.State.NULL);
            console.log(JSON.stringify({ error: error?.parseError()[0].message ?? null }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ error: null });
    });

    it("runs the callback a streaming thread waits for before a GStreamer call that waits for that thread", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            type Streaming = { pipeline: Gst.Pipeline; pad: Gst.Pad; source: Gst.Pad };
            Gst.init([]);
            const deadline = Date.now() + 15_000;
            const flush = Gst.SeekFlags.FLUSH;
            const calls: Record<string, (streaming: Streaming) => unknown> = {
                setState: ({ pipeline }) => pipeline.setState(Gst.State.NULL),
                seek: ({ pipeline }) =>
                    pipeline.seek(1, Gst.Format.TIME, flush, Gst.SeekType.SET, 0, Gst.SeekType.NONE, 0),
                seekSimple: ({ pipeline }) => pipeline.seekSimple(Gst.Format.TIME, flush, 0),
                sendEvent: ({ pipeline }) => pipeline.sendEvent(Gst.Event.newFlushStart()),
                setActive: ({ pad }) => pad.setActive(false),
                padSendEvent: ({ pad }) => pad.sendEvent(Gst.Event.newEos()),
                pushEvent: ({ source }) => source.pushEvent(Gst.Event.newEos()),
                pauseTask: ({ source }) => source.pauseTask(),
                stopTask: ({ source }) => source.stopTask(),
            };
            const start = (): Streaming => {
                const pipeline = Gst.parseLaunch("videotestsrc ! fakesink name=sink sync=false");
                if (!(pipeline instanceof Gst.Pipeline)) throw new TypeError("not a pipeline");
                const pad = pipeline.getByName("sink")?.getStaticPad("sink");
                const source = pad?.getPeer();
                if (!pad || !source) throw new TypeError("no linked pads");
                return { pipeline, pad, source };
            };
            const runsCallback = (call: (streaming: Streaming) => unknown): boolean => {
                let hasRun = false;
                while (!hasRun && Date.now() < deadline) {
                    const streaming = start();
                    let runs = 0;
                    const probe = streaming.pad.addProbe(Gst.PadProbeType.BUFFER, () => {
                        runs++;
                        return Gst.PadProbeReturn.OK;
                    });
                    streaming.pipeline.setState(Gst.State.PLAYING);
                    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
                    streaming.pad.removeProbe(probe);
                    call(streaming);
                    hasRun = runs > 0;
                    streaming.pipeline.setState(Gst.State.NULL);
                }
                return hasRun;
            };
            const blocked = Object.keys(calls).filter((name) => !runsCallback(calls[name] ?? (() => undefined)));
            console.log(JSON.stringify({ blocked }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 30_000,
        });

        expect(JSON.parse(output)).toEqual({ blocked: [] });
    });

    it("lends a Gst.Buffer to a virtual method without a reference, so its element can still resize it", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstTag-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            import * as GstTag from "@gtkx/gi/gsttag";
            import { registerClass } from "@gtkx/runtime";
            Gst.init([]);
            const refcounts: number[] = [];
            const parsedSizes: number[] = [];
            const kept: Gst.Buffer[] = [];
            type Parsed = [GstTag.TagDemuxResult, number, Gst.TagList | null];
            const Demux = registerClass(
                class extends GstTag.TagDemux {
                    protected override vfuncIdentifyTag(buffer: Gst.Buffer, startTag: boolean): [boolean, number] {
                        refcounts.push(buffer.miniObject.refcount);
                        kept.push(buffer);
                        return [startTag, 8];
                    }
                    protected override vfuncParseTag(buffer: Gst.Buffer, _startTag: boolean, tagSize: number): Parsed {
                        refcounts.push(buffer.miniObject.refcount);
                        parsedSizes.push(Number(buffer.getSize()));
                        return [GstTag.TagDemuxResult.OK, tagSize, Gst.TagList.newEmpty()];
                    }
                },
                {
                    typeName: "GtkxLentBufferDemux",
                    classInit: (klass) => {
                        Gst.ElementClass.prototype.setMetadata.call(klass, "Lent", "Codec/Demuxer/Metadata", "Lent", "GTKX");
                        for (const [name, direction, presence] of [
                            ["sink", Gst.PadDirection.SINK, Gst.PadPresence.ALWAYS],
                            ["src", Gst.PadDirection.SRC, Gst.PadPresence.SOMETIMES],
                        ] as const) {
                            const template = Gst.PadTemplate.new(name, direction, presence, Gst.Caps.newAny());
                            if (template !== null) Gst.ElementClass.prototype.addPadTemplate.call(klass, template);
                        }
                    },
                },
            );
            Gst.Element.register(null, "gtkxlentbufferdemux", Gst.Rank.NONE, Demux);
            const pipeline = Gst.parseLaunch("filesrc location=tagged.bin ! queue ! gtkxlentbufferdemux ! fakesink");
            pipeline.setState(Gst.State.PLAYING);
            const poll = setInterval(() => {
                if (parsedSizes.length === 0) return;
                clearInterval(poll);
                pipeline.setState(Gst.State.NULL);
                const keptReads = kept.map((buffer) => {
                    try {
                        return Number(buffer.getSize());
                    } catch {
                        return "threw";
                    }
                });
                console.log(JSON.stringify({ refcounts, parsedSizes, keptReads }));
            }, 20);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        writeFileSync(join(directory.path, "tagged.bin"), new Uint8Array(64));

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ refcounts: [1, 1], parsedSizes: [8], keptReads: ["threw"] });
    });

    it("sets the class struct fields a C subclass sets in class_init, such as a tag demuxer's minimum start size", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstTag-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            import * as GstTag from "@gtkx/gi/gsttag";
            import { registerClass } from "@gtkx/runtime";
            Gst.init([]);
            const identified: number[] = [];
            let minStartSize = 0;
            const NoteDemux = registerClass(
                class extends GstTag.TagDemux {
                    protected override vfuncIdentifyTag(buffer: Gst.Buffer, startTag: boolean): [boolean, number] {
                        identified.push(Number(buffer.getSize()));
                        return [startTag, 8];
                    }
                    protected override vfuncParseTag(
                        _buffer: Gst.Buffer,
                        _startTag: boolean,
                        tagSize: number,
                    ): [GstTag.TagDemuxResult, number, Gst.TagList | null] {
                        return [GstTag.TagDemuxResult.OK, tagSize, Gst.TagList.newEmpty()];
                    }
                },
                {
                    typeName: "GtkxNoteDemux",
                    classInit: (klass) => {
                        klass.minStartSize = 8;
                        minStartSize = klass.minStartSize;
                        klass.setMetadata("Note", "Codec/Demuxer/Metadata", "Note", "GTKX");
                        for (const [name, direction, presence] of [
                            ["sink", Gst.PadDirection.SINK, Gst.PadPresence.ALWAYS],
                            ["src", Gst.PadDirection.SRC, Gst.PadPresence.SOMETIMES],
                        ] as const) {
                            const template = Gst.PadTemplate.new(name, direction, presence, Gst.Caps.newAny());
                            if (template !== null) klass.addPadTemplate(template);
                        }
                    },
                },
            );
            Gst.Element.register(null, "gtkxnotedemux", Gst.Rank.NONE, NoteDemux);
            const pipeline = Gst.parseLaunch("filesrc location=tagged.bin ! gtkxnotedemux ! fakesink");
            pipeline.setState(Gst.State.PAUSED);
            const started = Date.now();
            const poll = setInterval(() => {
                if (identified.length === 0 && Date.now() - started < 5000) return;
                clearInterval(poll);
                pipeline.setState(Gst.State.NULL);
                console.log(JSON.stringify({ minStartSize, identified }));
            }, 20);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        writeFileSync(join(directory.path, "tagged.bin"), new Uint8Array(64));

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ minStartSize: 8, identified: [64] });
    });

    it("types a GStreamer mini object without a ref method as a read-only view where a virtual method receives it", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstGL-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import * as GstGL from "@gtkx/gi/gstgl";
                import type { ReadonlyView } from "@gtkx/runtime";
                export const write = (
                    output: Parameters<GstGL.GLFilter["vfuncFilterTexture"]>[1],
                    memory: Parameters<GstGL.GLBaseMemoryAllocator["vfuncCreate"]>[0],
                ): number => {
                    // @ts-expect-error a mini object without a ref method is read-only in a virtual method
                    output.texId = 1;
                    // @ts-expect-error a mini object without a ref method is read-only in a virtual method
                    memory.mapCount = 1;
                    return output.texId + memory.mapCount;
                };
                export abstract class Filter extends GstGL.GLFilter {
                    protected override vfuncFilterTexture(
                        input: ReadonlyView<GstGL.GLMemory>,
                        output: ReadonlyView<GstGL.GLMemory>,
                    ): boolean {
                        return (
                            input.getTextureWidth() === output.texWidth &&
                            this.renderToTarget(input, output, () => true) &&
                            super.vfuncFilterTexture(input, output)
                        );
                    }
                }`,
            ),
        ).toEqual([]);
    });

    it("omits the GstGL uniform setters for arrays of vectors and the GstAudio ring buffer copies", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GstGL-1.0", "GstAudio-1.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const consumer = `import * as GstAudio from "@gtkx/gi/gstaudio";
            import * as GstGL from "@gtkx/gi/gstgl";
            type Absent<T, K extends string> = [K & keyof T] extends [never] ? true : false;
            type VectorSetters = \`setUniform\${2 | 3 | 4}\${"f" | "i"}v\`;
            export const absent: [
                Absent<GstGL.GLShader, VectorSetters>,
                Absent<GstAudio.AudioRingBuffer, "commit" | "read">,
                Absent<GstGL.GLShader, "setUniform1fv">,
                Absent<GstGL.GLShader, "setUniform4f">,
            ] = [true, true, false, false];`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const audio = readFileSync(join(gi.storeDir, "gstaudio", "gstaudio.js"), "utf8");
        expect(audio).not.toContain("vfuncCommit");
    });

    it("gives callbacks of every scope a reference to each GStreamer mini object they receive, so they can keep it", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            Gst.init([]);
            const read = (use: () => unknown): unknown => {
                try {
                    return use();
                } catch {
                    return "threw";
                }
            };
            const lists: { nTags(): number }[] = [];
            Gst.TagList.newFromString("taglist, title=kept")?.foreach((list) => {
                lists.push(list);
            });
            const promises: Gst.Promise[] = [];
            Gst.Promise.newWithChangeFunc((promise) => {
                promises.push(promise);
            }).reply(Gst.Structure.newEmpty("replied"));
            const bus = new Gst.Bus();
            const synced: Gst.Message[] = [];
            bus.setSyncHandler((_bus, message) => {
                synced.push(message);
                return Gst.BusSyncReply.PASS;
            });
            bus.post(Gst.Message.newApplication(null, Gst.Structure.newEmpty("posted")));
            bus.setSyncHandler(null);
            const watched: Gst.Message[] = [];
            bus.addWatch(0, (_bus, message) => {
                watched.push(message);
                return false;
            });
            const pipeline = Gst.parseLaunch("fakesrc num-buffers=3 sizetype=fixed sizemax=8 name=src ! fakesink sync=false");
            if (!(pipeline instanceof Gst.Bin)) throw new TypeError("not a bin");
            const probed: (Gst.Buffer | null)[] = [];
            pipeline.getByName("src")?.getStaticPad("src")?.addProbe(Gst.PadProbeType.BUFFER, (_pad, info) => {
                probed.push(info.getBuffer());
                return Gst.PadProbeReturn.OK;
            });
            pipeline.setState(Gst.State.PLAYING);
            const poll = setInterval(() => {
                if (watched.length === 0 || probed.length < 3) return;
                clearInterval(poll);
                pipeline.setState(Gst.State.NULL);
                console.log(
                    JSON.stringify({
                        lists: lists.map((list) => read(() => list.nTags())),
                        promises: promises.map((promise) => read(() => promise.getReply()?.getName())),
                        synced: synced.map((message) => read(() => message.getStructure()?.getName())),
                        watched: watched.map((message) => read(() => message.getStructure()?.getName())),
                        probed: probed.map((buffer) => read(() => Number(buffer?.getSize()))),
                    }),
                );
            }, 20);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            lists: [1],
            promises: ["replied"],
            synced: ["posted"],
            watched: ["posted"],
            probed: [8, 8, 8],
        });
    });

    it("gives signal handlers, declared or not, a reference to each GStreamer mini object they receive, so they can keep it", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GObject from "@gtkx/gi/gobject";
            import * as Gst from "@gtkx/gi/gst";
            Gst.init([]);
            const read = (use: () => unknown): unknown => {
                try {
                    return use();
                } catch {
                    return "threw";
                }
            };
            const bus = new Gst.Bus();
            const synced: Gst.Message[] = [];
            bus.enableSyncMessageEmission();
            bus.connect("sync-message", (message) => {
                synced.push(message);
            });
            const awaited: unknown[] = [];
            bus.addSignalWatch();
            bus.connect("message", async (message) => {
                await Promise.resolve();
                awaited.push(read(() => message.getStructure()?.getName()));
            });
            bus.post(Gst.Message.newApplication(null, Gst.Structure.newEmpty("posted")));
            const pipeline = Gst.parseLaunch(
                "fakesrc num-buffers=3 sizetype=fixed sizemax=8 ! identity name=identity signal-handoffs=true ! fakesink sync=false",
            );
            if (!(pipeline instanceof Gst.Bin)) throw new TypeError("not a bin");
            const identity = pipeline.getByName("identity");
            if (identity === null) throw new TypeError("no identity");
            const refcounts: number[] = [];
            const handedOff: Gst.Buffer[] = [];
            identity.connect(GObject.undeclared("handoff"), (buffer: unknown) => {
                if (!(buffer instanceof Gst.Buffer)) throw new TypeError("not a buffer");
                refcounts.push(buffer.miniObject.refcount);
                handedOff.push(buffer);
            });
            pipeline.setState(Gst.State.PLAYING);
            const poll = setInterval(() => {
                if (awaited.length === 0 || handedOff.length < 3) return;
                clearInterval(poll);
                pipeline.setState(Gst.State.NULL);
                console.log(
                    JSON.stringify({
                        synced: synced.map((message) => read(() => message.getStructure()?.getName())),
                        awaited,
                        refcounts,
                        handedOff: handedOff.map((buffer) => read(() => Number(buffer.getSize()))),
                    }),
                );
            }, 20);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            synced: ["posted"],
            awaited: ["posted"],
            refcounts: [2, 2, 2],
            handedOff: [8, 8, 8],
        });
    });

    it("keeps a GStreamer mini object a callback keeps alive until its wrapper is collected, then releases it", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            import { getHandle, t } from "@gtkx/runtime/internal";
            Gst.init([]);
            const collectGarbage = (globalThis as { gc?: () => void }).gc;
            const weakRef = t.fn("libgstreamer-1.0.so.0", "gst_mini_object_weak_ref", {
                args: [
                    { type: t.buffer },
                    { type: t.callback([t.buffer, t.buffer], t.void, { scope: "async", hasUserData: true, userDataIndex: 0 }) },
                ],
                returns: t.void,
            });
            const bus = new Gst.Bus();
            let finalized = 0;
            let kept: Gst.Message[] = [];
            bus.setSyncHandler((_bus, message) => {
                weakRef(getHandle(message), () => {
                    finalized += 1;
                });
                kept.push(message);
                return Gst.BusSyncReply.PASS;
            });
            for (let index = 0; index < 4; index += 1) {
                bus.post(Gst.Message.newApplication(null, Gst.Structure.newEmpty("kept")));
            }
            bus.setFlushing(true);
            let finalizedWhileKept = -1;
            let rounds = 0;
            const collect = setInterval(() => {
                collectGarbage?.();
                rounds += 1;
                if (rounds === 20) {
                    finalizedWhileKept = finalized;
                    kept = [];
                }
                if (rounds <= 20 || (finalized < 4 && rounds < 150)) return;
                clearInterval(collect);
                console.log(JSON.stringify({ finalizedWhileKept, finalized }));
            }, 20);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["--expose-gc", "consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ finalizedWhileKept: 0, finalized: 4 });
    });

    it("lends Buffer.foreachMeta each meta its buffer keeps, and refuses another meta in its place", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            Gst.init([]);
            const reference = Gst.Caps.fromString("timestamp/x-example");
            if (reference === null) throw new Error("caps did not parse");
            const api = Gst.referenceTimestampMetaApiGetType();
            const tagged = (): Gst.Buffer => {
                const buffer = Gst.Buffer.newWrapped([0]);
                buffer.addReferenceTimestampMeta(reference, Gst.SECOND, 0n);
                buffer.addReferenceTimestampMeta(reference, 2n * Gst.SECOND, 0n);
                return buffer;
            };
            const read = (use: () => unknown): unknown => {
                try {
                    return use();
                } catch {
                    return "threw";
                }
            };
            const buffer = tagged();
            const walk = (): unknown[] => {
                const metas: unknown[] = [];
                buffer.foreachMeta((_buffer, meta) => {
                    metas.push(meta ? [Number(meta.getSeqnum()), meta.info?.api === api] : null);
                    return [true, meta ?? null];
                });
                return metas;
            };
            const walked = walk();
            let kept: Gst.Meta | null = null;
            buffer.foreachMeta((_buffer, meta) => {
                kept = meta ?? null;
                return [false, meta ?? null];
            });
            const other = tagged().getMeta(api);
            console.log(
                JSON.stringify({
                    walked,
                    keptRead: read(() => kept?.getSeqnum()),
                    otherWriteBack: read(() => buffer.foreachMeta(() => [true, other])),
                    keptWriteBack: read(() => buffer.foreachMeta(() => [true, kept])),
                    walkedAgain: walk(),
                }),
            );`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            walked: [
                [0, true],
                [1, true],
            ],
            keptRead: "threw",
            otherWriteBack: "threw",
            keptWriteBack: "threw",
            walkedAgain: [
                [0, true],
                [1, true],
            ],
        });
    });

    it("lets a Buffer.foreachMeta callback remove metas, borrowing the buffer it walks until it returns", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Gst from "@gtkx/gi/gst";
            Gst.init([]);
            const reference = Gst.Caps.fromString("timestamp/x-example");
            if (reference === null) throw new Error("caps did not parse");
            const api = Gst.referenceTimestampMetaApiGetType();
            const tagged = (): Gst.Buffer => {
                const buffer = Gst.Buffer.newWrapped([0]);
                buffer.addReferenceTimestampMeta(reference, Gst.SECOND, 0n);
                buffer.addReferenceTimestampMeta(reference, 2n * Gst.SECOND, 0n);
                return buffer;
            };
            const emptied = tagged();
            const refcounts: number[] = [];
            const emptiedResult = emptied.foreachMeta((walked) => {
                refcounts.push(walked.miniObject.refcount);
                return [true, null];
            });
            const trimmed = tagged();
            let visited = 0;
            trimmed.foreachMeta((_buffer, meta) => [true, visited++ === 0 ? null : (meta ?? null)]);
            const caller = tagged();
            let kept: Gst.Buffer | null = null;
            caller.foreachMeta((walked, meta) => {
                kept = walked;
                return [false, meta ?? null];
            });
            const read = (use: () => unknown): unknown => {
                try {
                    return use();
                } catch {
                    return "threw";
                }
            };
            console.log(
                JSON.stringify({
                    refcounts,
                    emptiedResult,
                    emptiedMetas: emptied.getNMeta(api),
                    trimmedMetas: trimmed.getNMeta(api),
                    trimmedTimestamp: String(trimmed.getReferenceTimestampMeta(reference)?.timestamp),
                    keptRead: read(() => kept?.getSize()),
                    callerSize: Number(caller.getSize()),
                    callerMetas: caller.getNMeta(api),
                }),
            );`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            env: { ...process.env, G_DEBUG: "fatal-criticals" },
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            refcounts: [1, 1],
            emptiedResult: true,
            emptiedMetas: 0,
            trimmedMetas: 1,
            trimmedTimestamp: "2000000000",
            keptRead: "threw",
            callerSize: 1,
            callerMetas: 2,
        });
    });

    it("builds GStreamer values through the GTypes and helpers of types without instances", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as GObject from "@gtkx/gi/gobject";
            import * as Gst from "@gtkx/gi/gst";
            import { getClassType, typeIsA } from "@gtkx/runtime";
            Gst.init([]);
            const list = new GObject.Value();
            list.init(Gst.ValueList);
            Gst.ValueList.appendValue(list, 1);
            Gst.ValueList.appendValue(list, 2);
            const fraction = new GObject.Value();
            fraction.init(Gst.Fraction);
            Gst.valueSetFraction(fraction, 3, 4);
            const structure = Gst.Structure.newEmpty("probe");
            structure.setValue("list", list);
            structure.setValue("fraction", fraction);
            // @ts-expect-error a fraction cannot be constructed
            void (() => new Gst.Fraction());
            console.log(JSON.stringify({
                size: Gst.ValueList.getSize(list),
                entries: [Gst.ValueList.getValue(list, 0), Gst.ValueList.getValue(list, 1)],
                fraction: [Gst.valueGetFractionNumerator(fraction), Gst.valueGetFractionDenominator(fraction)],
                read: [structure.getValue("list"), structure.getValue("fraction")],
                flagSet: typeIsA(Gst.FlagSet.register(Gst.SeekFlags), getClassType(Gst.FlagSet)),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            size: 2,
            entries: [1, 2],
            fraction: [3, 4],
            read: ["{ 1, 2 }", "3/4"],
            flagSet: true,
        });
    });

    it.each([
        {
            mode: "the length of an array and the GValue itself, and emits none that takes a length, by default",
            v3SignalHandlerArguments: false,
            handlers: `app.connect("open", (files: File[], nFiles: number, hint: string) => files.length === nFiles && hint !== "");
            // @ts-expect-error the handler receives the length of the files
            app.connect("open", (files: File[], hint: string) => files.length > 0 && hint !== "");
            export const accept = (target: DropTarget) => target.connect("drop", (value: Value) => value.getObject() !== null);
            export const reopen = (files: File[]) => {
                // @ts-expect-error a caller-supplied length could disagree with the files
                app.emit("open", files, files.length, "edit");
            };`,
            received: [[["/tmp/notes.txt"], 1, "view"]],
        },
        {
            mode: "arrays without their lengths and the values GValues hold when unpacked, and emits them alike",
            v3SignalHandlerArguments: true,
            handlers: `app.connect("open", (files: File[], hint: string) => files.length > 0 && hint !== "");
            // @ts-expect-error the handler receives no length
            app.connect("open", (files: File[], nFiles: number, hint: string) => files.length === nFiles && hint !== "");
            export const accept = (target: DropTarget) => {
                target.connect("drop", (value: unknown) => value !== null);
                // @ts-expect-error the handler receives what the value holds
                target.connect("drop", (value: Value) => value.getObject() !== null);
            };
            export const reopen = (files: File[]) => {
                // @ts-expect-error the emission takes no length
                app.emit("open", files, files.length, "edit");
            };
            app.emit("open", [File.newForPath("/tmp/todo.txt"), File.newForPath("/tmp/done.txt")], "edit");`,
            received: [
                [["/tmp/todo.txt", "/tmp/done.txt"], "edit"],
                [["/tmp/notes.txt"], "view"],
            ],
        },
    ])("types and passes signal handlers $mode", async ({ v3SignalHandlerArguments, handlers, received }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath, gi, future: { v3SignalHandlerArguments } });

        const consumer = `import { Application, ApplicationFlags, File } from "@gtkx/gi/gio";
            import type { Value } from "@gtkx/gi/gobject";
            import type { DropTarget } from "@gtkx/gi/gtk";
            const app = new Application({
                applicationId: "org.gtkx.Viewer",
                flags: ApplicationFlags.HANDLES_OPEN | ApplicationFlags.NON_UNIQUE,
            });
            const received: unknown[][] = [];
            app.connect("open", (...args: unknown[]) => {
                received.push(args);
            });
            ${handlers}
            app.register(null);
            app.open([File.newForPath("/tmp/notes.txt")], "view");
            console.log(JSON.stringify(received.map(([files, ...rest]) => [(files as File[]).map((file) => file.getPath()), ...rest])));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual(received);
    });

    it.each([
        {
            mode: "to the inherited method by default",
            v3InterfaceMethodPrecedence: false,
            calls: `const value = new Value();
            value.init(typeFromName("gchararray"));
            bin.getProperty("name", value);
            // @ts-expect-error Gst.Bin keeps the getProperty of GObject.Object
            export const proxy: ChildProxy = bin;
            // @ts-expect-error the prototype of Gst.ChildProxy has only its own methods
            void ChildProxy.prototype.notify;
            const size = ChildProxy.prototype.getProperty.call(bin, "inner::max-size-buffers");
            console.log(JSON.stringify([value.getString(), size]));`,
            printed: ["outer", 200],
        },
        {
            mode: "to the interface under future.v3InterfaceMethodPrecedence",
            v3InterfaceMethodPrecedence: true,
            calls: `const proxy: ChildProxy = bin;
            bin.setProperty("inner::max-size-buffers", 7);
            // @ts-expect-error the getProperty of Gst.ChildProxy takes only the name
            bin.getProperty("name", new Value());
            console.log(JSON.stringify([proxy.getProperty("inner::max-size-buffers"), bin.getProperty("name")]));`,
            printed: [7, "outer"],
        },
    ])("resolves clashing interface methods $mode", async ({ v3InterfaceMethodPrecedence, calls, printed }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath, gi, future: { v3InterfaceMethodPrecedence } });

        const consumer = `import { typeFromName, Value } from "@gtkx/gi/gobject";
            import { Bin, ChildProxy, ElementFactory, init } from "@gtkx/gi/gst";
            init();
            const bin = new Bin({ name: "outer" });
            const queue = ElementFactory.make("queue", "inner");
            if (queue === null) throw new Error("GStreamer has no queue element");
            bin.add(queue);
            ${calls}`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual(printed);
    });

    it.skipIf(/^1\.28\.[0-2]$/.test(gstreamerVersion))(
        "stops a Gst.DeviceMonitor while its providers start, and starts it again",
        async () => {
            using directory = createProject();
            const { gi } = resolveStore(directory.path);
            const girPath = resolveGirPath(undefined, directory.path);
            await runCodegen({ libraries: ["Gst-1.0"], girPath, gi });

            const consumer = `import { DeviceMonitor, DeviceProvider, init, Rank } from "@gtkx/gi/gst";
                import { registerClass } from "@gtkx/runtime";
                import { setTimeout as sleep } from "node:timers/promises";
                init();
                const calls: string[] = [];
                class Shelf extends DeviceProvider {
                    protected override vfuncStart(): boolean {
                        calls.push("start");
                        return true;
                    }
                    protected override vfuncStop(): void {
                        calls.push("stop");
                    }
                }
                const ShelfProvider = registerClass(Shelf, {
                    typeName: "GtkxShelfProvider",
                    classInit: (klass) => klass.setMetadata("Shelf", "Test/Shelf", "Finds nothing", "GTKX"),
                });
                DeviceProvider.register(null, "gtkxshelf", Rank.PRIMARY, ShelfProvider);
                const monitor = DeviceMonitor.new();
                monitor.addFilter("Test/Shelf", null);
                monitor.start();
                monitor.stop();
                monitor.start();
                while (calls.at(-1) !== "start") await sleep(10);
                monitor.stop();
                console.log(JSON.stringify(calls.slice(-2)));`;

            expect(diagnostics(directory.path, consumer, { types: ["node"] })).toEqual([]);

            const output = execFileSync(process.execPath, ["consumer.ts"], {
                cwd: directory.path,
                encoding: "utf8",
                stdio: "pipe",
                timeout: 20_000,
            });

            expect(JSON.parse(output)).toEqual(["start", "stop"]);
        },
    );

    it.skipIf(!resolveGirPath(undefined).some((path) => existsSync(join(path, "GES-1.0.gir"))))(
        "pauses a GES.Pipeline again after it stops or changes its mode",
        async () => {
            using directory = createProject();
            const { gi } = resolveStore(directory.path);
            const girPath = resolveGirPath(undefined, directory.path);
            await runCodegen({ libraries: ["GES-1.0"], girPath, gi });

            const consumer = `import { Asset, Pipeline, PipelineFlags, TestClip, Timeline, TrackType } from "@gtkx/gi/ges";
                import { ElementFactory, SECOND, State, StateChangeReturn } from "@gtkx/gi/gst";
                import { setTimeout as sleep } from "node:timers/promises";
                const stops: ((pipeline: Pipeline) => void)[] = [
                    (pipeline) => pipeline.setState(State.NULL),
                    (pipeline) => {
                        pipeline.setState(State.READY);
                        pipeline.setState(State.NULL);
                    },
                    (pipeline) => {
                        pipeline.setMode(PipelineFlags.VIDEO_PREVIEW);
                        pipeline.setMode(PipelineFlags.FULL_PREVIEW);
                    },
                    (pipeline) => {
                        pipeline.mode = PipelineFlags.VIDEO_PREVIEW;
                        pipeline.mode = PipelineFlags.FULL_PREVIEW;
                    },
                ];
                const clip = Asset.request(TestClip, null);
                if (clip === null) throw new Error("GES has no test clips");
                const results: boolean[] = [];
                for (const stop of stops) {
                    const timeline = Timeline.newAudioVideo();
                    timeline.appendLayer().addAsset(clip, 0n, 0n, SECOND, TrackType.UNKNOWN);
                    timeline.commit();
                    const pipeline = Pipeline.new();
                    pipeline.setTimeline(timeline);
                    pipeline.previewSetVideoSink(ElementFactory.make("fakesink", null));
                    pipeline.previewSetAudioSink(ElementFactory.make("fakesink", null));
                    pipeline.setState(State.PAUSED);
                    await sleep(5);
                    stop(pipeline);
                    pipeline.setState(State.PAUSED);
                    const [result] = pipeline.getState(3n * SECOND);
                    results.push(result === StateChangeReturn.SUCCESS && pipeline.mode === PipelineFlags.FULL_PREVIEW);
                    pipeline.setState(State.NULL);
                }
                console.log(JSON.stringify(results));`;

            expect(diagnostics(directory.path, consumer, { types: ["node"] })).toEqual([]);

            const output = execFileSync(process.execPath, ["consumer.ts"], {
                cwd: directory.path,
                encoding: "utf8",
                stdio: "pipe",
                timeout: 20_000,
            });

            expect(JSON.parse(output)).toEqual([true, true, true, true]);
        },
    );

    it("checks the names and values Gst.ChildProxy reads and writes, under future.v3InterfaceMethodPrecedence", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath, gi, future: { v3InterfaceMethodPrecedence: true } });

        const consumer = `import { getProperty, undeclared } from "@gtkx/gi/gobject";
            import { Bin, ElementFactory, init } from "@gtkx/gi/gst";
            import type { JsValue } from "@gtkx/runtime";
            init();
            const queue = ElementFactory.make("queue", "deep");
            const source = ElementFactory.make("filesrc", "source");
            if (queue === null || source === null) throw new Error("GStreamer has no core elements");
            const inner = new Bin({ name: "inner" });
            const outer = new Bin({ name: "outer" });
            inner.add(queue);
            outer.add(inner);
            outer.add(source);
            const size = () => getProperty(queue, undeclared("max-size-buffers"));
            const throwsAny = (run: () => void) => {
                try {
                    run();
                    return false;
                } catch {
                    return true;
                }
            };
            const refusesWrite = (name: string, value: JsValue) => throwsAny(() => outer.setProperty(name, value));
            const refusesRead = (name: string) => throwsAny(() => outer.getProperty(name));
            outer.setProperty("inner::deep::maxSizeBuffers", 7);
            const written = [size(), outer.getProperty("inner::deep::maxSizeBuffers")];
            outer.setProperty("messageForward", true);
            const forwarded = [getProperty(outer, "messageForward"), outer.getProperty("message-forward")];
            const locations = ["/tmp/song.ogg", null].map((location) => {
                outer.setProperty("source::location", location);
                return getProperty(source, undeclared("location"));
            });
            console.log(JSON.stringify({
                written,
                forwarded,
                locations,
                values: [
                    refusesWrite("inner::deep::max-size-buffers", -1),
                    refusesWrite("inner::deep::max-size-buffers", 1.5),
                    refusesWrite("inner::deep::max-size-buffers", "many"),
                    refusesWrite("message-forward", 42),
                ],
                names: [
                    refusesWrite("inner::deep::max-size-pigeons", 1),
                    refusesWrite("inner::shallow::max-size-buffers", 1),
                    refusesWrite("inner::deep::src::name", "sink"),
                    refusesRead("inner::deep::max-size-pigeons"),
                    refusesRead("inner::shallow::max-size-buffers"),
                ],
                kept: [size(), outer.getProperty("message-forward")],
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            written: [7, 7],
            forwarded: [true, true],
            locations: ["/tmp/song.ogg", null],
            values: [true, true, true, true],
            names: [true, true, true, true, true],
            kept: [7, true],
        });
    });

    it.each([
        { mode: "as empty arrays by default", v3NullArrayReturns: false, printed: [[], []] },
        { mode: "as null under future.v3NullArrayReturns", v3NullArrayReturns: true, printed: [null, null] },
    ])("returns nullable pointer arrays that C leaves NULL $mode", async ({ v3NullArrayReturns, printed }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi, future: { v3NullArrayReturns } });

        const consumer = `import { TlsCertificate } from "@gtkx/gi/gio";
            import { registerClass } from "@gtkx/runtime";
            class BareCertificateBase extends TlsCertificate {}
            const BareCertificate = registerClass(BareCertificateBase, { typeName: "ConsumerBareCertificate" });
            const certificate = new BareCertificate();
            console.log(JSON.stringify([certificate.getDnsNames(), certificate.getIpAddresses()]));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual(printed);
    });

    it.each([
        {
            mode: "as GIR annotates them by default",
            v3NullableGetters: false,
            reads: `dialog.getMessage() satisfies string;
                password.getDescription() satisfies string;
                // @ts-expect-error the property can hold NULL
                buffer.tagTable satisfies TextTagTable;
                // @ts-expect-error the property can hold NULL
                color.rgba satisfies RGBA;
                // @ts-expect-error the property can hold NULL
                stream.inputStream satisfies InputStream;
                // @ts-expect-error the property can hold NULL
                saver.encoding satisfies Encoding;
                // @ts-expect-error the property can hold NULL
                drag.device satisfies Device;
                // @ts-expect-error the property can hold NULL
                manager.objectPath satisfies string;
                // @ts-expect-error the property can hold NULL
                server.objectPath satisfies string;`,
        },
        {
            mode: "as their properties read under future.v3NullableGetters",
            v3NullableGetters: true,
            reads: `// @ts-expect-error a new dialog has no message
                dialog.getMessage() satisfies string;
                // @ts-expect-error a new password has no description
                password.getDescription() satisfies string;
                buffer.tagTable satisfies TextTagTable;
                color.rgba satisfies RGBA;
                stream.inputStream satisfies InputStream;
                saver.encoding satisfies Encoding;
                drag.device satisfies Device;
                manager.objectPath satisfies string;
                server.objectPath satisfies string;`,
        },
    ])("types property getters $mode", async ({ v3NullableGetters, reads }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Adw-1", "GtkSource-5"], girPath, gi, future: { v3NullableGetters } });

        const consumer = `import type { ApplicationWindow, Sidebar, SidebarSection, Window } from "@gtkx/gi/adw";
            import type { Device, Drag, RGBA } from "@gtkx/gi/gdk";
            import { type DBusObjectManagerClient, type DBusObjectManagerServer, type InputStream, type ListModel, type SimpleIOStream, TlsPassword } from "@gtkx/gi/gio";
            import type { AlertDialog, ColorDialogButton, Entry, EntryBuffer, FontDialogButton, SelectionModel, StringObject, Text, TextBuffer, TextTagTable, Widget } from "@gtkx/gi/gtk";
            import type { Encoding, FileSaver } from "@gtkx/gi/gtksource";
            import type { FontDescription } from "@gtkx/gi/pango";
            export const read = (
                dialog: AlertDialog,
                buffer: TextBuffer,
                password: TlsPassword,
                color: ColorDialogButton,
                font: FontDialogButton,
                stream: SimpleIOStream,
                saver: FileSaver,
                item: StringObject,
                sidebar: Sidebar,
                section: SidebarSection,
                window: Window,
                applicationWindow: ApplicationWindow,
                text: Text,
                entry: Entry,
                widget: Widget,
                drag: Drag,
                manager: DBusObjectManagerClient,
                server: DBusObjectManagerServer,
            ): void => {
                ${reads}
                dialog.message satisfies string | null;
                password.description satisfies string | null;
                buffer.getTagTable() satisfies TextTagTable;
                color.getRgba() satisfies RGBA;
                font.getFontDesc() satisfies FontDescription;
                stream.getInputStream() satisfies InputStream;
                saver.getEncoding() satisfies Encoding;
                item.getString() satisfies string;
                sidebar.getItems() satisfies SelectionModel;
                section.getItems() satisfies ListModel;
                window.getDialogs() satisfies ListModel;
                applicationWindow.getDialogs() satisfies ListModel;
                text.getBuffer() satisfies EntryBuffer;
                entry.getBuffer() satisfies EntryBuffer;
                widget.getName() satisfies string;
                drag.getDevice() satisfies Device;
            };
            console.log(JSON.stringify(new TlsPassword().getDescription()));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toBeNull();
    });

    it("types nullable lists, sized arrays and arrays the caller allocates as arrays and keeps null where C can return it", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Results-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Results" version="1.0" shared-library="libglib-2.0.so.0" c:identifier-prefixes="Results"
                 c:symbol-prefixes="results">
                 <function name="list_names" c:identifier="results_list_names">
                   <return-value transfer-ownership="full" nullable="1">
                     <type name="GLib.List" c:type="GList*"><type name="utf8"/></type>
                   </return-value>
                 </function>
                 <function name="slist_names" c:identifier="results_slist_names">
                   <return-value transfer-ownership="full" nullable="1">
                     <type name="GLib.SList" c:type="GSList*"><type name="utf8"/></type>
                   </return-value>
                 </function>
                 <function name="sized_values" c:identifier="results_sized_values">
                   <return-value transfer-ownership="none" nullable="1">
                     <array length="0" zero-terminated="0" c:type="const gint*"><type name="gint"/></array>
                   </return-value>
                   <parameters>
                     <parameter name="n_values" direction="out" caller-allocates="0" transfer-ownership="full">
                       <type name="gsize" c:type="gsize*"/>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="fixed_values" c:identifier="results_fixed_values">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="values" direction="out" caller-allocates="0" transfer-ownership="full" nullable="1">
                       <array zero-terminated="0" fixed-size="4" c:type="gint**"><type name="gint"/></array>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="filled_values" c:identifier="results_filled_values">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="values" direction="out" caller-allocates="1" transfer-ownership="full" nullable="1" optional="1">
                       <array name="GLib.Array" c:type="GArray*"><type name="gint"/></array>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="terminated_names" c:identifier="results_terminated_names">
                   <return-value transfer-ownership="full" nullable="1">
                     <array c:type="gchar**"><type name="utf8"/></array>
                   </return-value>
                 </function>
                 <function name="pointer_names" c:identifier="results_pointer_names">
                   <return-value transfer-ownership="full" nullable="1">
                     <array name="GLib.PtrArray" c:type="GPtrArray*"><type name="utf8"/></array>
                   </return-value>
                 </function>
                 <function name="array_values" c:identifier="results_array_values">
                   <return-value transfer-ownership="full" nullable="1">
                     <array name="GLib.Array" c:type="GArray*"><type name="gint"/></array>
                   </return-value>
                 </function>
               </namespace>
             </repository>`,
        );

        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GLib-2.0", "Results-1.0"], girPath, gi });

        const consumer = `import { arrayValues, filledValues, fixedValues, listNames, pointerNames, sizedValues, slistNames, terminatedNames } from "@gtkx/gi/results";
            export const lists: string[][] = [listNames(), slistNames()];
            export const values: number[][] = [sizedValues(), fixedValues(), filledValues()];
            // @ts-expect-error a zero-terminated array can be null
            export const terminated: string[] = terminatedNames();
            // @ts-expect-error a GPtrArray can be null
            export const pointers: string[] = pointerNames();
            // @ts-expect-error a GArray can be null
            export const array: number[] = arrayValues();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it.each([
        {
            mode: "as GIR annotates them by default",
            v3NullableReturns: false,
            reads: `findName() satisfies string;
                getLocation() satisfies string;
                checkSyntax() satisfies [number, string];
                Moment.newFromText("today", null) satisfies Moment;
                // @ts-expect-error GIR annotates the constructor as nullable
                Moment.newFromFile("today") satisfies Moment;
                terminal.on("hyperlink-hover-uri-changed", (uri) => uri satisfies string);
                terminal.on("closed", (reason) => reason satisfies string);
                visitNames((name) => name satisfies string);`,
            printed: "throws",
        },
        {
            mode: "with the NULL their documentation names under future.v3NullableReturns",
            v3NullableReturns: true,
            reads: `// @ts-expect-error the documentation mentions NULL
                findName() satisfies string;
                // @ts-expect-error the overrides record the undocumented NULL
                getLocation() satisfies string;
                // @ts-expect-error the overrides record the undocumented NULL
                checkSyntax() satisfies [number, string];
                // @ts-expect-error the documentation mentions NULL
                Moment.newFromText("today", null) satisfies Moment;
                Moment.newFromFile("today") satisfies Moment;
                // @ts-expect-error the overrides record the undocumented NULL
                terminal.on("hyperlink-hover-uri-changed", (uri) => uri satisfies string);
                // @ts-expect-error the documentation mentions NULL
                terminal.on("closed", (reason) => reason satisfies string);
                // @ts-expect-error the documentation mentions NULL
                visitNames((name) => name satisfies string);`,
            printed: null,
        },
    ])("types results $mode", async ({ v3NullableReturns, reads, printed }) => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Results-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Results" version="1.0" shared-library="libglib-2.0.so.0" c:identifier-prefixes="Results"
                 c:symbol-prefixes="results">
                 <function name="find_name" c:identifier="results_find_name">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">the name, or %NULL if there is none</doc><type name="utf8" c:type="gchar*"/></return-value>
                 </function>
                 <function name="list_names" c:identifier="results_list_names">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">a %NULL-terminated array of names</doc><array c:type="gchar**"><type name="utf8"/></array></return-value>
                 </function>
                 <function name="get_name" c:identifier="results_get_name">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">the name, which is never %NULL</doc><type name="utf8" c:type="gchar*"/></return-value>
                 </function>
                 <function name="read_name" c:identifier="results_read_name" throws="1">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">the name, or %NULL on error</doc><type name="utf8" c:type="gchar*"/></return-value>
                 </function>
                 <function name="count_names" c:identifier="results_count_names">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">the number of names, 0 for %NULL</doc><type name="gint" c:type="gint"/></return-value>
                 </function>
                 <function name="copy_uri" c:identifier="gst_uri_copy">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">a copy of the URI, or %NULL if it is %NULL</doc><type name="utf8" c:type="gchar*"/></return-value>
                 </function>
                 <function name="get_location" c:identifier="i_cal_component_get_location">
                   <return-value transfer-ownership="full"><doc xml:space="preserve">the location</doc><type name="utf8" c:type="gchar*"/></return-value>
                 </function>
                 <function name="check_syntax" c:identifier="jsc_context_check_syntax">
                   <return-value transfer-ownership="full"><type name="gint" c:type="gint"/></return-value>
                   <parameters>
                     <parameter name="exception" direction="out" caller-allocates="0" transfer-ownership="full" optional="1">
                       <type name="utf8" c:type="gchar**"/>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="set_exceptions" c:identifier="vte_terminal_set_word_char_exceptions">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="exceptions" transfer-ownership="none"><type name="utf8" c:type="const char*"/></parameter>
                   </parameters>
                 </function>
                 <class name="Terminal" c:type="VteTerminal" parent="GObject.Object" glib:type-name="ResultsTerminal"
                   glib:get-type="results_terminal_get_type">
                   <glib:signal name="hyperlink-hover-uri-changed" when="last">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       <parameter name="object" transfer-ownership="none"><type name="utf8" c:type="gchar*"/></parameter>
                     </parameters>
                   </glib:signal>
                   <glib:signal name="closed" when="last">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       <parameter name="reason" transfer-ownership="none"><doc xml:space="preserve">the reason, or %NULL if there is none</doc><type name="utf8" c:type="gchar*"/></parameter>
                       <parameter name="title" transfer-ownership="none"><doc xml:space="preserve">the title, which is never %NULL</doc><type name="utf8" c:type="gchar*"/></parameter>
                     </parameters>
                   </glib:signal>
                 </class>
                 <callback name="NameFunc" c:type="ResultsNameFunc">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="name" transfer-ownership="none"><doc xml:space="preserve">a name, or %NULL after the last one</doc><type name="utf8" c:type="const gchar*"/></parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1" closure="1"><type name="gpointer" c:type="gpointer"/></parameter>
                   </parameters>
                 </callback>
                 <function name="visit_names" c:identifier="results_visit_names">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="func" transfer-ownership="none" scope="call" closure="1"><type name="NameFunc" c:type="ResultsNameFunc"/></parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1"><type name="gpointer" c:type="gpointer"/></parameter>
                   </parameters>
                 </function>
                 <record name="Moment" c:type="GDateTime" glib:type-name="GDateTime" glib:get-type="g_date_time_get_type">
                   <constructor name="new_from_text" c:identifier="g_date_time_new_from_iso8601">
                     <return-value transfer-ownership="full"><doc xml:space="preserve">the moment, or %NULL if the text names none</doc><type name="Moment" c:type="GDateTime*"/></return-value>
                     <parameters>
                       <parameter name="text" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
                       <parameter name="time_zone" transfer-ownership="none" nullable="1"><type name="GLib.TimeZone" c:type="GTimeZone*"/></parameter>
                     </parameters>
                   </constructor>
                   <constructor name="new_from_file" c:identifier="results_moment_new_from_file" throws="1">
                     <return-value transfer-ownership="full" nullable="1"><type name="Moment" c:type="GDateTime*"/></return-value>
                     <parameters>
                       <parameter name="path" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
                     </parameters>
                   </constructor>
                 </record>
               </namespace>
             </repository>`,
        );

        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Results-1.0"], girPath, gi, future: { v3NullableReturns } });

        const consumer = `import { checkSyntax, copyUri, countNames, findName, getLocation, getName, listNames, Moment, readName, setExceptions, type Terminal, visitNames } from "@gtkx/gi/results";
            export const read = (terminal: Terminal): void => {
                ${reads}
                listNames() satisfies string[];
                getName() satisfies string;
                readName() satisfies string;
                countNames() satisfies number;
                copyUri() satisfies string;
                setExceptions(null);
                terminal.on("closed", (_reason, title) => title satisfies string);
            };
            const parse = (): unknown => {
                try {
                    return Moment.newFromText("not a moment", null);
                } catch {
                    return "throws";
                }
            };
            console.log(JSON.stringify(parse()));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual(printed);
    });

    it.each([
        { mode: "by default", v3NullableReturns: false },
        { mode: "under future.v3NullableReturns", v3NullableReturns: true },
    ])(
        "types what handlers, virtual functions and throwing constructors take and return $mode",
        async ({ v3NullableReturns }) => {
            using directory = createProject();
            const { gi } = resolveStore(directory.path);

            await runCodegen({
                libraries: ["Adw-1"],
                girPath: resolveGirPath(undefined, directory.path),
                gi,
                future: { v3NullableReturns },
            });

            const acceptedByDefault = [
                'view.on("create-window", () => null);',
                "job.send((_job, error) => error satisfies Error);",
            ];

            const acceptedUnderFlag = [
                'Regex.new("a", RegexCompileFlags.DEFAULT, RegexMatchFlags.DEFAULT) satisfies Regex;',
            ];

            const override = [
                "protected override vfuncLookupCertificateIssuer(): TlsCertificate | null { return null; }",
            ];

            const consumer = `import type { TabView } from "@gtkx/gi/adw";
            import { type TlsCertificate, TlsDatabase } from "@gtkx/gi/gio";
            import { Regex, RegexCompileFlags, RegexMatchFlags } from "@gtkx/gi/glib";
            import type { Gesture, PrintJob } from "@gtkx/gi/gtk";
            import { EventSequenceState } from "@gtkx/gi/gtk";
            export class EmptyDatabase extends TlsDatabase {
                ${expectedLines(override, v3NullableReturns).join("\n")}
            }
            export const use = (view: TabView, job: PrintJob, gesture: Gesture): void => {
                ${expectedLines(acceptedByDefault, !v3NullableReturns).join("\n")}
                ${expectedLines(acceptedUnderFlag, v3NullableReturns).join("\n")}
                view.on("create-window", () => view);
                gesture.setSequenceState(null, EventSequenceState.CLAIMED) satisfies boolean;
                gesture.getSequenceState(null) satisfies EventSequenceState;
            };`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);
        },
    );

    it.each([
        { mode: "without null by default", v3NullableReturns: false },
        { mode: "with null under future.v3NullableReturns", v3NullableReturns: true },
    ])("types the value a settings backend reads $mode", async ({ v3NullableReturns }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            future: { v3NullableReturns },
        });

        const read = ["return super.vfuncRead(key, type, isDefault);"];
        const override = ["protected override vfuncRead(): Variant | null { return null; }"];

        const consumer = `import { SettingsBackend } from "@gtkx/gi/gio";
            import type { Variant, VariantType } from "@gtkx/gi/glib";
            export class ReadingBackend extends SettingsBackend {
                protected override vfuncRead(key: string, type: VariantType, isDefault: boolean): Variant {
                    ${expectedLines(read, !v3NullableReturns).join("\n")}
                }
            }
            export class EmptyBackend extends SettingsBackend {
                ${expectedLines(override, v3NullableReturns).join("\n")}
            }`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it.each([
        {
            mode: "as GIR annotates them by default",
            v3ExactOutputTypes: false,
            reads: `lookupExtended(table, "missing") satisfies [boolean, string, DateTime];
                stealExtended(table, "missing") satisfies [boolean, Map<string, string>, string[]];
                openPipe([0, 0], 0) satisfies boolean;
                openUntypedPipe([0, 0], 0) satisfies boolean;`,
            overrides: `class CounterBase extends Counter {
                    override vfuncReadCount(): [boolean, string, number | null] {
                        return [true, "count", null];
                    }
                }
                const read: ReadCountFunc = () => [true, "count", null];`,
            pipe: (open: string) => `[${open}(descriptors, 0), [...descriptors]]`,
        },
        {
            mode: "exactly under future.v3ExactOutputTypes",
            v3ExactOutputTypes: true,
            reads: `// @ts-expect-error a string is null when the call returns false
                lookupExtended(table, "missing")[1] satisfies string;
                // @ts-expect-error a record is null when the call returns false
                lookupExtended(table, "missing")[2] satisfies DateTime;
                // @ts-expect-error a hash table is null when the call returns false
                stealExtended(table, "missing")[1] satisfies Map<string, string>;
                stealExtended(table, "missing")[2] satisfies string[];
                openPipe(0) satisfies [boolean, number[]];
                openUntypedPipe(0) satisfies [boolean, number[]];`,
            overrides: `class CounterBase extends Counter {
                    override vfuncReadCount(): [boolean, string | null, number] {
                        return [false, null, 0];
                    }
                }
                class SkippingCounterBase extends Counter {
                    // @ts-expect-error the native caller refuses null for a number
                    override vfuncReadCount(): [boolean, string | null, number | null] {
                        return [false, null, null];
                    }
                }
                // @ts-expect-error the native caller refuses null for a number
                const read: ReadCountFunc = () => [false, null, null];`,
            pipe: (open: string) => `${open}(0)`,
        },
    ])("types output values $mode", async ({ v3ExactOutputTypes, reads, overrides, pipe }) => {
        using directory = createProject();
        const text = `<type name="utf8" c:type="const gchar*"/>`;
        const returnsSuccess = `<return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>`;
        const name = `<type name="utf8" c:type="gchar**"/>`;
        const moment = `<type name="GLib.DateTime" c:type="GDateTime**"/>`;

        const table = (pointer: string) =>
            `<type name="GLib.HashTable" c:type="GHashTable${pointer}"><type name="utf8"/><type name="utf8"/></type>`;

        const lookUp = (symbol: string, key: string, value: string, attributes = "") => `
            <function name="${symbol}" c:identifier="g_hash_table_${symbol}"${attributes}>
              ${returnsSuccess}
              <parameters>
                <parameter name="hash_table" transfer-ownership="none">${table("*")}</parameter>
                <parameter name="lookup_key" transfer-ownership="none">${text}</parameter>
                <parameter name="orig_key" direction="out" caller-allocates="0" transfer-ownership="none" optional="1">${key}</parameter>
                <parameter name="value" direction="out" caller-allocates="0" transfer-ownership="none" optional="1">${value}</parameter>
              </parameters>
            </function>`;

        const openPipe = (symbol: string, fds: string) => `
            <function name="${symbol}" c:identifier="g_unix_open_pipe" throws="1">
              ${returnsSuccess}
              <parameters>
                <parameter name="fds" transfer-ownership="none">${fds}</parameter>
                <parameter name="flags" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter>
              </parameters>
            </function>`;

        const counts = `
            <parameter name="unit" direction="out" caller-allocates="0" transfer-ownership="full"><type name="utf8" c:type="gchar**"/></parameter>
            <parameter name="count" direction="out" caller-allocates="0" transfer-ownership="full" nullable="1" optional="1"><type name="guint" c:type="guint*"/></parameter>`;

        const counter = `<type name="Counter" c:type="OutputsCounter*"/>`;

        writeFileSync(
            join(directory.path, "Outputs-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Outputs" version="1.0" shared-library="libglib-2.0.so.0" c:identifier-prefixes="Outputs"
                 c:symbol-prefixes="outputs">
                 ${lookUp("lookup_extended", name, moment)}
                 ${lookUp("steal_extended", table("**"), `<array c:type="gchar***"><type name="utf8"/></array>`)}
                 ${lookUp("lookup_checked", name, moment, ` throws="1"`)}
                 <function name="get_charset" c:identifier="g_get_charset">
                   ${returnsSuccess}
                   <parameters>
                     <parameter name="charset" direction="out" caller-allocates="0" transfer-ownership="none" optional="1">${name}</parameter>
                   </parameters>
                 </function>
                 <function name="read_count" c:identifier="outputs_read_count">${returnsSuccess}<parameters>${counts}</parameters></function>
                 ${openPipe("open_pipe", `<array zero-terminated="0" c:type="gint*" fixed-size="2"><type name="gint" c:type="gint"/></array>`)}
                 ${openPipe("open_untyped_pipe", `<type name="gint" c:type="gint*"/>`)}
                 <callback name="ReadCountFunc" c:type="OutputsReadCountFunc">${returnsSuccess}<parameters>${counts}</parameters></callback>
                 <class name="Counter" c:type="OutputsCounter" parent="GObject.Object" glib:type-name="OutputsCounter"
                   glib:get-type="outputs_counter_get_type" glib:type-struct="CounterClass">
                   <virtual-method name="read_count">
                     ${returnsSuccess}
                     <parameters><instance-parameter name="self" transfer-ownership="none">${counter}</instance-parameter>${counts}</parameters>
                   </virtual-method>
                 </class>
                 <record name="CounterClass" c:type="OutputsCounterClass" glib:is-gtype-struct-for="Counter">
                   <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
                   <field name="read_count"><callback name="read_count">
                     ${returnsSuccess}
                     <parameters><parameter name="self" transfer-ownership="none">${counter}</parameter>${counts}</parameters>
                   </callback></field>
                 </record>
               </namespace>
             </repository>`,
        );

        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Outputs-1.0"], girPath, gi, future: { v3ExactOutputTypes } });

        const consumer = `import { fstatSync } from "node:fs";
            import type { DateTime } from "@gtkx/gi/glib";
            import { Counter, getCharset, type lookupChecked, lookupExtended, openPipe, openUntypedPipe, type readCount, type ReadCountFunc, stealExtended } from "@gtkx/gi/outputs";
            const table = new Map([["name", "value"]]);
            export const check = (count: typeof readCount, lookupOrThrow: typeof lookupChecked): unknown[] => {
                ${reads}
                count()[2] satisfies number;
                lookupOrThrow(table, "name") satisfies [boolean, string, DateTime];
                getCharset() satisfies [boolean, string];
                ${overrides}
                return [CounterBase, read];
            };
            const descriptors = new Int32Array(2);
            const pipes: [boolean, number[]][] = [${pipe("openPipe")}, ${pipe("openUntypedPipe")}];
            console.log(JSON.stringify({
                missing: [lookupExtended(table, "missing"), stealExtended(table, "missing")],
                pipes: pipes.map(([opened, ends]) => [opened, ends.map((end) => fstatSync(end).isFIFO())]),
            }));`;

        expect(diagnostics(directory.path, consumer, { types: ["node"] })).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            missing: [
                [false, null, null],
                [false, null, []],
            ],
            pipes: [
                [true, [true, true]],
                [true, [true, true]],
            ],
        });
    });

    it("ends a copy or paste with the promise of its serializer under future.v3AsyncSerializers", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gdk-4.0"], girPath, gi, future: { v3AsyncSerializers: true } });

        const consumer = `import * as Gdk from "@gtkx/gi/gdk";
            import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import { registerClass } from "@gtkx/runtime";
            class NoteBase extends GObject.Object { text = ""; }
            const Note = registerClass(NoteBase, { typeName: "GtkxSerializedNote" });
            const noteWith = (text: string) => Object.assign(new Note(), { text });
            const busy = () => new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.BUSY, "busy");
            const failure = (error: unknown): unknown =>
                error instanceof GLib.Error ? [error.domain === Gio.ioErrorQuark(), error.code === Gio.IOErrorEnum.BUSY, error.message] : String(error);
            Gdk.contentRegisterSerializer(Note, "text/x-note", async (serializer) => {
                const { text } = serializer.getValue() as InstanceType<typeof Note>;
                if (text === "busy") throw busy();
                if (text === "broken") throw new RangeError("broken");
                await serializer.getOutputStream().writeBytesAsync(
                    new TextEncoder().encode(text), serializer.getPriority(), serializer.getCancellable(),
                );
            });
            Gdk.contentRegisterDeserializer("text/x-note", Note, async (deserializer) => {
                const bytes = await deserializer.getInputStream().readBytesAsync(64, 0, deserializer.getCancellable());
                const text = new TextDecoder().decode(bytes.getData() ?? undefined);
                if (text === "busy") throw busy();
                deserializer.setValue(noteWith(text));
            });
            // @ts-expect-error the function returns a promise
            export const refused = () => Gdk.contentRegisterSerializer(Note, "text/x-other", () => {});
            const copy = async (text: string): Promise<unknown> => {
                const stream = Gio.MemoryOutputStream.newResizable();
                const value = new GObject.Value();
                value.init(Note);
                value.setObject(noteWith(text));
                await Gdk.contentSerializeAsync(stream, "text/x-note", value, GLib.PRIORITY_DEFAULT);
                stream.close(null);
                return new TextDecoder().decode(stream.stealAsBytes().getData() ?? undefined);
            };
            const paste = async (text: string): Promise<unknown> => {
                const stream = Gio.MemoryInputStream.newFromBytes(new TextEncoder().encode(text));
                const note: unknown = await Gdk.contentDeserializeAsync(stream, "text/x-note", Note, GLib.PRIORITY_DEFAULT);
                return note instanceof Note ? note.text : note;
            };
            console.log(JSON.stringify({
                copied: await copy("milk"),
                pasted: await paste("milk"),
                busyCopy: await copy("busy").catch(failure),
                busyPaste: await paste("busy").catch(failure),
                broken: ((await copy("broken").catch(failure)) as unknown[]).at(-1),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        expect(consumerOutput(directory.path)).toEqual({
            copied: "milk",
            pasted: "milk",
            busyCopy: [true, true, "busy"],
            busyPaste: [true, true, "busy"],
            broken: "broken",
        });
    });

    it("implements an async virtual method as one that returns a promise under future.v3AsyncVfuncs", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi, future: { v3AsyncVfuncs: true } });

        const consumer = `import { setTimeout as delay } from "node:timers/promises";
            import {
                AsyncInitable, type AsyncReadyCallback, type AsyncResult, Cancellable, DBusProxy, File, FileInfo,
                FileQueryInfoFlags, Icon, InetAddress, InetAddressMask, InputStream, IOErrorEnum, ioErrorQuark,
                LoadableIcon, MemoryInputStream, Permission,
            } from "@gtkx/gi/gio";
            import { Bytes, Error as GLibError } from "@gtkx/gi/glib";
            import { Object as GObject } from "@gtkx/gi/gobject";
            import { callParent, registerClass } from "@gtkx/runtime";
            const encoder = new TextEncoder();
            const failure = (error: unknown): unknown =>
                error instanceof GLibError ? [error.domain === ioErrorQuark(), error.code] : (error as Error).name;
            const settled = (promise: Promise<unknown>): Promise<unknown> => promise.catch(failure);

            type Mode = "granted" | "denied" | "busy" | "broken" | "slow";
            const aborts: Mode[] = [];
            class LockBase extends Permission {
                mode: Mode = "granted";
                protected override async vfuncAcquireAsync(signal: AbortSignal): Promise<boolean> {
                    signal.addEventListener("abort", () => aborts.push(this.mode));
                    await delay(this.mode === "slow" ? 60_000 : 0, undefined, { signal });
                    if (this.mode === "busy") throw new GLibError(ioErrorQuark(), IOErrorEnum.BUSY, "taken");
                    if (this.mode === "broken") throw new RangeError("broken");
                    return this.mode === "granted";
                }
            }
            const Lock = registerClass(LockBase, { typeName: "GtkxAsyncVfuncLock" });
            const acquire = (mode: Mode, cancellable: AbortSignal | Cancellable | null = null): Promise<unknown> => {
                const lock = new Lock();
                lock.mode = mode;
                return settled(lock.acquireAsync(cancellable));
            };
            const acquired = [await acquire("granted"), await acquire("denied"), await acquire("busy"), await acquire("broken")];

            const controller = new AbortController();
            const aborted = acquire("slow", controller.signal);
            controller.abort();
            const cancellable = new Cancellable();
            const cancelled = acquire("slow", cancellable);
            cancellable.cancel();
            const stopped = [await aborted, await cancelled, await acquire("slow", cancellable), await acquire("granted", cancellable)];

            class GreetingBase extends InputStream {
                chunks = ["hello ", "", "world"].map((chunk) => encoder.encode(chunk));
                protected override async vfuncReadAsync(count: number, _priority: number, signal: AbortSignal): Promise<Uint8Array> {
                    await delay(0, undefined, { signal });
                    return this.chunks.shift() ?? new Uint8Array(count + 1);
                }
            }
            const register = (klass: Parameters<typeof registerClass>[0], typeName: string): unknown => {
                try {
                    return registerClass(klass, { typeName });
                } catch {
                    return "throws";
                }
            };
            const unskippable = register(GreetingBase, "GtkxAsyncVfuncUnskippable");
            class SkippableGreetingBase extends GreetingBase {
                protected override vfuncSkip(count: number): number {
                    return count;
                }
            }
            const Greeting = registerClass(SkippableGreetingBase, { typeName: "GtkxAsyncVfuncGreeting" });
            const LongGreeting = registerClass(class extends Greeting {}, { typeName: "GtkxAsyncVfuncLongGreeting" });
            const greeting = new LongGreeting();
            const text = (bytes: Bytes): string => Buffer.from(bytes.getData() ?? []).toString();
            const read = [
                text(await greeting.readBytesAsync(64, 0)),
                text(await greeting.readBytesAsync(64, 0)),
                text(await greeting.readBytesAsync(64, 0)),
                await settled(greeting.readBytesAsync(64, 0)),
            ];

            class SkippingBase extends MemoryInputStream {
                protected override async vfuncSkipAsync(count: number, priority: number, signal: AbortSignal): Promise<number> {
                    const skipped = await super.vfuncSkipAsync(count, priority, signal);
                    return skipped * 10 + Number(await callParent(SkippingBase, "vfuncSkipAsync", this, 1, priority, signal));
                }
            }
            const Skipping = registerClass(SkippingBase, { typeName: "GtkxAsyncVfuncSkipping" });
            const skipping = new Skipping();
            skipping.addBytes(new Bytes(encoder.encode("abcdefgh")));

            class DraftBase extends GObject {
                async vfuncSetAttributesAsync(info: FileInfo, _flags: FileQueryInfoFlags, _priority: number, _signal: AbortSignal): Promise<FileInfo> {
                    const applied = info.dup();
                    applied.setAttributeString("draft::state", "applied");
                    return applied;
                }
            }
            const Draft = registerClass(DraftBase, { typeName: "GtkxAsyncVfuncDraft", implements: [File] });
            const attributes = new FileInfo();
            const drafted = await new Draft().setAttributesAsync(attributes, FileQueryInfoFlags.NONE, 0);
            const { signal } = new AbortController();
            const native = await File.newForPath(".").vfuncSetAttributesAsync(attributes, FileQueryInfoFlags.NONE, 0, signal);

            class MaskBase extends InetAddressMask {
                async vfuncInitAsync(priority: number, signal: AbortSignal): Promise<boolean> {
                    return DBusProxy.prototype.vfuncInitAsync.call(this, priority, signal);
                }
            }
            const Mask = registerClass(MaskBase, { typeName: "GtkxAsyncVfuncMask", implements: [AsyncInitable] });
            const initialize = async (address: string, length: number): Promise<unknown[]> => {
                const mask = new Mask({ address: InetAddress.newFromString(address), length });
                const result = await settled(mask.vfuncInitAsync(0, signal));
                try {
                    return [result, mask.toString()];
                } catch {
                    return [result, "throws"];
                }
            };

            class PictureBase extends GObject {
                async vfuncLoadAsync(size: number, _signal: AbortSignal): Promise<[InputStream, string]> {
                    return [skipping, \`image/\${String(size)}\`];
                }
            }
            const Picture = registerClass(PictureBase, { typeName: "GtkxAsyncVfuncPicture", implements: [Icon, LoadableIcon] });
            const [picture, type] = await new Picture().loadAsync(48);

            class CallbackLockBase extends Permission {}
            Object.assign(CallbackLockBase.prototype, {
                vfuncAcquireAsync(_cancellable: Cancellable | null, _callback: AsyncReadyCallback | null): void {},
                vfuncAcquireFinish(_result: AsyncResult): boolean {
                    return true;
                },
            });
            console.log(JSON.stringify({
                acquired,
                stopped,
                aborts,
                unskippable,
                read,
                skippedGreeting: greeting.skip(3, null),
                skipped: await skipping.skipAsync(3, 0),
                attributes: [drafted.getAttributeString("draft::state"), native instanceof FileInfo],
                initialized: [await initialize("10.0.0.0", 8), await initialize("192.168.1.1", 16)],
                picture: [picture === skipping, type],
                callbackLock: register(CallbackLockBase, "GtkxAsyncVfuncCallbackLock"),
            }));`;

        expect(diagnostics(directory.path, consumer, { types: ["node"] })).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            acquired: [true, [false, 0], [true, 26], [false, 0]],
            stopped: ["AbortError", [true, 19], [true, 19], [true, 19]],
            aborts: ["slow", "slow"],
            unskippable: "throws",
            read: ["hello ", "", "world", [false, 0]],
            skippedGreeting: 3,
            skipped: 31,
            attributes: ["applied", true],
            initialized: [
                [true, "10.0.0.0/8"],
                [[true, 13], "throws"],
            ],
            picture: [true, "image/48"],
            callbackLock: "throws",
        });

        const refused = (method: string): string[] =>
            diagnostics(
                directory.path,
                `import { type AsyncReadyCallback, type AsyncResult, type Cancellable, Permission } from "@gtkx/gi/gio";
                export class Lock extends Permission { ${method} }`,
            );

        expect(
            refused("override vfuncAcquireAsync(_: Cancellable | null, done: AsyncReadyCallback | null): void {}"),
        ).not.toEqual([]);

        expect(refused("override vfuncAcquireFinish(_: AsyncResult): boolean { return true; }")).not.toEqual([]);
    });

    it("adds and removes tables of action entries on every action map like GJS", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { type ActionEntryObj, Application, SimpleAction, SimpleActionGroup } from "@gtkx/gi/gio";
            import { Error as GLibError, Variant, VariantType } from "@gtkx/gi/glib";
            import { registerClass } from "@gtkx/runtime";
            const calls: unknown[] = [];
            const group = new SimpleActionGroup();
            const entries: ActionEntryObj[] = [
                {
                    name: "zoom-in",
                    activate(action, parameter) {
                        calls.push(["zoom-in", this === action, action instanceof SimpleAction, parameter]);
                    },
                },
                {
                    name: "open",
                    parameterType: "s",
                    activate: (_action, parameter) => calls.push(["open", parameter?.unpack()]),
                },
                {
                    name: "size",
                    state: "'large'",
                    changeState(action, value) {
                        calls.push(["size", value?.unpack()]);
                        if (value !== null) action.setState(value);
                    },
                },
                { name: "hidden", state: true },
                { name: "depth", parameterType: new VariantType("i"), state: new Variant("i", 2) },
            ];
            const result: void = group.addActionEntries(entries);
            group.activateAction("zoom-in", null);
            group.activateAction("open", new Variant("s", "README"));
            group.changeActionState("size", new Variant("s", "small"));
            group.changeActionState("hidden", new Variant("b", false));
            const states = {
                size: group.getActionState("size")?.unpack(),
                hidden: group.getActionState("hidden")?.unpack(),
                depth: [group.lookupAction("depth")?.getParameterType()?.dupString(), group.getActionState("depth")?.unpack()],
            };
            // @ts-expect-error entry fields are camelCase
            group.addActionEntries([{ name: "bad-type", parameter_type: "s" }]);
            const failures: string[] = [];
            const invalid: ActionEntryObj[] = [
                { name: "invalid-type", parameterType: "zz" },
                { name: "invalid-state", state: "large" },
                // @ts-expect-error every entry is named
                { activate: () => undefined },
            ];
            for (const entry of invalid) {
                try {
                    group.addActionEntries([entry]);
                } catch (error) {
                    failures.push(
                        error instanceof GLibError
                            ? "GLib.Error"
                            : error instanceof TypeError
                              ? "TypeError"
                              : error instanceof Error
                                ? "Error"
                                : typeof error,
                    );
                }
            }
            const added = group.listActions().toSorted();
            group.removeActionEntries(entries);
            group.removeActionEntries([{ name: "bad-type" }]);
            const AppBase = class extends Application {};
            const App = registerClass(AppBase, { typeName: "ConsumerActionApp" });
            const app = new App({ applicationId: "org.gtkx.ConsumerActionApp" });
            app.addActionEntries([{ name: "quit", activate: () => calls.push(["quit"]) }]);
            app.lookupAction("quit")?.activate(null);
            console.log(JSON.stringify({ result: result === undefined, calls, states, failures, added, left: group.listActions() }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            result: true,
            calls: [["zoom-in", true, true, null], ["open", "README"], ["size", "small"], ["quit"]],
            states: { size: "small", hidden: false, depth: ["i", 2] },
            failures: ["Error", "GLib.Error", "TypeError"],
            added: ["bad-type", "depth", "hidden", "open", "size", "zoom-in"],
            left: [],
        });
    });

    it("types input streams and file enumerators as async iterables of chunks and file infos", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import type { FileEnumerator, FileInfo, InputStream, MemoryInputStream } from "@gtkx/gi/gio";
            export const read = async (stream: MemoryInputStream | InputStream): Promise<Uint8Array[]> => {
                const chunks: Uint8Array[] = [];
                for await (const chunk of stream) {
                    chunks.push(chunk);
                }
                return chunks;
            };
            export const list = async (enumerator: FileEnumerator): Promise<FileInfo[]> => Array.fromAsync(enumerator);`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("chains transform steps without a null check and keeps invert nullable", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gsk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Point } from "@gtkx/gi/graphene";
            import { Transform } from "@gtkx/gi/gsk";
            const zoom = (factor: number): Transform =>
                new Transform()
                    .translate(new Point({ x: 50, y: 40 }))
                    .scale(factor, factor)
                    .translate(new Point({ x: -50, y: -40 }))
                    .rotate(0);
            export const view: Transform = zoom(1).skew(0, 0).transform(zoom(2));
            // @ts-expect-error a transform that cannot be inverted has no inverse
            export const inverse: Transform = zoom(0).invert();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("types plain values for accessible states, properties and relations", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Value } from "@gtkx/gi/gobject";
            import { AccessibleProperty, AccessibleRelation, AccessibleState, type Button, type Label } from "@gtkx/gi/gtk";
            export const update = (button: Button, label: Label, typed: Value): void => {
                button.updateState([AccessibleState.SELECTED, AccessibleState.BUSY], [true, typed]);
                button.updateProperty([AccessibleProperty.VALUE_NOW, AccessibleProperty.LABEL], [5, "Total"]);
                button.updateRelation([AccessibleRelation.LABELLED_BY, AccessibleRelation.ACTIVE_DESCENDANT], [[label], label]);
                // @ts-expect-error an accessible value is a plain value or a GObject.Value
                button.updateState([AccessibleState.SELECTED], [{ selected: true }]);
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("reads embedded records that hold pointers as read-only views like GJS", async () => {
        using directory = createProject();
        const libraries = ["PangoCairo-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { Analysis, AttrList, Font, itemize } from "@gtkx/gi/pango";
            import { FontMap } from "@gtkx/gi/pangocairo";
            const context = FontMap.getDefault().createContext();
            const [item] = itemize(context, "Hello", 0, 5, AttrList.new(), null);
            const analysis: Analysis = item.analysis;
            const assign = () => {
                // @ts-expect-error an embedded record is read-only
                item.analysis = analysis;
            };
            console.log(JSON.stringify({
                isView: analysis instanceof Analysis,
                font: analysis.font instanceof Font,
                level: analysis.level,
                length: item.length,
                assign: typeof assign,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ isView: true, font: true, level: 0, length: 5, assign: "function" });
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const item = reference.lookup("Pango.Item");

        expect(item.outcome === "page" ? item.markdown : "").toContain(
            "### `analysis`\n\n`Pango.Analysis` · read-only",
        );
    });

    it("keeps fields that point to an object or to a record read-only", async () => {
        using directory = createProject();
        const libraries = ["PangoCairo-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { OutputMessage, SocketAddress } from "@gtkx/gi/gio";
            import { Node } from "@gtkx/gi/glib";
            import { Analysis, AttrList, Font, GlyphItem, Layout, LayoutLine, itemize } from "@gtkx/gi/pango";
            import { FontMap } from "@gtkx/gi/pangocairo";
            const context = FontMap.getDefault().createContext();
            const [item] = itemize(context, "Hello", 0, 5, AttrList.new(), null);
            const layout = Layout.new(context);
            layout.setText("Hello", -1);
            const assign = (message: OutputMessage, address: SocketAddress, node: Node, glyphs: GlyphItem) => {
                // @ts-expect-error a field that points to an object is read-only
                item.analysis.font = item.analysis.font;
                // @ts-expect-error a field that points to an object is read-only
                message.address = address;
                // @ts-expect-error a field that points to a struct holding pointers is read-only
                node.next = node;
                // @ts-expect-error a field that points to a record is read-only
                glyphs.item = item;
            };
            const setter = (prototype: object, name: string) => Object.getOwnPropertyDescriptor(prototype, name)?.set;
            console.log(JSON.stringify({
                font: item.analysis.font instanceof Font,
                layout: layout.getLine(0)?.layout === layout,
                readOnly: [
                    setter(Analysis.prototype, "font"),
                    setter(LayoutLine.prototype, "layout"),
                    setter(OutputMessage.prototype, "address"),
                    setter(Node.prototype, "next"),
                    setter(GlyphItem.prototype, "item"),
                ].map((set) => set === undefined),
                assign: typeof assign,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            font: true,
            layout: true,
            readOnly: [true, true, true, true, true],
            assign: "function",
        });

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const analysis = reference.lookup("Pango.Analysis");

        expect(analysis.outcome === "page" ? analysis.markdown : "").toContain(
            "### `font`\n\n`Pango.Font | null` · read-only",
        );
    });

    it("leaves fields that point to an object or to a struct holding pointers out of record constructor props", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Holder-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Holder" version="1.0" shared-library="libholder.so.1" c:identifier-prefixes="Holder"
                 c:symbol-prefixes="holder">
                 <record name="Data" c:type="HolderData">
                   <field name="name" writable="1"><type name="utf8" c:type="gchar*"/></field>
                 </record>
                 <record name="Slot" c:type="HolderSlot" glib:type-name="HolderSlot"
                   glib:get-type="holder_slot_get_type" c:symbol-prefix="slot">
                   <field name="count" writable="1"><type name="gint" c:type="gint"/></field>
                   <field name="object" writable="1"><type name="GObject.Object" c:type="GObject*"/></field>
                   <field name="data" writable="1"><type name="Data" c:type="HolderData*"/></field>
                   <constructor name="new" c:identifier="holder_slot_new">
                     <return-value transfer-ownership="full"><type name="Slot" c:type="HolderSlot*"/></return-value>
                   </constructor>
                 </record>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Holder-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import type { Object as GObject } from "@gtkx/gi/gobject";
                import { type Data, Slot } from "@gtkx/gi/holder";
                export const build = (object: GObject, data: Data): Slot[] => [
                    new Slot({ count: 1 }),
                    // @ts-expect-error a field that points to an object takes no value at construction
                    new Slot({ object }),
                    // @ts-expect-error a field that points to a struct holding pointers takes no value at construction
                    new Slot({ data }),
                ];`,
            ),
        ).toEqual([]);
    });

    it("keeps the string fields of records, and arrays of records that hold them, read-only like GJS", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Gio-2.0", "GdkPixbuf-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const consumer = `import { PixbufFormat } from "@gtkx/gi/gdkpixbuf";
            import { DBusInterfaceInfo, DBusNodeInfo } from "@gtkx/gi/gio";
            import { EnumClass, EnumValue } from "@gtkx/gi/gobject";
            const node = DBusNodeInfo.newForXml('<node name="/org/gtkx"><interface name="org.gtkx.Fields"/></node>');
            const info = node.lookupInterface("org.gtkx.Fields");
            if (info === null) throw new Error("The node lists no interface");
            const assign = (format: PixbufFormat, klass: EnumClass, value: EnumValue) => {
                // @ts-expect-error a string field is read-only
                format.name = "renamed";
                // @ts-expect-error a string field is read-only
                node.path = "/org/gtkx/renamed";
                // @ts-expect-error a constant string field is read-only
                value.valueNick = "renamed";
                // @ts-expect-error an array of records that hold strings is read-only
                klass.values = klass.values;
                klass.minimum = klass.minimum;
            };
            const setter = (prototype: object, name: string) => Object.getOwnPropertyDescriptor(prototype, name)?.set;
            console.log(JSON.stringify({
                names: [node.path, info.name],
                assigned: [Reflect.set(node, "path", "/org/gtkx/renamed"), Reflect.set(info, "name", "org.gtkx.Renamed")],
                kept: [node.path, info.name],
                readOnly: [
                    setter(PixbufFormat.prototype, "name"),
                    setter(DBusInterfaceInfo.prototype, "name"),
                    setter(EnumValue.prototype, "valueNick"),
                    setter(EnumClass.prototype, "values"),
                ].map((set) => set === undefined),
                writable: typeof setter(EnumClass.prototype, "minimum"),
                assign: typeof assign,
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            names: ["/org/gtkx", "org.gtkx.Fields"],
            assigned: [false, false],
            kept: ["/org/gtkx", "org.gtkx.Fields"],
            readOnly: [true, true, true, true],
            writable: "function",
            assign: "function",
        });
    });

    it("leaves string fields, and arrays of records that hold them, out of record setters and constructor props", async () => {
        using directory = createProject();

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        const arrayField = (name: string, length: number, type: string, cType: string) =>
            `<field name="${name}" writable="1"><array length="${String(length)}" zero-terminated="0" c:type="${cType}*"><type name="${type}" c:type="${cType}"/></array></field>`;

        writeFileSync(
            join(directory.path, "Labels-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Labels" version="1.0" shared-library="liblabels.so.1" c:identifier-prefixes="Labels"
                 c:symbol-prefixes="labels">
                 <alias name="Text" c:type="LabelsText"><type name="utf8" c:type="gchar*"/></alias>
                 <record name="Entry" c:type="LabelsEntry">
                   ${field("name", "utf8", "gchar*")}
                   ${field("value", "gint", "gint")}
                 </record>
                 <record name="Point" c:type="LabelsPoint">
                   ${field("x", "gint", "gint")}
                   ${field("y", "gint", "gint")}
                 </record>
                 <record name="Label" c:type="LabelsLabel" glib:type-name="LabelsLabel"
                   glib:get-type="labels_label_get_type" c:symbol-prefix="label">
                   ${field("count", "gint", "gint")}
                   ${field("name", "utf8", "gchar*")}
                   ${field("title", "utf8", "const gchar*")}
                   ${field("path", "filename", "gchar*")}
                   ${field("text", "Text", "LabelsText")}
                   ${field("n_entries", "guint", "guint")}
                   ${arrayField("entries", 5, "Entry", "LabelsEntry")}
                   ${field("n_points", "guint", "guint")}
                   ${arrayField("points", 7, "Point", "LabelsPoint")}
                   <constructor name="new" c:identifier="labels_label_new">
                     <return-value transfer-ownership="full"><type name="Label" c:type="LabelsLabel*"/></return-value>
                   </constructor>
                 </record>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Labels-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { Label } from "@gtkx/gi/labels";
                export const build = (label: Label): unknown[] => {
                    label.count = 1;
                    label.points = label.points;
                    // @ts-expect-error a string field is read-only
                    label.name = "name";
                    // @ts-expect-error a constant string field is read-only
                    label.title = "title";
                    // @ts-expect-error a file name field is read-only
                    label.path = "/path";
                    // @ts-expect-error a field whose alias is a string is read-only
                    label.text = "text";
                    // @ts-expect-error an array of records that hold strings is read-only
                    label.entries = label.entries;
                    return [
                        new Label({ count: 1 }),
                        // @ts-expect-error a string field takes no value at construction
                        new Label({ name: "name" }),
                        // @ts-expect-error a constant string field takes no value at construction
                        new Label({ title: "title" }),
                        // @ts-expect-error a file name field takes no value at construction
                        new Label({ path: "/path" }),
                        // @ts-expect-error a field whose alias is a string takes no value at construction
                        new Label({ text: "text" }),
                        label.name,
                        label.title,
                        label.path,
                        label.text,
                        label.entries,
                    ];
                };`,
            ),
        ).toEqual([]);
    });

    it("leaves the fields of reference-counted records, and the counts of arrays a record points to, out of setters and constructor props", async () => {
        using directory = createProject();

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        const selfParameter = (record: string) =>
            `<parameters><instance-parameter name="self" transfer-ownership="none"><type name="${record}" c:type="Shares${record}*"/></instance-parameter></parameters>`;

        writeFileSync(
            join(directory.path, "Shares-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Shares" version="1.0" shared-library="libshares.so.1" c:identifier-prefixes="Shares"
                 c:symbol-prefixes="shares">
                 <record name="Node" c:type="SharesNode" glib:type-name="SharesNode"
                   glib:get-type="shares_node_get_type" c:symbol-prefix="node">
                   ${field("ref_count", "gint", "gint")}
                   ${field("size", "gint", "gint")}
                   <constructor name="new" c:identifier="shares_node_new">
                     <return-value transfer-ownership="full"><type name="Node" c:type="SharesNode*"/></return-value>
                   </constructor>
                   <method name="ref" c:identifier="shares_node_ref">
                     <return-value transfer-ownership="full"><type name="Node" c:type="SharesNode*"/></return-value>
                     ${selfParameter("Node")}
                   </method>
                   <method name="unref" c:identifier="shares_node_unref">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     ${selfParameter("Node")}
                   </method>
                 </record>
                 <record name="Run" c:type="SharesRun" glib:type-name="SharesRun"
                   glib:get-type="shares_run_get_type" c:symbol-prefix="run">
                   ${field("width", "gint", "gint")}
                   ${field("n_items", "guint", "guint")}
                   <field name="items" writable="1"><array length="1" zero-terminated="0" c:type="gint*"><type name="gint" c:type="gint"/></array></field>
                   <constructor name="new" c:identifier="shares_run_new">
                     <return-value transfer-ownership="full"><type name="Run" c:type="SharesRun*"/></return-value>
                   </constructor>
                 </record>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Shares-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { Node, type NodeConstructorProps, Run } from "@gtkx/gi/shares";
                export const noNodeProps: Required<NodeConstructorProps> = {};
                export const build = (node: Node, run: Run): unknown[] => {
                    run.width = 1;
                    // @ts-expect-error the count of a reference-counted record is read-only
                    node.refCount = 1;
                    // @ts-expect-error every field of a reference-counted record is read-only
                    node.size = 1;
                    // @ts-expect-error the count of an array the record points to is read-only
                    run.nItems = 1;
                    return [
                        new Run({ width: 1 }),
                        // @ts-expect-error the count of an array the record points to takes no value at construction
                        new Run({ nItems: 1 }),
                        node.refCount,
                        node.size,
                        run.nItems,
                    ];
                };`,
            ),
        ).toEqual([]);
    });

    it("keeps the fields of reference-counted records that their library leaves to the caller writable", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstVideo-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import type { Buffer, BufferConstructorProps, Event } from "@gtkx/gi/gst";
                import type { VideoCodecFrame } from "@gtkx/gi/gstvideo";
                export const props: (keyof BufferConstructorProps)[] = ["pts", "dts", "duration", "offset", "offsetEnd"];
                export const write = (buffer: Buffer, frame: VideoCodecFrame, event: Event): void => {
                    buffer.pts = 1n;
                    buffer.dts = 2n;
                    buffer.duration = 3n;
                    buffer.offset = 4n;
                    buffer.offsetEnd = 5n;
                    frame.pts = 1n;
                    frame.dts = 2n;
                    frame.duration = 3n;
                    // @ts-expect-error the number the base class finds a frame by is read-only
                    frame.systemFrameNumber = 1;
                    // @ts-expect-error a field the library does not leave to the caller is read-only
                    event.timestamp = 1n;
                };`,
            ),
        ).toEqual([]);
    });

    it("types a record its library lends behind a pointer to const as read-only, and copies of it as writable", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import type { FileAttributeInfoList } from "@gtkx/gi/gio";
                import { ParseLocation, type ParseErrorFunc } from "@gtkx/gi/gsk";
                import type { ColorChooser, ColorDialogButton } from "@gtkx/gi/gtk";
                import type { Attribute } from "@gtkx/gi/pango";
                export const onError: ParseErrorFunc = (start) => {
                    // @ts-expect-error a callback argument its library lends as const is read-only
                    start.lines = 1;
                };
                export const setColor = (color: Parameters<ColorChooser["vfuncSetRgba"]>[0]): void => {
                    // @ts-expect-error a virtual method argument its library lends as const is read-only
                    color.red = 1;
                };
                export const fillColor = (color: Parameters<ColorChooser["vfuncGetRgba"]>[0]): void => {
                    color.red = 1;
                };
                export const write = (attribute: Attribute, list: FileAttributeInfoList, button: ColorDialogButton): void => {
                    const klass = attribute.klass;
                    if (klass !== null) {
                        // @ts-expect-error a field that points to a const record is read-only
                        klass.type = 1;
                    }
                    // @ts-expect-error a const record its library returns and keeps is read-only
                    list.lookup("standard::name").type = 1;
                    button.getRgba().red = 1;
                    new ParseLocation().lines = 1;
                };`,
            ),
        ).toEqual([]);
    });

    it("types records a read-only view embeds, and arrays of them, as read-only too", async () => {
        using directory = createProject();

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        writeFileSync(
            join(directory.path, "Views-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Views" version="1.0" shared-library="libgobject-2.0.so.0,libglib-2.0.so.0"
                 c:identifier-prefixes="Views" c:symbol-prefixes="views">
                 <record name="Point" c:type="ViewsPoint">${field("x", "gint", "gint")}</record>
                 <record name="Shape" c:type="ViewsShape">
                   ${field("origin", "Point", "ViewsPoint")}
                   <field name="corners" writable="1">
                     <array zero-terminated="0" fixed-size="2" c:type="ViewsPoint"><type name="Point" c:type="ViewsPoint"/></array>
                   </field>
                   ${field("sides", "gint", "gint")}
                 </record>
                 <callback name="ShapeFunc" c:type="ViewsShapeFunc">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="shape" transfer-ownership="none"><type name="Shape" c:type="const ViewsShape*"/></parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1" closure="1">
                       <type name="gpointer" c:type="gpointer"/>
                     </parameter>
                   </parameters>
                 </callback>
                 <function name="each" c:identifier="g_list_foreach">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="func" transfer-ownership="none" scope="call" closure="1">
                       <type name="ShapeFunc" c:type="ViewsShapeFunc"/>
                     </parameter>
                     <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1">
                       <type name="gpointer" c:type="gpointer"/>
                     </parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Views-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { type Point, Shape, type ShapeFunc } from "@gtkx/gi/views";
                export const read: ShapeFunc = (shape) => {
                    const origin: Point = shape.origin;
                    // @ts-expect-error a record a read-only view embeds is read-only
                    shape.origin.x = 1;
                    // @ts-expect-error an element of an array a read-only view embeds is read-only
                    shape.corners[0].x = 1;
                    // @ts-expect-error a field of a read-only view is read-only
                    shape.sides = 1;
                    void origin;
                };
                export const write = (shape: Shape): void => {
                    shape.origin.x = 1;
                    shape.sides = 1;
                    new Shape().origin.x = 1;
                };`,
            ),
        ).toEqual([]);
    });

    it("types the records a library lists without a copy as read-only, such as the pad templates of a factory", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { ElementFactory, init } from "@gtkx/gi/gst";
            init();
            const factory = ElementFactory.find("fakesrc");
            const [template] = factory?.getStaticPadTemplates() ?? [];
            const write = () => {
                if (template !== undefined) {
                    // @ts-expect-error a record its library lists without a copy is read-only
                    template.direction = 1;
                }
            };
            let refused = false;
            try {
                write();
            } catch {
                refused = true;
            }
            console.log(JSON.stringify({ refused, direction: factory?.getStaticPadTemplates()[0]?.direction }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ refused: true, direction: 1 });
    });

    it("leaves no setter on a field that points to a record, nor on the fields of a mapping a call releases", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GstVideo-1.0", "Pango-1.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        const consumer = `import { MapInfo, MapFlags, type Memory } from "@gtkx/gi/gst";
            import { VideoFrame, VideoFrameFlags } from "@gtkx/gi/gstvideo";
            import { AttrFontDesc, GlyphItem, type FontDescription, type Item } from "@gtkx/gi/pango";
            export const write = (info: MapInfo, frame: VideoFrame, memory: Memory, glyphs: GlyphItem, item: Item,
                attribute: AttrFontDesc, description: FontDescription): void => {
                // @ts-expect-error the memory a mapping holds is read-only
                info.memory = memory;
                // @ts-expect-error the flags a mapping was made with are read-only
                info.flags = MapFlags.READ;
                // @ts-expect-error the flags a frame was mapped with are read-only
                frame.flags = VideoFrameFlags.NONE;
                // @ts-expect-error a field that points to a record is read-only
                glyphs.item = item;
                // @ts-expect-error a field that points to a record is read-only
                attribute.desc = description;
            };
            const setter = (prototype: object, name: string) => Object.getOwnPropertyDescriptor(prototype, name)?.set;
            console.log(JSON.stringify([
                setter(MapInfo.prototype, "memory"),
                setter(MapInfo.prototype, "flags"),
                setter(VideoFrame.prototype, "buffer"),
                setter(GlyphItem.prototype, "item"),
                setter(AttrFontDesc.prototype, "desc"),
            ].map((set) => set === undefined)));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([true, true, true, true, true]);
    });

    it("keeps the tag of a union, and the tag each of its members starts with, read-only", async () => {
        using directory = createProject();

        const field = (name: string, type: string, cType: string) =>
            `<field name="${name}" writable="1"><type name="${type}" c:type="${cType}"/></field>`;

        writeFileSync(
            join(directory.path, "Tagged-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Tagged" version="1.0" shared-library="libgobject-2.0.so.0,libglib-2.0.so.0"
                 c:identifier-prefixes="Tagged" c:symbol-prefixes="tagged">
                 <enumeration name="Kind" c:type="TaggedKind">
                   <member name="plain" value="0" c:identifier="TAGGED_KIND_PLAIN"/>
                   <member name="counted" value="1" c:identifier="TAGGED_KIND_COUNTED"/>
                 </enumeration>
                 <record name="Plain" c:type="TaggedPlain">${field("kind", "Kind", "TaggedKind")}${field("flags", "guint", "guint")}</record>
                 <record name="Counted" c:type="TaggedCounted">${field("kind", "Kind", "TaggedKind")}${field("count", "guint", "guint")}</record>
                 <union name="Value" c:type="TaggedValue">
                   ${field("kind", "Kind", "TaggedKind")}${field("plain", "Plain", "TaggedPlain")}${field("counted", "Counted", "TaggedCounted")}
                 </union>
                 <function name="describe" c:identifier="g_free">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="value" transfer-ownership="none"><type name="Value" c:type="TaggedValue*"/></parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Tagged-1.0"], girPath: resolveGirPath([directory.path], directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { Kind, type Value } from "@gtkx/gi/tagged";
                export const write = (value: Value): void => {
                    value.counted.count = 1;
                    value.plain.flags = 1;
                    // @ts-expect-error the tag of a union is read-only
                    value.kind = Kind.COUNTED;
                    // @ts-expect-error the tag a member of a union starts with is read-only
                    value.counted.kind = Kind.COUNTED;
                };`,
            ),
        ).toEqual([]);
    });

    it("lets an implementation fill the records virtual methods take to fill or to update in place", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Gtk-4.0", "GstBase-1.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
        });

        expect(
            diagnostics(
                directory.path,
                `import type { Rect } from "@gtkx/gi/graphene";
                import type { Segment } from "@gtkx/gi/gst";
                import { BaseSrc } from "@gtkx/gi/gstbase";
                import type { AccessibleText } from "@gtkx/gi/gtk";
                export const extents = (text: AccessibleText, rect: Rect): [boolean, Rect] =>
                    text.vfuncGetExtents(0, 1, rect);
                export class Source extends BaseSrc {
                    protected override vfuncDoSeek(segment: Segment): boolean {
                        segment.position = 0n;
                        return true;
                    }
                }`,
            ),
        ).toEqual([]);
    });

    it("lets an implementation fill the records of an array a virtual method takes to fill in place", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import type { DatagramBasedImpl } from "@gtkx/gi/gio";
                export const receive: NonNullable<DatagramBasedImpl["vfuncReceiveMessages"]> = (messages) => {
                    for (const message of messages) {
                        message.bytesReceived = 0;
                        message.flags = 0;
                    }
                    return messages.length;
                };
                export const send: NonNullable<DatagramBasedImpl["vfuncSendMessages"]> = (messages) => {
                    for (const message of messages) {
                        message.bytesSent = 0;
                    }
                    return messages.length;
                };`,
            ),
        ).toEqual([]);
    });

    it("lets a method that only reads the record it is called on take one its library lends as const", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gtk-4.0", "Gst-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const instanceArgument = (namespace: string, cIdentifier: string): string => {
            const module = readFileSync(join(gi.storeDir, namespace, `${namespace}.js`), "utf8");
            const [, call = ""] = module.split(`"${cIdentifier}"`);
            expect(call).not.toBe("");

            return call.slice(0, call.indexOf("})"));
        };

        expect(
            [
                instanceArgument("glib", "g_time_val_to_iso8601"),
                instanceArgument("gsk", "gsk_path_point_copy"),
                instanceArgument("gst", "gst_structure_get_array"),
                instanceArgument("gst", "gst_structure_get_list"),
                instanceArgument("glib", "g_time_val_add"),
            ].map((argument) => argument.includes("isConst: true")),
        ).toEqual([true, true, true, true, false]);
    });

    it("generates JSX bindings that accept documented props and reject incompatible consumers", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Adw-1"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });

        expect(readGeneratedElements(jsx.storeDir)).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ glibName: "GtkButton", isMountable: true }),
                expect.objectContaining({ glibName: "AdwApplicationWindow", isMountable: true }),
            ]),
        );

        const imports = 'import { createElement } from "react"; import { GtkButton } from "@gtkx/jsx/gtk";';

        expect(
            diagnostics(
                directory.path,
                `${imports} export const button = createElement(GtkButton, { label: "Hello" });`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(directory.path, `${imports} export const button = createElement(GtkButton, { label: 42 });`),
        ).not.toEqual([]);

        const elements =
            'import { createElement } from "react"; import { GtkBox, GtkButton, GtkImage, GtkScale, GtkStack } from "@gtkx/jsx/gtk";';

        for (const element of [
            "createElement(GtkBox, { spacing: null })",
            "createElement(GtkBox, { homogeneous: null })",
            "createElement(GtkBox, { orientation: null })",
            "createElement(GtkStack, { visibleChild: null })",
        ]) {
            expect(diagnostics(directory.path, `${elements} export const element = ${element};`)).not.toEqual([]);
        }

        expect(
            diagnostics(
                directory.path,
                `${elements} export const elements = [
                    createElement(GtkBox, { spacing: undefined, homogeneous: undefined, orientation: undefined }),
                    createElement(GtkButton, { label: null }),
                    createElement(GtkImage, { gicon: null }),
                    createElement(GtkScale, { adjustment: null }),
                    createElement(GtkStack, { visibleChild: undefined }),
                ];`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `import { createElement } from "react"; import { GtkStack } from "@gtkx/jsx/gtk";
                export const stack = createElement(GtkStack, {
                    onNotifyVisibleChild: (child) => child?.getName(),
                    onNotifyHhomogeneous: (isHomogeneous: boolean) => !isHomogeneous,
                    onNotifyTransitionDuration: (duration: number) => duration.toFixed(),
                });`,
            ),
        ).toEqual([]);

        execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import assert from "node:assert/strict";
                import { createRequire } from "node:module";
                import { File } from "@gtkx/gi/gio";
                import { init } from "@gtkx/native";
                assert.equal(File.newForPath("/tmp/example").getPath(), "/tmp/example");
                assert.equal(typeof init, "function");
                const require = createRequire(import.meta.url);
                for (const name of ["@gtkx/gi/gio", "@gtkx/jsx/gtk", "@gtkx/native"]) {
                    import.meta.resolve(name);
                    assert.throws(() => require(name), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
                }`,
            ],
            { cwd: directory.path, stdio: "pipe", timeout: 20_000 },
        );
    });

    it.each([
        { mode: "that code can read back as mutable by default", v3WiderPropTypes: false },
        { mode: "listing every value GTKX takes under future.v3WiderPropTypes", v3WiderPropTypes: true },
    ])("types props, callback results and input types $mode", async ({ v3WiderPropTypes }) => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            jsx,
            future: { v3WiderPropTypes },
        });

        const reads = [
            "export const cssClasses = (props: GtkLabelProps): string[] => props.cssClasses ?? [];",
            "export const labels = (props: GtkLabelProps) => props.accessibleLabelledBy?.reverse();",
            "export const marks = (props: GtkScaleProps) => props.marks?.reverse();",
            "export const lines = (props: GtkConstraintLayoutProps) => props.vfl?.[0]?.lines.reverse();",
            "export const types = (props: GtkDropTargetProps) => props.types?.reverse();",
            "export const itemType = (props: GListStoreProps): bigint | undefined => props.itemType;",
            "export const buttons = (props: AlertDialogConstructorProps): string[] => props.buttons ?? [];",
            "export const nodes = (enumerate: DBusSubtreeEnumerateFunc): string[] | null => enumerate(bus, '', '');",
            "export const names = (value: VariantInput<'(sas)'>): string[] => value[1];",
            "export const added = (item: DBusImplementation<typeof XML, 'a.B'>) => item.Names.reverse();",
            "export const iconBytes = (props: GBytesIconProps): Bytes | null | undefined => props.bytes;",
            "export const iconData = (props: BytesIconConstructorProps): Bytes | null | undefined => props.bytes;",
            "export const media = (props: GtkMediaFileProps): InputStream | null | undefined => props.inputStream;",
        ];

        const widerInputs = [
            "export const label = createElement(GtkLabel, { cssClasses: frozen });",
            "export const labelled = createElement(GtkLabel, { accessibleLabelledBy: labelWidgets });",
            "export const scale = createElement(GtkScale, { marks: scaleMarks });",
            "export const menu = createElement(GMenu, { items });",
            "export const target = createElement(GtkDropTarget, { types: classes });",
            "export const store = createElement(GListStore, { itemType: FileFilter });",
            "export const enumeration = createElement(AdwEnumListModel, { enumType: License });",
            "export const dialog = new AlertDialog({ message: '', buttons: frozen });",
            "export const input: VariantInput<'as'> = frozen;",
            "export const implementation: DBusImplementation<typeof XML, 'a.B'> = { Names: frozen };",
            "export const icon = createElement(GBytesIcon, { bytes: new Uint8Array(4) });",
            "export const bytesIcon = new BytesIcon({ bytes: new Uint8Array(4) });",
            "export const mediaFile = createElement(GtkMediaFile, { inputStream: createElement(GMemoryInputStream) });",
        ];

        const consumer = `import { createElement } from "react";
            import {
                BytesIcon, type BytesIconConstructorProps, type DBusConnection, type DBusImplementation,
                type DBusSubtreeEnumerateFunc, type InputStream,
            } from "@gtkx/gi/gio";
            import { MemoryTextureBuilder } from "@gtkx/gi/gdk";
            import { Bytes, Variant, type VariantInput } from "@gtkx/gi/glib";
            import {
                AlertDialog, type AlertDialogConstructorProps, FileFilter, Label, License, PositionType,
            } from "@gtkx/gi/gtk";
            import { AdwEnumListModel } from "@gtkx/jsx/adw";
            import {
                GBytesIcon, type GBytesIconProps, GListStore, type GListStoreProps, GMemoryInputStream, GMenu,
                type GMenuProps,
            } from "@gtkx/jsx/gio";
            import {
                type GtkConstraintLayoutProps, GtkDropTarget, type GtkDropTargetProps, GtkLabel, type GtkLabelProps,
                GtkMediaFile, type GtkMediaFileProps, GtkScale, type GtkScaleProps,
            } from "@gtkx/jsx/gtk";
            declare const bus: DBusConnection;
            const XML = \`<node><interface name="a.B"><property name="Names" type="as" access="readwrite"/></interface></node>\`;
            const frozen: readonly string[] = Object.freeze(["a"]);
            const scaleMarks = [{ value: 1, position: PositionType.TOP }] as const;
            const items = [{ label: "File", submenu: [{ label: "Quit", action: "app.quit" }] }] as const;
            const classes = [FileFilter] as const;
            const labelWidgets = [new Label()] as const;
            export const pack = <S extends string>(type: S, value: VariantInput<S>) => new Variant(type, value);
            export const packed = new Variant("as", frozen);
            new Label().setCssClasses(frozen);
            Bytes.newTake(new Uint8Array(4));
            new MemoryTextureBuilder().bytes = new Uint8Array(4);
            export const typed = createElement(GListStore, {
                itemType: FileFilter.prototype.__type__,
                onNotifyItemType: (type: bigint) => type.toString(),
            });
            // @ts-expect-error
            export const named = createElement(GListStore, { itemType: "GtkFileFilter" });
            ${[...expectedLines(reads, !v3WiderPropTypes), ...expectedLines(widerInputs, v3WiderPropTypes)].join("\n")}`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it.each([
        { mode: "accept what GTKX drops by default", v3ExactPropTypes: false },
        { mode: "refuse what GTKX cannot use under future.v3ExactPropTypes", v3ExactPropTypes: true },
    ])("types props and signal names to $mode", async ({ v3ExactPropTypes }) => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Dock-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="Gtk" version="4.0"/>
               <namespace name="Dock" version="1.0" shared-library="libgtk-4.so.1"
                 c:identifier-prefixes="Dock" c:symbol-prefixes="dock">
                 <class name="Panel" c:type="DockPanel" parent="Gtk.Widget" glib:type-name="DockPanel"
                   glib:get-type="dock_panel_get_type">
                   <property name="child" writable="1" transfer-ownership="none"><type name="Gtk.Widget"/></property>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Adw-1", "Dock-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
            jsx,
            future: { v3ExactPropTypes },
        });

        const refused = [
            "export const label = createElement(GtkLabel, { mnemonicWidget: createElement(GtkEntry) });",
            "export const row = createElement(AdwActionRow, { activatableWidget: createElement(GtkSwitch) });",
            "export const switcher = createElement(GtkStackSwitcher, { stack: createElement(GtkStack) });",
            "export const tracker = createElement(AdwSwipeTracker, { swipeable: createElement(AdwCarousel) });",
            "export const text = createElement(AdwHeaderBar, { start: 'Files' });",
            "export const count = createElement(AdwHeaderBar, { end: 3 });",
            "export const node = createElement(AdwToolbarView, { top: anyNode });",
            "export const mixed = createElement(GtkOverlay, { overlay: ['Files', createElement(GtkEntry)] });",
            "export const annotated = createElement(GtkTextView, { overlay: 'Files' });",
            "export const startup = createElement(AdwApplication, { startupChildren: 'Files' });",
            "export const controllers = createElement(GtkLabel, { controllers: 'Files' });",
            "export const submenu = createElement(GMenuItem, { submenu: 'Files' });",
            "export const custom = createElement(GtkPopoverMenu, { customChildren: { files: 'Files' } });",
            "export const layout = createElement(AdwMultiLayoutView, { sidebarSlot: 'Files' });",
            "export const color = createElement(GtkColorChooserWidget, { onColorActivated: (rgba) => { rgba.red = 1; } });",
            "export const drawn = createElement(GtkDrawingArea, { drawFunc: chartProps.drawFunc });",
            "export const boxed = createElement(GtkPopover, { layoutManager: new BoxLayout() });",
            "export const menu = createElement(GtkPopoverMenu, { layoutManager: createElement(GtkBoxLayout) });",
            "textLabel.connect('notify::lable', () => {});",
            "textLabel.on('notify::useMarkup', () => {});",
            "textLabel.once('notify::font', () => {});",
            "signalConnect(widget, 'notify::label', () => {});",
            "new Gauge().connect('notify::maxValue', () => {});",
            "new Gauge().connect('notify::max-dpi', () => {});",
        ];

        const exact = [
            "export const chart = createElement(Chart, { drawFunc: (area, cr) => cr.scale(area.zoom, 1) });",
        ];

        const consumer = `import { createElement, type ReactNode } from "react";
            import { Settings } from "@gtkx/gi/gio";
            import { Object as GObject, paramSpecInt, ParamFlags, signalConnect, undeclared } from "@gtkx/gi/gobject";
            import { BoxLayout, DrawingArea, Entry, Label, Scale, type Widget } from "@gtkx/gi/gtk";
            import {
                AdwActionRow, AdwApplication, AdwCarousel, AdwHeaderBar, AdwMultiLayoutView, AdwSwipeTracker,
                AdwToolbarView,
            } from "@gtkx/jsx/adw";
            import { DockPanel } from "@gtkx/jsx/dock";
            import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
            import {
                GtkBox, GtkBoxLayout, GtkButton, GtkColorChooserWidget, GtkDrawingArea,
                type GtkDrawingAreaProps, GtkEntry, GtkFrame, GtkLabel, GtkOverlay, GtkPopover, GtkPopoverMenu, GtkScale,
                type GtkScaleProps, GtkStack, GtkStackSwitcher, GtkSwitch, GtkTextView,
            } from "@gtkx/jsx/gtk";
            import { createElementComponent } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            declare const anyNode: ReactNode;
            declare const isShown: boolean;
            declare const widget: Widget;
            const textLabel = new Label();
            class ChartAreaBase extends DrawingArea {
                zoom = 1;
            }
            const ChartArea = registerClass(ChartAreaBase, { typeName: "ExactChartArea" });
            type ChartArea = InstanceType<typeof ChartArea>;
            const Chart = createElementComponent<GtkDrawingAreaProps<ChartArea>>("ExactChartArea", ChartArea);
            declare const chartProps: GtkDrawingAreaProps<ChartArea>;
            class GainScaleBase extends Scale {
                unit = "dB";
            }
            const GainScale = registerClass(GainScaleBase, { typeName: "ExactGainScale" });
            const Gain = createElementComponent<GtkScaleProps<InstanceType<typeof GainScale>>>("ExactGainScale", GainScale);
            class GaugeBase extends GObject {
                declare maxValue: number;
                declare maxDPI: number;
            }
            const Gauge = registerClass(GaugeBase, {
                typeName: "ExactGauge",
                properties: {
                    maxValue: paramSpecInt("max-value", null, null, 0, 9, 0, ParamFlags.READWRITE),
                    maxDPI: paramSpecInt("max-d-p-i", null, null, 0, 9, 0, ParamFlags.READWRITE),
                },
            });
            export const plain = createElement(GtkDrawingArea, { drawFunc: (area: DrawingArea) => area.queueDraw() });
            export const plainChart = createElement(Chart, { drawFunc: (area: DrawingArea) => area.queueDraw() });
            export const plainScale = createElement(GtkScale, { formatValueFunc: (scale, value) => value.toFixed(scale.digits) });
            export const gain = createElement(Gain, { formatValueFunc: (scale, value) => value + scale.unit });
            export const named = createElement(GtkLabel, { mnemonicWidget: new Entry() });
            export const shown = createElement(GtkFrame, { labelWidget: createElement(GtkLabel) });
            export const docked = createElement(DockPanel, { child: createElement(GtkLabel) });
            export const popover = createElement(GtkPopoverMenu, { menuModel: createElement(GMenu) });
            export const box = createElement(GtkBox, { layoutManager: createElement(GtkBoxLayout) });
            export const bar = createElement(AdwHeaderBar, {
                start: [createElement(GtkButton), [isShown && createElement(GtkEntry), null]],
                end: isShown ? createElement(GtkButton) : undefined,
            });
            textLabel.connect("notify::label", (pspec) => pspec.getName());
            textLabel.connect("notify::has-focus", (pspec) => pspec.getName());
            signalConnect(widget, undeclared("notify::label"), () => {});
            new Settings({ schemaId: "a.b" }).connect("changed::theme", (key) => key.length);
            new Gauge().connect("notify::max-value", (pspec) => pspec.getName());
            new Gauge().connect("notify::max-d-p-i", (pspec) => pspec.getName());
            ${[...expectedLines(refused, !v3ExactPropTypes), ...expectedLines(exact, v3ExactPropTypes)].join("\n")}`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it.each([false, true])(
        "types the handlers of declared signals from paramTypes under future.v3ExactHandlerTypes: %s",
        async (isOn) => {
            using directory = createProject();
            const { gi, jsx } = resolveStore(directory.path);

            if (jsx === null) {
                throw new Error("JSX store was not resolved");
            }

            await runCodegen({
                libraries: ["Gtk-4.0"],
                girPath: resolveGirPath(undefined, directory.path),
                gi,
                jsx,
                future: { v3ExactHandlerTypes: isOn },
            });

            const refused = [
                "grid.connect('grid-resized', (columns) => { const label: string = columns; return label; });",
                "grid.on('grid-resized', (columns: string) => columns);",
                "grid.connect('paste-requested', (text, extra) => [text, extra]);",
                "signalConnect(grid, 'grid-resized', (columns: string) => columns);",
                "useSignal(grid, 'grid-resized', (columns) => { const label: string = columns; return label; });",
                "grid.emit('grid-resized', 'wide', 2);",
                "grid.emit('grid-resized', 1);",
                "grid.emit('paste-requested', null);",
                "createElement(GridElement, { onPasteRequested: (text: number) => text });",
                "createElement(GridElement, { onPasteRequested: (text, self: Button) => [text, self] });",
            ];

            const exact = [
                "grid.connect('grid-resized', (columns, rows) => rows.toFixed() + columns.toFixed());",
                "grid.on('paste-requested', (text) => text.length).once('paste-requested', (text) => text.length);",
                "grid.connect('paste-requested::plain', (text) => text.length);",
                "grid.connect('moved', (id, align, widget, color) => [id + 1n, align === Align.END, widget.getWidth(), color.red]);",
                "grid.connect('described', (value, note, item) => [value.unpack(), note?.length, item.notify('name')]);",
                "grid.connect('turned', (gravity) => gravity.toFixed());",
                "useSignal(grid, 'grid-resized', (columns, rows) => rows.toFixed() + columns.toFixed());",
                "createElement(GridElement, { onGridResized: (columns, rows, self) => self.getWidth() * columns * rows + self.gap });",
                "createElement(GridElement, { onPasteRequested: (text, self) => [text.length, self.gap] });",
                "createElement(GridElement, { onCleared: (self) => self.gap });",
            ];

            const consumer = `import { createElement } from "react";
            import { RGBA } from "@gtkx/gi/gdk";
            import { Variant } from "@gtkx/gi/glib";
            import * as GObject from "@gtkx/gi/gobject";
            import { signalConnect } from "@gtkx/gi/gobject";
            import { Align, type Button, Widget } from "@gtkx/gi/gtk";
            import { Gravity } from "@gtkx/gi/pango";
            import type { GtkWidgetProps } from "@gtkx/jsx/gtk";
            import { createElementComponent, useSignal } from "@gtkx/react";
            import { registerClass, type SignalClass, type SignalSpec, type TypedGType, withSignals } from "@gtkx/runtime";
            class GridBase extends withSignals(Widget, {
                "grid-resized": { paramTypes: [GObject.TYPE_INT, GObject.TYPE_INT] },
                cleared: {},
            }) {
                gap = 0;
                resize(columns: number, rows: number): void {
                    this.connect("grid-resized", (width: number, height: number) => width * height);
                    this.emit("grid-resized", columns, rows);
                    this.emit("cleared");
                }
            }
            export const Grid = registerClass(GridBase, {
                typeName: "ConsumerGrid",
                signals: {
                    "paste-requested": { flags: GObject.SignalFlags.DETAILED, paramTypes: [GObject.TYPE_STRING] },
                    moved: { paramTypes: [GObject.TYPE_INT64, Align, Widget, RGBA] },
                    turned: { paramTypes: [Gravity] },
                    described: {
                        paramTypes: [
                            GObject.TYPE_VARIANT,
                            GObject.TYPE_STRING as TypedGType<string | null>,
                            GObject.TYPE_OBJECT,
                        ],
                    },
                    opaque: { paramTypes: [GObject.typeFromName("GStrv")] },
                },
            });
            export type Grid = InstanceType<typeof Grid>;
            export const GridElement = createElementComponent<GtkWidgetProps<Grid>>("ConsumerGrid", Grid);
            const grid = new Grid();
            grid.connect("grid-resized", (columns: number, rows: number) => columns * rows);
            grid.connect("grid-resized", () => {});
            grid.connect("moved", (id: bigint, align: Align) => [id, align]);
            grid.emit("moved", 1, Align.END, grid, new RGBA());
            grid.emit("moved", 1n, Align.END, grid, new RGBA());
            grid.emit("described", new Variant("s", "a"), null, grid);
            grid.emit("opaque", ["a"]);
            signalConnect(grid, "paste-requested", (text: string) => text.length);
            export const useGrid = (current: Grid | null): void => {
                useSignal(current, "grid-resized", (columns: number, rows: number) => columns * rows);
                useSignal(current, "paste-requested", (text?: string) => text, { isImmediate: true });
            };
            createElement(GridElement, { onPasteRequested: (text: string, self: Widget) => [text, self] });
            declare const wideSignals: Record<string, { paramTypes?: bigint[] }>;
            const Wide = registerClass(class extends GObject.Object {}, { typeName: "ConsumerWide", signals: wideSignals });
            new Wide().connect("anything", (...values) => values.length);
            new Wide().emit("anything", 1, "two");
            declare const Named: SignalClass<typeof Widget, Record<"named", SignalSpec>>;
            export const connectNamed = (named: InstanceType<typeof Named>) => named.connect("named", () => {});
            ${[...expectedLines(refused, !isOn), ...expectedLines(exact, isOn)].join("\n")}`;

            expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
        },
    );

    it.each([false, true])(
        "types the functions that GIO invokes as closures under future.v3ExactHandlerTypes: %s",
        async (isOn) => {
            using directory = createProject();
            const { gi } = resolveStore(directory.path);

            await runCodegen({
                libraries: ["Gio-2.0"],
                girPath: resolveGirPath(undefined, directory.path),
                gi,
                future: { v3ExactHandlerTypes: isOn },
            });

            const refused = [
                "Gio.busOwnName(SESSION, NAME, OWN, (connection: Gio.Settings) => connection, null, null);",
                "Gio.busOwnName(SESSION, NAME, OWN, null, null, (connection: Gio.DBusConnection) => connection);",
                "Gio.busWatchName(SESSION, NAME, WATCH, (connection, name) => { const count: number = name; }, null);",
                "bus.registerObject('/a', info, null, () => 'text', null);",
                "settings.bindWithMapping('key', target, 'name', GET, () => 'text', null);",
            ];

            const exact = [
                "Gio.busOwnName(SESSION, NAME, OWN, (connection, name) => [connection.getUniqueName(), name.length], null, null);",
                "Gio.busOwnName(SESSION, NAME, OWN, null, (connection) => connection.close(null), (connection, name) => connection?.close(null) ?? name.length);",
                "Gio.busOwnNameOnConnection(bus, NAME, OWN, (connection) => connection.getUniqueName(), (connection) => connection?.getUniqueName());",
                "Gio.busWatchName(SESSION, NAME, WATCH, (connection, name, owner) => [connection.getUniqueName(), owner.length], (connection) => connection?.getUniqueName());",
                "Gio.busWatchNameOnConnection(bus, NAME, WATCH, (connection, name, owner) => owner.length, (connection, name) => name.length);",
                "bus.registerObject('/a', info, (bus, sender, path, iface, method, args, call) => call.returnValue(method === 'Get' ? args : null), null, null);",
                "bus.registerObject('/a', info, null, (bus, sender, path, iface, name) => name.length > 0 ? new Variant('s', path) : null, null);",
                "bus.registerObject('/a', info, null, null, (bus, sender, path, iface, name, value) => value.getString()[0] === name);",
                "bus.registerObjectWithClosures2('/a', info, (bus, sender, path, iface, method, args, call) => call.returnValue(args), null, null);",
                "bus.registerObjectWithClosures2('/a', info, null, (bus, sender, path) => new Variant('s', path), (bus, sender, path, iface, name, value) => value.isContainer());",
                "settings.bindWithMapping('key', target, 'name', GET, (value, variant) => { value.setString(variant.getString()[0]); return true; }, null);",
                "settings.bindWithMapping('key', target, 'name', GET, null, (value, type) => type.isBasic() ? new Variant('s', value.getString() ?? '') : null);",
            ];

            const consumer = `import * as Gio from "@gtkx/gi/gio";
            import { Variant } from "@gtkx/gi/glib";
            import type { Object as GObject, Value } from "@gtkx/gi/gobject";
            const SESSION = Gio.BusType.SESSION;
            const NAME = "org.example.Ping";
            const OWN = Gio.BusNameOwnerFlags.NONE;
            const WATCH = Gio.BusNameWatcherFlags.NONE;
            const GET = Gio.SettingsBindFlags.GET;
            declare const bus: Gio.DBusConnection;
            declare const info: Gio.DBusInterfaceInfo;
            declare const settings: Gio.Settings;
            declare const target: GObject;
            Gio.busOwnName(SESSION, NAME, OWN, (connection: Gio.DBusConnection, name: string) => [connection, name], null, null);
            Gio.busWatchName(SESSION, NAME, WATCH, () => {}, (connection: Gio.DBusConnection | null) => connection);
            settings.bindWithMapping("key", target, "name", GET, (value: Value, variant: Variant) => value.getString() === "" || variant.isContainer(), null);
            ${[...expectedLines(refused, !isOn), ...expectedLines(exact, isOn)].join("\n")}`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);
        },
    );

    it.each([
        "v3ExactNavigationTypes",
        "v3TypedFormChoices",
        "v3OptionalSchemaPath",
        "v3ExactItemIds",
        "v3ExactPropTypes",
        "v3ExactHandlerTypes",
    ] as const)("declares future.%s to the types of GTKX's packages", async (flag) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["GLib-2.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            future: { [flag]: true },
        });

        const consumer = `import "@gtkx/gi/glib";
                import type { FutureTypes } from "@gtkx/runtime";
                export const declared: keyof FutureTypes = "${flag}";
                // @ts-expect-error
                export const wider: keyof FutureTypes = "v3WiderPropTypes";`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it.each([false, true])(
        "leaves out elements of objects that have an effect only in their library under future.v3ProvidedObjectErrors: %s",
        async (isOn) => {
            using directory = createProject();
            const { gi, jsx } = resolveStore(directory.path);

            if (jsx === null) {
                throw new Error("JSX store was not resolved");
            }

            await runCodegen({
                libraries: ["Adw-1", "GtkSource-5", "WebKit-6.0"],
                girPath: resolveGirPath(undefined, directory.path),
                gi,
                jsx,
                future: { v3ProvidedObjectErrors: isOn },
            });

            const provided = [
                "AdwEnumListItem",
                "AdwLeafletPage",
                "AdwSqueezerPage",
                "AdwViewStackPages",
                "GVfs",
                "GVolumeMonitor",
                "GdkContentDeserializer",
                "GdkContentSerializer",
                "GdkDeviceTool",
                "GdkMonitor",
                "GtkColumnViewCell",
                "GtkColumnViewRow",
                "GtkColumnViewSorter",
                "GtkListHeader",
                "GtkListItem",
                "GtkPrintContext",
                "GtkSourceCompletionContext",
                "GtkSourceGutter",
                "GtkSourceGutterLines",
                "GtkSourceHover",
                "GtkSourceHoverContext",
                "GtkSourceHoverDisplay",
                "GtkSourceLanguage",
                "GtkSourceStyleScheme",
                "GtkTooltip",
                "GtkTreeSelection",
                "WebKitAutomationSession",
                "WebKitClipboardPermissionRequest",
                "WebKitColorChooserRequest",
                "WebKitDownload",
                "WebKitEditorState",
                "WebKitFaviconDatabase",
                "WebKitHitTestResult",
                "WebKitNavigationPolicyDecision",
                "WebKitOptionMenu",
                "WebKitPointerLockPermissionRequest",
                "WebKitSecurityManager",
                "WebKitWebResource",
                "WebKitWebsiteDataAccessPermissionRequest",
                "WebKitWindowProperties",
                "WebKitXRPermissionRequest",
            ].map((name) => `elements.push("${name}");`);

            const consumer = `import "@gtkx/jsx/adw";
                import "@gtkx/jsx/gtksource";
                import "@gtkx/jsx/webkit";
                import type { JSX } from "react";
                export const elements: (keyof JSX.IntrinsicElements)[] = [
                    "AdwStyleManager", "GtkCellAreaContext", "GtkSourceAnnotations", "GtkSourceCompletion",
                ];
                ${expectedLines(provided, !isOn).join("\n")}`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);
        },
    );

    it("keeps an element an app marks as lazy under future.v3ProvidedObjectErrors", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            jsx,
            userLazyElements: ["AdwLeafletPage"],
            future: { v3ProvidedObjectErrors: true },
        });

        const consumer = `import "@gtkx/jsx/adw";
            import type { JSX } from "react";
            export const elements: (keyof JSX.IntrinsicElements)[] = ["AdwLeafletPage"];
            // @ts-expect-error
            elements.push("AdwSqueezerPage");`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("types read-only properties holding a parent-owned object as elements of its class", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Adw-1"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });

        const imports =
            'import { createElement } from "react"; import * as Adw from "@gtkx/gi/adw"; ' +
            'import { AdwApplication, AdwStyleManager } from "@gtkx/jsx/adw"; import { GtkBox } from "@gtkx/jsx/gtk";';

        expect(
            diagnostics(
                directory.path,
                `${imports} export const app = createElement(AdwApplication, {
                    styleManager: createElement(AdwStyleManager, { colorScheme: Adw.ColorScheme.FORCE_DARK }),
                });`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports} export const app = createElement(AdwApplication, {
                    styleManager: Adw.StyleManager.getDefault(),
                });`,
            ),
        ).not.toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports} export const box = createElement(GtkBox, { parent: createElement(GtkBox) });`,
            ),
        ).not.toEqual([]);
    });

    it("leaves a read-only object a constructor takes to the app instead of typing it as parent-owned", async () => {
        using directory = createProject();

        const getPlayer = (owner: string) =>
            `<method name="get_player" c:identifier="watch_${owner}_get_player">
               <return-value transfer-ownership="none"><type name="Player" c:type="WatchPlayer*"/></return-value>
               <parameters>
                 <instance-parameter name="self" transfer-ownership="none"><type name="${upperFirst(owner)}"/></instance-parameter>
               </parameters>
             </method>
             <property name="player" transfer-ownership="none" getter="get_player"><type name="Player"/></property>`;

        const watcher = (name: string, members: string) =>
            `<class name="${upperFirst(name)}" c:type="Watch${upperFirst(name)}" parent="GObject.Object"
               glib:type-name="Watch${upperFirst(name)}" glib:get-type="watch_${name}_get_type">${members}</class>`;

        writeFileSync(
            join(directory.path, "Watch-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Watch" version="1.0" shared-library="libgobject-2.0.so.0"
                 c:identifier-prefixes="Watch" c:symbol-prefixes="watch">
                 ${watcher("player", "")}
                 ${watcher(
                     "adapter",
                     `<constructor name="new" c:identifier="watch_adapter_new">
                        <return-value transfer-ownership="full"><type name="Adapter" c:type="WatchAdapter*"/></return-value>
                        <parameters>
                          <parameter name="player" transfer-ownership="none"><type name="Player" c:type="WatchPlayer*"/></parameter>
                        </parameters>
                      </constructor>
                      ${getPlayer("adapter")}`,
                 )}
                 ${watcher("owner", getPlayer("owner"))}
               </namespace>
             </repository>`,
        );

        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Watch-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
            jsx,
        });

        const imports =
            'import { createElement } from "react"; import type * as Watch from "@gtkx/gi/watch"; ' +
            'import { WatchAdapter, WatchOwner, WatchPlayer } from "@gtkx/jsx/watch";';

        expect(
            diagnostics(
                directory.path,
                `${imports} export const owner = createElement(WatchOwner, { player: createElement(WatchPlayer) });`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports} export const adapter = createElement(WatchAdapter, { player: createElement(WatchPlayer) });`,
            ),
        ).not.toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports}
                declare module "@gtkx/jsx/watch" {
                    interface WatchAdapterProps {
                        player?: Watch.Player;
                    }
                }
                declare const player: Watch.Player;
                export const adapter = createElement(WatchAdapter, { player });`,
            ),
        ).toEqual([]);
    });

    it("deprecates the notify handlers and notify details of properties that cannot be read", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Tags-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Tags" version="1.0" shared-library="libgobject-2.0.so.0"
                 c:identifier-prefixes="Tags" c:symbol-prefixes="tags">
                 <class name="Tag" c:type="TagsTag" parent="GObject.Object" glib:type-name="TagsTag"
                   glib:get-type="tags_tag_get_type">
                   <property name="name" writable="1" transfer-ownership="none">
                     <doc xml:space="preserve">The name of the tag.</doc><type name="utf8" c:type="gchar*"/>
                   </property>
                   <property name="background" readable="0" writable="1" transfer-ownership="none">
                     <doc xml:space="preserve">The background color.</doc><type name="utf8" c:type="gchar*"/>
                   </property>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Tags-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi,
            jsx,
        });

        const docBefore = (storeDir: string, member: string) => {
            const declarations = readFileSync(join(realpathSync(storeDir), "tags", "tags.d.ts"), "utf8");
            const end = declarations.indexOf(member);

            return end === -1 ? undefined : declarations.slice(0, end).split("/**").at(-1);
        };

        const deprecation = "@deprecated Since 2.5.";
        expect(docBefore(jsx.storeDir, "onNotifyBackground?:")).toContain(deprecation);
        expect(docBefore(jsx.storeDir, "onNotifyName?:")).not.toContain("@deprecated");
        expect(docBefore(gi.storeDir, '"notify::background":')).toContain(deprecation);
        expect(docBefore(gi.storeDir, '"notify::name":')).not.toContain("@deprecated");

        expect(
            diagnostics(
                directory.path,
                `import { createElement } from "react";
                import { TagsTag } from "@gtkx/jsx/tags";
                export const tag = createElement(TagsTag, { onNotifyBackground: () => {}, onNotifyName: () => {} });`,
            ),
        ).toEqual([]);
    });

    it("types a default prop beside every controlled prop, inherited by the elements that implement it", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            jsx,
            userControlledProps: CONTROLLED_PROPS,
        });

        const declared = Object.entries(CONTROLLED_PROPS).flatMap(([type, props]) =>
            Object.keys(props).map(
                (prop) =>
                    `export type ${type}${upperFirst(prop)} = Pick<${type.startsWith("Adw") ? "adw" : "gtk"}.${type}Props, ` +
                    `"${defaultPropName(prop)}">;`,
            ),
        );

        expect(
            diagnostics(
                directory.path,
                [
                    'import type * as adw from "@gtkx/jsx/adw";',
                    'import type * as gtk from "@gtkx/jsx/gtk";',
                    ...declared,
                ].join("\n"),
            ),
        ).toEqual([]);

        const imports =
            'import { createElement } from "react"; import { AdwEntryRow, AdwSpinRow } from "@gtkx/jsx/adw"; ' +
            'import { GtkButton, GtkEntry, type GtkEntryProps, GtkSpinButton } from "@gtkx/jsx/gtk";';

        expect(
            diagnostics(
                directory.path,
                `${imports}
                export const entry = createElement(GtkEntry, { defaultText: "Hello" });
                export const entryRow = createElement(AdwEntryRow, { defaultText: "Hello" });
                export const spin = createElement(GtkSpinButton, { defaultValue: 3, defaultText: "3" });
                export const spinRow = createElement(AdwSpinRow, { defaultValue: 3 });
                export interface FieldProps extends GtkEntryProps { label: string }
                export const field = ({ label, ...props }: FieldProps) =>
                    createElement(GtkEntry, { ...props, text: label });`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports} export const entry = createElement(GtkEntry, { defaultText: 42 });`,
            ),
        ).not.toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports} export const button = createElement(GtkButton, { defaultLabel: "Hello" });`,
            ),
        ).not.toEqual([]);
    });

    it("types the default prop of a configured controlled prop and refuses an unwritable one", async () => {
        using directory = createProject();

        const generate = (controlledProps: Record<string, ControlledProp>) =>
            generateBindings({
                cwd: directory.path,
                config: {
                    applicationId: "org.gtkx.Controlled",
                    elements: { config: { GtkScaleButton: { controlledProps } } },
                },
            });

        await expect(generate({ level: { signal: "value-changed" } })).rejects.toThrow();
        await expect(generate({ active: { signal: "notify::active" } })).rejects.toThrow();
        await expect(generate({ cssName: { signal: "notify::css-name" } })).rejects.toThrow();
        await generate({ value: { signal: "value-changed" } });

        const imports =
            'import { createElement } from "react"; import { GtkScaleButton, GtkVolumeButton } from "@gtkx/jsx/gtk";';

        expect(
            diagnostics(
                directory.path,
                `${imports}
                export const button = createElement(GtkScaleButton, { defaultValue: 0.5 });
                export const volume = createElement(GtkVolumeButton, { defaultValue: 0.5 });`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(
                directory.path,
                `${imports} export const button = createElement(GtkScaleButton, { defaultValue: "loud" });`,
            ),
        ).not.toEqual([]);
    });

    it("refuses a configured controlled prop whose type, signals or props do not exist", async () => {
        using directory = createProject();

        const generate = (types: Record<string, Record<string, ControlledProp>>) =>
            generateBindings({
                cwd: directory.path,
                config: {
                    applicationId: "org.gtkx.ControlledNames",
                    elements: {
                        config: Object.fromEntries(
                            Object.entries(types).map(([typeName, controlledProps]) => [typeName, { controlledProps }]),
                        ),
                    },
                },
            });

        await generate({
            GtkScaleButton: {
                value: {
                    signal: "notify::value",
                    reportedBy: ["value_changed", "popdown", "notify"],
                    enabledBy: "sensitive",
                },
            },
            GtkEditable: { text: { signal: "changed", reportedBy: ["show"], enabledBy: "sensitive" } },
            GtkTextBuffer: { text: { signal: "changed", enabledBy: "editable" } },
            GtkPopover: { visible: { signal: "closed", enabledBy: ["autohide", "canFocus"] } },
            GtkPaned: { position: { signal: "notify::position", range: ["minPosition", "maxPosition"] } },
            GtkNotebook: { page: { signal: "notify::page", positionIn: "pages" } },
            GtkWindow: {
                visible: {
                    signal: "notify::visible",
                    refusedSignal: "close-request",
                    refusedUnless: "hideOnClose",
                },
            },
        });

        await expect(generate({ GtkScaleButon: { value: { signal: "value-changed" } } })).rejects.toThrow();
        await expect(generate({ GtkScaleButton: { value: { signal: "value-change" } } })).rejects.toThrow();
        await expect(generate({ GtkScaleButton: { value: { signal: "notify::valu" } } })).rejects.toThrow();

        await expect(
            generate({ GtkScaleButton: { value: { signal: "value-changed", reportedBy: ["popdwn"] } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkScaleButton: { value: { signal: "value-changed", refusedSignal: "close-request" } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkScaleButton: { value: { signal: "value-changed", enabledBy: "sensitve" } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkPopover: { visible: { signal: "closed", enabledBy: ["autohide", "canFocs"] } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkTextBuffer: { text: { signal: "changed", enabledBy: "editble" } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkPaned: { position: { signal: "notify::position", range: ["minPosition", "maxPositon"] } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkNotebook: { page: { signal: "notify::page", positionIn: "pags" } } }),
        ).rejects.toThrow();

        await expect(
            generate({ GtkWindow: { visible: { signal: "notify::visible", refusedUnless: "hideOnClos" } } }),
        ).rejects.toThrow();
    });

    it("types configured element props from a module relative to the project root", async () => {
        using directory = createProject();
        mkdirSync(join(directory.path, "src"));
        writeFileSync(join(directory.path, "src", "props.ts"), "export type CaptionProps = { caption?: string };");

        await generateBindings({
            cwd: directory.path,
            config: {
                applicationId: "org.gtkx.Props",
                elements: { config: { GtkButton: { props: { module: "./src/props.ts", export: "CaptionProps" } } } },
            },
        });

        const imports = 'import { createElement } from "react"; import { GtkButton } from "@gtkx/jsx/gtk";';

        expect(
            diagnostics(
                directory.path,
                `${imports} export const button = createElement(GtkButton, { caption: "Hi" });`,
            ),
        ).toEqual([]);

        expect(
            diagnostics(directory.path, `${imports} export const button = createElement(GtkButton, { caption: 42 });`),
        ).not.toEqual([]);
    });

    it("relates the props of generic elements when the props of an element are a union", async () => {
        using directory = createProject();
        mkdirSync(join(directory.path, "src"));

        writeFileSync(
            join(directory.path, "src", "props.ts"),
            `export type FaceProps =
                | { face: "text"; caption: string; glyph?: never }
                | { face: "picture"; glyph: string };`,
        );

        await generateBindings({
            cwd: directory.path,
            config: {
                applicationId: "org.gtkx.UnionProps",
                elements: { config: { GtkButton: { props: { module: "./src/props.ts", export: "FaceProps" } } } },
            },
        });

        const consumer = `import { type ComponentProps, createElement, type ElementType } from "react";
            import { GtkButton } from "@gtkx/jsx/gtk";
            declare const mount: <T extends ElementType>(props: ComponentProps<T>) => void;
            export const relay = <T extends ElementType>(props: ComponentProps<T>) => mount(props);
            export const button: ComponentProps<"GtkButton"> = { face: "text", caption: "Hi", hexpand: true };
            // @ts-expect-error
            export const mistyped: ComponentProps<"GtkButton"> = { face: "text", caption: 42 };
            export const text = createElement(GtkButton, { face: "text", caption: "Hi" });
            // @ts-expect-error
            export const mixed = createElement(GtkButton, { face: "text", caption: "Hi", glyph: "go-home" });`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("keeps the bindings of a project that moves to another folder", async () => {
        using directory = createProject();
        using destination = mkdtempDisposableSync(join(tmpdir(), "gtkx-codegen-moved-"));
        const moved = join(destination.path, "projects/app");
        mkdirSync(join(directory.path, "gir"));
        mkdirSync(join(directory.path, "src"));
        writeFileSync(join(directory.path, "src/props.ts"), "export type CaptionProps = { caption?: string };");

        writeFileSync(
            join(directory.path, "gir/Program-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Program" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Program" c:symbol-prefixes="program">
                 <constant name="MAJOR" value="1" c:type="PROGRAM_MAJOR"><type name="gint" c:type="gint"/></constant>
               </namespace>
             </repository>`,
        );

        const generate = (cwd: string) =>
            generateBindings({
                cwd,
                config: {
                    applicationId: "org.gtkx.Moved",
                    libraries: ["Program-1.0"],
                    girPath: ["gir"],
                    elements: {
                        config: { GtkButton: { props: { module: "./src/props.ts", export: "CaptionProps" } } },
                    },
                },
            });

        const caption = (value: string) =>
            `import { MAJOR } from "@gtkx/gi/program"; import { createElement } from "react";
            import { GtkButton } from "@gtkx/jsx/gtk";
            export const button = createElement(GtkButton, { caption: ${value}, marginTop: MAJOR });`;

        expect((await generate(directory.path)).isRegenerated).toBe(true);
        mkdirSync(dirname(moved));
        renameSync(directory.path, moved);
        expect((await generate(moved)).isRegenerated).toBe(false);
        expect(diagnostics(moved, caption('"Hi"'))).toEqual([]);
        expect(diagnostics(moved, caption("42"))).not.toEqual([]);
        const gir = join(moved, "gir/Program-1.0.gir");
        writeFileSync(gir, readFileSync(gir, "utf8").replace("MAJOR", "MINOR"));
        expect((await generate(moved)).isRegenerated).toBe(true);
    });

    it("binds the GIR files of the installed Glitter before the project's own only with glitter", async () => {
        using directory = createProject();

        const gir = (nullability: string) => `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Program" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Program" c:symbol-prefixes="program">
                 <function name="set_name" c:identifier="g_set_prgname">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="name" transfer-ownership="none"${nullability}>
                       <type name="utf8" c:type="const gchar*"/>
                     </parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`;

        await expect(generateBindings({ cwd: directory.path, config: { glitter: true } })).rejects.toThrow();
        installGlitter(directory.path, "50.99.0", { "Adw-1": "gir" });

        writeFileSync(
            join(directory.path, "node_modules", GLITTER_PLATFORM, "gir/Program-1.0.gir"),
            gir(' nullable="1"'),
        );

        writeFileSync(join(directory.path, "Program-1.0.gir"), gir(""));

        const generate = (config: Pick<Config, "future" | "glitter">) =>
            generateBindings({
                cwd: directory.path,
                config: { libraries: ["Program-1.0"], girPath: [directory.path], ...config },
            });

        const source = 'import { setName } from "@gtkx/gi/program"; setName(null);';
        await generate({ glitter: true });
        expect(diagnostics(directory.path, source)).toEqual([]);
        await generate({ glitter: false, future: { v3UseGlitter: true } });
        expect(diagnostics(directory.path, source)).not.toEqual([]);
        await generate({ future: { v3UseGlitter: true } });
        expect(diagnostics(directory.path, source)).toEqual([]);
    });

    it("binds the methods of GioUnix's classes and nullable results from Glitter's GIR files", async () => {
        using directory = createProject();
        const desktopFile = join(directory.path, "org.example.App.desktop");
        writeFileSync(desktopFile, "[Desktop Entry]\nType=Application\nName=App\nExec=env\n");

        symlinkSync(
            realpathSync(join(workspace, "node_modules/@gtkx/glitter")),
            join(directory.path, "node_modules/@gtkx/glitter"),
            "dir",
        );

        await generateBindings({ cwd: directory.path, config: { glitter: true, libraries: ["GioUnix-2.0"] } });

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            import * as GioUnix from "@gtkx/gi/giounix";
            import * as Pango from "@gtkx/gi/pango";
            const info = GioUnix.DesktopAppInfo.newFromFilename(${JSON.stringify(desktopFile)});
            const stream = GioUnix.InputStream.new(0, false);
            // @ts-expect-error GioUnix has this class
            void Gio.DesktopAppInfo;
            null satisfies ReturnType<Gio.DBusInterface["getInfo"]>;
            null satisfies ReturnType<Pango.FontMap["getFamily"]>;
            console.log(JSON.stringify({
                file: info?.getFilename(),
                descriptor: stream.getFd(),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ file: desktopFile, descriptor: 0 });
    });

    it("binds the listed libraries that Glitter has from its GIR files, also for projects that list different ones", async () => {
        using directory = createProject();
        const consumer = createNestedProject(join(directory.path, "consumer"));

        installGlitter(directory.path, "50.99.0", {
            "Adw-1": "gir",
            "GtkSource-5": "gtksourceview/share/gir-1.0",
            "Vte-3.91": "vte/share/gir-1.0",
        });

        await generateBindings({ cwd: directory.path, config: { glitter: true, libraries: ["GtkSource-5"] } });
        await generateBindings({ cwd: consumer, config: { glitter: true, libraries: ["Vte-3.91"] } });
        const { gi } = resolveStore(directory.path);

        for (const module of ["gtksource", "vte"]) {
            expect(readFileSync(join(gi.linkDir, module, `${module}.d.ts`), "utf8")).toContain("getGlitterName");
        }
    });

    it("binds a library that Glitter has from its GIR files for a project that reaches it through others", async () => {
        using directory = createProject();
        installGlitter(directory.path, "50.99.0", { "Adw-1": "gir", "GtkSource-5": "gtksourceview/share/gir-1.0" });
        writeProgramGir(join(directory.path, "gir"), "Editor-1.0", "Speller-1.0");
        writeProgramGir(join(directory.path, "gir"), "Speller-1.0", "GtkSource-5");

        await generateBindings({
            cwd: directory.path,
            config: { glitter: true, libraries: ["Editor-1.0"], girPath: ["gir"] },
        });

        const { gi } = resolveStore(directory.path);
        expect(readFileSync(join(gi.linkDir, "gtksource/gtksource.d.ts"), "utf8")).toContain("getGlitterName");
    });

    it("shares the store only between projects that have the same release of Glitter installed", async () => {
        using directory = createProject();
        const consumer = createNestedProject(join(directory.path, "consumer"));
        const generate = (cwd: string, glitter = true) => generateBindings({ cwd, config: { glitter } });
        installGlitter(directory.path, "50.99.0", { "Adw-1": "gir" });
        await generate(directory.path);
        await generate(consumer);
        installGlitter(consumer, "50.99.0", { "Adw-1": "gir" });
        await generate(consumer);
        await expect(generate(consumer, false)).rejects.toThrow();
        installGlitter(consumer, "50.98.0", { "Adw-1": "gir" });
        await expect(generate(consumer)).rejects.toThrow();
    });

    it("needs a pkg-config that knows GObject Introspection only without Glitter", async () => {
        using directory = createProject();
        const packages = join(directory.path, "pkgconfig");
        const girPath = resolveGirPath(undefined, directory.path);
        installGlitter(directory.path, "50.99.0", { "Adw-1": "gir" });
        mkdirSync(packages);
        vi.stubEnv("PKG_CONFIG_LIBDIR", packages);
        vi.stubEnv("PKG_CONFIG_PATH", "");

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        const generate = (glitter: boolean) => generateBindings({ cwd: directory.path, config: { girPath, glitter } });
        await expect(generate(true)).resolves.toMatchObject({ isRegenerated: true });
        await expect(generate(true)).resolves.toMatchObject({ isRegenerated: false });
        await expect(generate(false)).rejects.toThrow();
    });

    it("points relative documentation links at the library's manual and drops those of an unknown manual", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Manual-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Manual" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Manual" c:symbol-prefixes="manual">
                 <function name="name" c:identifier="g_get_prgname">
                   <doc xml:space="preserve">Follows [the tutorial](tutorial.html#first-steps) and [GLib](https://docs.gtk.org/glib/).</doc>
                   <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Manual-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = (namespace: string) =>
            readFileSync(join(realpathSync(gi.storeDir), namespace, `${namespace}.d.ts`), "utf8");

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        const page = reference.lookup("Manual.name");
        const followed = "Follows the tutorial and [GLib](https://docs.gtk.org/glib/).";
        expect(declarations("manual")).toContain(followed);
        expect(page.outcome === "page" ? page.markdown : "").toContain(followed);
        expect(declarations("glib")).toContain("](https://docs.gtk.org/glib/running.html");
        expect(declarations("glib")).not.toMatch(/\]\([\w.-]+\.html/);
    });

    it("points relative documentation images at the library's manual and keeps the alternative text of the rest", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Pictures-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="Gio" version="2.0"/>
               <namespace name="Pictures" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Pictures" c:symbol-prefixes="pictures">
                 <function name="name" c:identifier="g_get_prgname">
                   <doc xml:space="preserve">Shows ![a diagram](diagram.png) beside ![a logo](https://example.org/logo.png).

![](blank.png)</doc>
                   <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Pictures-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = (namespace: string) =>
            readFileSync(join(realpathSync(gi.storeDir), namespace, `${namespace}.d.ts`), "utf8");

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (name: string) => {
            const result = reference.lookup(name);

            return result.outcome === "page" ? result.markdown : "";
        };

        const shown = "Shows a diagram beside ![a logo](https://example.org/logo.png).";
        const relativeImage = /!\[[^\]]*\]\((?![a-z]+:)/;

        for (const documentation of [declarations("pictures"), page("Pictures.name")]) {
            expect(documentation).toContain(shown);
            expect(documentation).not.toContain("blank.png");
        }

        for (const documentation of [declarations("gio"), page("Gio.MenuModel")]) {
            expect(documentation).toContain("![](https://docs.gtk.org/gio/menu-example.png)");
            expect(documentation).not.toMatch(relativeImage);
        }
    });

    it("names parameters in function, callback and virtual method descriptions as the declarations do", async () => {
        using directory = createProject();
        const text = `<type name="utf8" c:type="const char*"/>`;
        const nothing = `<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>`;
        const source = `<type name="Source" c:type="ParamsSource*"/>`;
        const targetArea = `<parameter name="target_area" transfer-ownership="none">${text}</parameter>`;

        writeFileSync(
            join(directory.path, "Params-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Params" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Params" c:symbol-prefixes="params">
                 <callback name="VisitFunc" c:type="ParamsVisitFunc">
                   <doc xml:space="preserve">Visits @visited_item.</doc>
                   ${nothing}
                   <parameters><parameter name="visited_item" transfer-ownership="none">${text}</parameter></parameters>
                 </callback>
                 <function name="guess" c:identifier="g_get_prgname">
                   <doc xml:space="preserve">Guesses from @file_name and sets @result_uncertain when unsure.</doc>
                   <return-value transfer-ownership="none">${text}</return-value>
                   <parameters>
                     <parameter name="file_name" transfer-ownership="none">${text}</parameter>
                     <parameter name="result_uncertain" direction="out" caller-allocates="0" transfer-ownership="full">
                       <type name="gboolean" c:type="gboolean*"/>
                     </parameter>
                   </parameters>
                 </function>
                 <class name="Source" c:type="ParamsSource" parent="GObject.Object" glib:type-name="ParamsSource"
                   glib:get-type="params_source_get_type" glib:type-struct="SourceClass">
                   <virtual-method name="fill">
                     <doc xml:space="preserve">Fills @target_area.</doc>
                     ${nothing}
                     <parameters><instance-parameter name="self" transfer-ownership="none">${source}</instance-parameter>${targetArea}</parameters>
                   </virtual-method>
                 </class>
                 <record name="SourceClass" c:type="ParamsSourceClass" glib:is-gtype-struct-for="Source">
                   <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
                   <field name="fill"><callback name="fill">
                     ${nothing}
                     <parameters><parameter name="self" transfer-ownership="none">${source}</parameter>${targetArea}</parameters>
                   </callback></field>
                 </record>
               </namespace>
             </repository>`,
        );

        const libraries = ["Params-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });
        const declarations = readFileSync(join(realpathSync(gi.storeDir), "params", "params.d.ts"), "utf8");
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const pages = ["Params.guess", "Params.VisitFunc", "Params.Source"].map((name) => {
            const result = reference.lookup(name);

            return result.outcome === "page" ? result.markdown : "";
        });

        const named = [
            "Guesses from `fileName` and sets `resultUncertain` when unsure.",
            "Visits `visitedItem`.",
            "Fills `targetArea`.",
        ];

        for (const [index, sentence] of named.entries()) {
            expect(declarations).toContain(sentence);
            expect(pages[index]).toContain(sentence);
        }

        expect(pages.join("\n")).not.toMatch(/file_name|result_uncertain|visited_item|target_area/);

        expect(reference.symbols({ namespace: "Params" }).map((symbol) => symbol.summary)).toContain(
            "Guesses from fileName and sets resultUncertain when unsure.",
        );
    });

    it("renders documentation links with the names the bindings generate and C names for the rest", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const declarations = (namespace: string) =>
            readFileSync(join(realpathSync(gi.storeDir), namespace, `${namespace}.d.ts`), "utf8");

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (name: string) => {
            const result = reference.lookup(name);

            return result.outcome === "page" ? result.markdown : "";
        };

        for (const documentation of [declarations("gio"), page("Gio.Application") + page("Gio.Task")]) {
            expect(documentation).toContain("`Gio.Application.vfuncLocalCommandLine()`");
            expect(documentation).not.toContain("`Gio.Application.localCommandLine()`");
            expect(documentation).toContain("`g_task_run_in_thread()`");
            expect(documentation).not.toContain("`Gio.Task.runInThread()`");
        }

        expect(declarations("gio")).toContain("`Gio.FileEnumerator.getChild()`");
        expect(declarations("gio")).not.toContain("`FileEnumerator.getChild()`");
        expect(declarations("glib")).toContain("`GLib.ioAddWatch()`");
        expect(declarations("glib")).not.toContain("`GLib.ioAddWatchFull()`");
    });

    it("keeps the fragments of the URLs a library's documentation holds", async () => {
        using directory = createProject();

        const sentence =
            "Follows [the keys](https://example.org/aria/#aria-keys), <https://example.org/spec/#blending> and " +
            "https://example.org/wiki/Mode_(music)#notes.";

        writeFileSync(
            join(directory.path, "Fragments-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <namespace name="Fragments" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Fragments" c:symbol-prefixes="fragments">
                 <function name="name" c:identifier="g_get_prgname">
                   <doc xml:space="preserve">${sentence.replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</doc>
                   <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
                 </function>
               </namespace>
             </repository>`,
        );

        const libraries = ["Fragments-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });
        const page = loadApiReference({ libraries, girPath, resolveFrom: directory.path }).lookup("Fragments.name");

        expect(readFileSync(join(realpathSync(gi.storeDir), "fragments", "fragments.d.ts"), "utf8")).toContain(
            sentence,
        );

        expect(page.outcome === "page" ? page.markdown : "").toContain(sentence);
    });

    it("names the symbols and signals documentation refers to as the reader of the bindings or the elements does", async () => {
        using directory = createProject();
        const nothing = `<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>`;

        const instance = `<parameters>
            <instance-parameter name="self" transfer-ownership="none"><type name="Source" c:type="RefsSource*"/></instance-parameter>
        </parameters>`;

        const documentation = `Fills with refs_source_fill() or \`refs_source_fill()\` in a #RefsMode such as %REFS_MODE_ALL,
at most %REFS_LIMIT times, but not with refs_source_drop().

Some #RefsSources have a #RefsSource:menu-model and emit #RefsSource::setup-menu, or [signal@Source::setup-menu].`;

        writeFileSync(
            join(directory.path, "Refs-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Refs" version="1.0" shared-library="libgobject-2.0.so.0"
                 c:identifier-prefixes="Refs" c:symbol-prefixes="refs">
                 <constant name="LIMIT" value="3" c:type="REFS_LIMIT"><type name="gint" c:type="gint"/></constant>
                 <enumeration name="Mode" c:type="RefsMode">
                   <member name="all" value="0" c:identifier="REFS_MODE_ALL"/>
                 </enumeration>
                 <class name="Source" c:symbol-prefix="source" c:type="RefsSource" parent="GObject.Object"
                   glib:type-name="RefsSource" glib:get-type="refs_source_get_type">
                   <doc xml:space="preserve">${documentation}</doc>
                   <method name="fill" c:identifier="refs_source_fill">
                     <doc xml:space="preserve">Emits #RefsSource::setup-menu once.</doc>
                     ${nothing}${instance}
                   </method>
                   <method name="drop" c:identifier="refs_source_drop" introspectable="0">${nothing}${instance}</method>
                   <method name="copy" c:identifier="refs_source_copy">
                     <return-value transfer-ownership="full">
                       <doc xml:space="preserve">A copy. The returned #RefsSource should be freed with g_object_unref().</doc>
                       <type name="Source" c:type="RefsSource*"/>
                     </return-value>${instance}
                   </method>
                   <property name="menu-model" writable="1" transfer-ownership="none"><type name="utf8" c:type="gchar*"/></property>
                   <glib:signal name="setup-menu" when="last">${nothing}</glib:signal>
                 </class>
               </namespace>
             </repository>`,
        );

        const libraries = ["Refs-1.0"];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries, girPath, gi, jsx });

        const declarations = (storeDir: string) =>
            readFileSync(join(realpathSync(storeDir), "refs", "refs.d.ts"), "utf8").replaceAll(/\n\s*\* ?/g, "\n");

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (name: string) => {
            const result = reference.lookup(name);

            return result.outcome === "page" ? result.markdown : "";
        };

        const named = (setupMenu: string, linkedSetupMenu: string) =>
            `Fills with \`Refs.Source.fill()\` or \`Refs.Source.fill()\` in a \`Refs.Mode\` such as \`Refs.Mode.ALL\`,
at most \`Refs.LIMIT\` times, but not with \`refs_source_drop()\`.

Some \`Refs.Source\`s have a \`Refs.Source.menuModel\` and emit \`${setupMenu}\`, or \`${linkedSetupMenu}\`.`;

        for (const bindings of [declarations(gi.storeDir), page("Refs.Source")]) {
            expect(bindings).toContain(named("Refs.Source::setup-menu", "Source::setup-menu"));
            expect(bindings).toContain("Emits `Refs.Source::setup-menu` once.");
            expect(bindings).toContain("A copy.");
            expect(bindings).not.toContain("freed");
        }

        for (const elements of [declarations(jsx.storeDir), page("RefsSource")]) {
            expect(elements).toContain(named("Refs.Source.onSetupMenu", "Source.onSetupMenu"));
        }

        expect(page("RefsSource")).toContain("Emits `Refs.Source.onSetupMenu` once.");
    });

    it("points to the texture downloader where GTK's documentation refers to the omitted Gdk.Texture.download", () => {
        const reference = loadApiReference({
            libraries: ["Gdk-4.0"],
            girPath: resolveGirPath(undefined, workspace),
            resolveFrom: workspace,
        });

        const page = reference.lookup("Gdk.Texture", "class");
        const markdown = page.outcome === "page" ? page.markdown : "";
        expect(markdown).toContain("`Gdk.TextureDownloader.downloadBytes()`");
        expect(markdown).not.toContain("gdk_texture_download()");
    });

    it("says what an accept handler and an override of vfuncWriteMimeTypeAsync must do beyond GTK's text", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        const libraries = ["Gtk-4.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries, girPath, gi, jsx });

        const { shown: [provider, target, asyncTarget, signals, asyncSignals] = [] } = propDocumentation(
            directory.path,
            `import type { ContentProvider } from "@gtkx/gi/gdk";
            import type { DropTargetAsyncSignals, DropTargetSignals } from "@gtkx/gi/gtk";
            import type { GtkDropTargetAsyncProps, GtkDropTargetProps } from "@gtkx/jsx/gtk";
            export declare const shown: (
                provider: ContentProvider,
                target: GtkDropTargetProps,
                asyncTarget: GtkDropTargetAsyncProps,
                signals: DropTargetSignals,
                asyncSignals: DropTargetAsyncSignals,
            ) => void;`,
        );

        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const page = (symbol: string) => {
            const result = reference.lookup(symbol);

            return result.outcome === "page" ? result.markdown : "";
        };

        for (const documentation of [
            provider?.vfuncWriteMimeTypeAsync,
            page("Gdk.ContentProvider.vfuncWriteMimeTypeAsync"),
        ]) {
            expect(documentation).toMatch(/The given `stream` will not be closed[^]*must close `stream`/);
        }

        for (const documentation of [
            target?.onAccept,
            asyncTarget?.onAccept,
            signals?.accept,
            asyncSignals?.accept,
            page("GtkDropTarget"),
            page("GtkDropTargetAsync"),
            page("Gtk.DropTarget"),
            page("Gtk.DropTargetAsync"),
        ]) {
            expect(documentation).toContain("replaces GTK's check");
        }
    });

    it("indexes upstream class, function and documentation contracts", () => {
        const reference = loadApiReference({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, workspace),
            resolveFrom: workspace,
        });

        expect(reference.lookup("Gio.File", "interface")).toMatchObject({ outcome: "page", symbol: { name: "File" } });
        expect(reference.lookup("Gio.DoesNotExist")).toMatchObject({ outcome: "notFound" });
        const domainPage = reference.lookup("Gio.DBusError");

        expect(domainPage.outcome === "page" ? domainPage.markdown : "").toContain(
            "| `Gio.DBusError.getRemoteError()` | `Gio.dbusErrorGetRemoteError()` |",
        );

        expect(reference.symbols({ namespace: "Gio", kinds: ["class"] })).toEqual(
            expect.arrayContaining([expect.objectContaining({ name: "Application" })]),
        );

        expect(reference.search({ query: "replaceContentsAsync" })[0]).toMatchObject({
            namespace: "Gio",
            name: "File.replaceContentsAsync",
            kind: "method",
        });

        expect(reference.search({ query: "Gio.Application.act", kinds: ["signal"] })).toEqual([
            expect.objectContaining({ name: "Application.activate", kind: "signal" }),
        ]);

        const member = reference.lookup("Gio.File.replaceContentsAsync");
        const memberPage = member.outcome === "page" ? member.markdown : "";
        expect(memberPage).toContain("### `replaceContentsAsync`");
        expect(memberPage).not.toContain("### `loadContentsAsync`");
        expect(reference.lookup("Gio.Application.activate")).toMatchObject({ outcome: "ambiguous" });
        const inherited = reference.lookup("Gio.MemoryInputStream.close", "method");
        expect(inherited).toMatchObject({ outcome: "page", symbol: { name: "InputStream.close" } });

        expect(inherited.outcome === "page" ? inherited.markdown : "").toContain(
            "`Gio.MemoryInputStream` inherits it from `Gio.InputStream`.",
        );

        expect(reference.lookup("GObject.ObjectClass")).toMatchObject({ outcome: "page", symbol: { kind: "record" } });

        expect(reference.lookup("Gio.$Application")).toMatchObject({
            outcome: "page",
            symbol: { name: "Application", kind: "class" },
        });

        expect(reference.lookup("Gio.$File")).toMatchObject({ outcome: "page", symbol: { kind: "interface" } });
        expect(reference.lookup("GObject.$ObjectClass")).toMatchObject({ outcome: "page", symbol: { kind: "record" } });
        expect(reference.lookup("Gio.$ApplicationFlags")).toMatchObject({ outcome: "page", symbol: { kind: "enum" } });
        expect(reference.lookup("Gio.$busOwnName")).toMatchObject({ outcome: "notFound" });

        expect(reference.search({ query: "listProperties" })).toEqual(
            expect.arrayContaining([expect.objectContaining({ name: "ObjectClass.listProperties", kind: "method" })]),
        );

        expect(reference.lookup("Gio.ApplicationClass")).toMatchObject({ outcome: "page", symbol: { kind: "record" } });

        expect(reference.lookup("GSimpleAction.enabled")).toMatchObject({
            outcome: "page",
            symbol: { name: "SimpleAction.enabled", kind: "property" },
        });

        expect(reference.lookup("GMemoryInputStream.close", "method")).toMatchObject({
            outcome: "page",
            symbol: { name: "InputStream.close" },
        });

        expect(reference.search({ query: "GSimpleAction.enab" })).toEqual([
            expect.objectContaining({ name: "SimpleAction.enabled", kind: "property" }),
        ]);
    });

    it("documents the members the bindings declare beyond the GIR entries", () => {
        const reference = loadApiReference({
            libraries: ["Gtk-4.0"],
            girPath: resolveGirPath(undefined, workspace),
            resolveFrom: workspace,
        });

        const member = (query: string) => {
            const result = reference.lookup(query);

            return result.outcome === "page"
                ? { kind: result.symbol.kind, markdown: result.markdown }
                : { kind: result.outcome, markdown: "" };
        };

        const expectMember = (query: string, kind: string, ...excerpts: string[]) => {
            const found = member(query);
            expect(found.kind).toBe(kind);

            for (const excerpt of excerpts) {
                expect(found.markdown).toContain(excerpt);
            }
        };

        expectMember(
            "GObject.Object.connect",
            "method",
            "connect<TThis extends object, K extends SignalName<TThis>>(this: TThis & " +
                'SignalMethodReceiver<TThis, "connect">, signal: K, handler: TypedSignalHandler<TThis, K>, ' +
                "isAfter?: boolean): SignalHandlerId\n",
            "The handler receives the arguments the signal lists, without the emitting instance first",
        );

        expectMember("GObject.Object.emit", "method", "sigName: K, ...args: SignalEmitArguments<TThis, K>):");
        expectMember("Gtk.Button.connect", "method", "`Gtk.Button` inherits it from `GObject.Object`.");
        expectMember("GObject.ParamSpec.name", "field", "`string | null` · read-only\n\nname of this parameter");

        expectMember(
            "GObject.ParamSpecInt.minimum",
            "field",
            "`number` · read-only\n\nminimum value for the property specified",
        );

        expectMember("GLib.Error.name", "property", 'get name(): string\n```\n\nAlways `"GLib.Error"`');
        expectMember("Gtk.Widget.vfuncSnapshot", "vfunc", "vfuncSnapshot(snapshot: Gtk.Snapshot): void\n");

        expectMember(
            "Gio.ListModel.vfuncGetItem",
            "vfunc",
            "vfuncGetItem(position: number): NativeInstance<GObject.Object> | null\n",
        );

        expectMember(
            "Gtk.Button.constructor",
            "constructor",
            "constructor(props?: Gtk.ButtonConstructorProps)\n```\n\n`new Gtk.Button(props)` creates an instance and sets the properties",
        );

        expectMember(
            "Gdk.RGBA.constructor",
            "constructor",
            "constructor(props?: Gdk.RGBAConstructorProps)\n```\n\n`new Gdk.RGBA(props)` creates an instance and sets the fields",
        );

        expectMember(
            "GLib.MainLoop.constructor",
            "constructor",
            "constructor(context: GLib.MainContext | null, isRunning: boolean)\n```\n\n" +
                "Creates a new `GLib.MainLoop` structure.\n\n" +
                "`new GLib.MainLoop(...)` calls `GLib.MainLoop.new(...)` with the same arguments.",
        );

        expectMember("GObject.ParamSpec.__type__", "property", "__type__: GObject.Type\n");
        expectMember("Gdk.RGBA.__type__", "property", "__type__: bigint\n");
        expectMember("Gio.ListModel.__type__", "property", "__type__: bigint\n");

        expectMember(
            "Gtk.Orientation.HORIZONTAL",
            "value",
            "### `HORIZONTAL`\n\n`0`\n\nThe element is in horizontal orientation.",
        );

        expectMember("Gio.DBusError.FAILED", "value", "### `FAILED`\n\n`0`\n");

        expectMember(
            "Gio.DBusError.getRemoteError",
            "staticMethod",
            "getRemoteError(error: GLib.Error): string | null\n",
        );

        expect(reference.search({ query: "Widget.vfuncSnap", kinds: ["vfunc"] })).toEqual([
            expect.objectContaining({ name: "Widget.vfuncSnapshot", kind: "vfunc" }),
        ]);

        expect(reference.search({ query: "Orientation.VERT", kinds: ["value"] })).toEqual([
            expect.objectContaining({ name: "Orientation.VERTICAL", kind: "value" }),
        ]);

        expect(reference.search({ query: "Object.connect", namespace: "GObject" })).toEqual(
            expect.arrayContaining([expect.objectContaining({ name: "Object.connect", kind: "method" })]),
        );

        const domain = reference.lookup("Gio.DBusError");
        const domainPage = domain.outcome === "page" ? domain.markdown : "";
        expect(domainPage).toContain("| `Gio.DBusError.getRemoteError()` | `Gio.dbusErrorGetRemoteError()` |");
        expect(domainPage).not.toContain("### `getRemoteError`");
    });

    it("documents the types the bindings declare beside a class, interface or record", () => {
        const reference = loadApiReference({
            libraries: ["Gtk-4.0"],
            girPath: resolveGirPath(undefined, workspace),
            resolveFrom: workspace,
        });

        const found = (query: string) => {
            const result = reference.lookup(query);

            return result.outcome === "page"
                ? { kind: result.symbol.kind, markdown: result.markdown }
                : { kind: result.outcome, markdown: "" };
        };

        for (const name of [
            "Gtk.ButtonProperties",
            "Gtk.ButtonWritableProperties",
            "Gtk.ButtonSignals",
            "Gtk.ButtonSignalEmit",
            "Gtk.EditablePropertiesMap",
            "Gio.ListModelImpl",
            "ButtonConstructorProps",
        ]) {
            expect(found(name).kind).toBe("alias");
        }

        expect(found("Gtk.ButtonConstructorProps").markdown).toContain(
            "The properties that `props` sets when a `Gtk.Button` is constructed.\n\n" +
                '```ts\nimport * as Gtk from "@gtkx/gi/gtk";\n```\n\n' +
                "```ts\ninterface ButtonConstructorProps extends Gtk.WidgetConstructorProps {\n",
        );

        expect(found("Gdk.RGBAConstructorProps").markdown).toContain(
            "The fields that `props` sets when a `Gdk.RGBA` is constructed.",
        );

        expect(found("Gtk.Orientation.__type__").kind).toBe("property");

        expect(found("Gtk.Orientation.__type__").markdown).toContain(
            "readonly __type__: bigint\n```\n\nGType the enumeration or flags type is registered under.",
        );

        expect(found("Gtk.Orientation").markdown).toContain("## Properties\n\n### `__type__`");

        for (const name of ["Gtk.ButtonImpl", "Gtk.WidgetImpl", "Gtk.ButtonConstructorProps.label"]) {
            expect(found(name).kind).toBe("notFound");
        }
    });

    it("lists only the constructors a class or record has in its Constructors intro", () => {
        const reference = loadApiReference({
            libraries: ["Gtk-4.0"],
            girPath: resolveGirPath(undefined, workspace),
            resolveFrom: workspace,
        });

        const page = (query: string) => {
            const result = reference.lookup(query);

            return result.outcome === "page" ? result.markdown : "";
        };

        expect(page("GObject.Object.newv")).toContain(
            "`new GObject.Object(...)` runs `constructor`. " +
                "Static constructors are called on the class, as in `GObject.Object.newv(...)`.",
        );

        expect(page("GObject.Object")).not.toContain("`GObject.Object.new(...)`");

        expect(page("Gtk.Button")).toContain(
            "`new Gtk.Button(...)` runs `constructor`. " +
                "Static constructors are called on the class, as in `Gtk.Button.new(...)`.",
        );

        expect(page("GLib.MainLoop")).toContain(
            "`new GLib.MainLoop(...)` runs `constructor`. " +
                "Static constructors are called on the class, as in `GLib.MainLoop.new(...)`.\n",
        );

        expect(page("Gtk.Widget")).toContain("`new Gtk.Widget(...)` runs `constructor`.\n");
        expect(page("Gtk.Widget")).not.toContain("Static constructors are called");
        expect(page("Gio.FileEnumerator")).toContain("only its subclasses can be constructed");
        expect(page("Gio.FileEnumerator")).not.toContain("runs `constructor`");
    });

    it("suggests a factory an app can call on the page of a class whose new throws", () => {
        const reference = loadApiReference({
            libraries: ["Gio-2.0"],
            girPath: resolveGirPath(undefined, workspace),
            resolveFrom: workspace,
        });

        for (const name of ["Gio.DBusProxy", "Gio.DBusConnection", "Gio.DBusObjectManagerClient"]) {
            const result = reference.lookup(`${name}.constructor`);
            expect(result.outcome === "page" ? result.markdown : "").toContain(`use ${name}.new(`);
        }
    });

    it("documents the members and types the bindings add with the text the reference gives them", async () => {
        using directory = createProject();
        const libraries = ["Gio-2.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });

        const declaredDoc = (query: string) => {
            const [namespace = "", owner = "", member] = query.split(".");
            const file = join(realpathSync(gi.storeDir), namespace.toLowerCase(), `${namespace.toLowerCase()}.d.ts`);
            const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
            const docs: string[] = [];

            const collect = (node: ts.Node) =>
                docs.push(
                    ts
                        .getJSDocCommentsAndTags(node)
                        .filter(ts.isJSDoc)
                        .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? "")
                        .join("\n\n"),
                );

            const visit = (node: ts.Node): void => {
                if (member === undefined && ts.isInterfaceDeclaration(node) && node.name.text === owner) {
                    collect(node);
                }

                if (member !== undefined && ts.isClassDeclaration(node) && node.name?.text === `$${owner}`) {
                    node.members
                        .filter((element) => (element.name?.getText(source) ?? "constructor") === member)
                        .forEach(collect);
                }

                ts.forEachChild(node, visit);
            };

            visit(source);

            return docs;
        };

        for (const query of [
            "GObject.Object.connect",
            "GObject.Object.emit",
            "GObject.Object.__type__",
            "GObject.Object.constructor",
            "Gio.Application.constructor",
            "Gio.ListModel.__type__",
            "GLib.Error.name",
            "GLib.MainLoop.constructor",
            "Gio.ApplicationConstructorProps",
            "Gio.ApplicationProperties",
            "Gio.ApplicationWritableProperties",
            "Gio.ApplicationSignals",
            "Gio.ApplicationSignalEmit",
        ]) {
            const result = reference.lookup(query);
            const [doc = ""] = declaredDoc(query);
            expect(doc.length).toBeGreaterThan(0);
            expect(result.outcome === "page" ? result.markdown : "").toContain(doc);
        }

        const constructor = reference.lookup("Gio.Application.constructor");

        expect(constructor.outcome === "page" ? constructor.markdown : "").toContain(
            "constructor(props?: Gio.ApplicationConstructorProps)",
        );
    });

    it("documents every name the default bindings declare a member or member type under", async () => {
        using directory = createProject();
        const libraries = ["Adw-1"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(unresolvedBindingNames(gi.storeDir, reference, ["GObject", "GLib", "Gdk"])).toEqual([]);
    });

    it("documents every name the GStreamer video bindings declare a member or member type under", async () => {
        using directory = createProject();
        const libraries = ["GstVideo-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(unresolvedBindingNames(gi.storeDir, reference, ["Gst", "GstVideo"])).toEqual([]);
    });

    it("omits signals that pass a native address in any slot", async () => {
        using directory = createProject();
        const pointer = '<type name="gpointer" c:type="gpointer"/>';

        const shapes = [
            { name: "pointer-return", type: pointer, isReturn: true },
            {
                name: "array-parameter",
                type: `<array fixed-size="2" zero-terminated="0" c:type="gpointer*">${pointer}</array>`,
                isReturn: false,
            },
            {
                name: "list-parameter",
                type: `<array name="GLib.PtrArray" c:type="GPtrArray*">${pointer}</array>`,
                isReturn: false,
            },
        ];

        const transfers = ["none", "container", "full"];
        const names = shapes.flatMap((shape) => transfers.map((transfer) => `${transfer}-${shape.name}`));

        const signals = shapes.flatMap((shape) =>
            transfers.map((transfer) => {
                const slot = shape.isReturn
                    ? `<return-value transfer-ownership="${transfer}">${shape.type}</return-value>`
                    : `<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                       <parameters><parameter name="pointers" transfer-ownership="${transfer}">
                         ${shape.type}
                       </parameter></parameters>`;

                return `<glib:signal name="${transfer}-${shape.name}" when="last">${slot}</glib:signal>`;
            }),
        );

        writeFileSync(
            join(directory.path, "SignalOwnership-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="SignalOwnership" version="1.0" shared-library="libsignalownership.so"
                 c:identifier-prefixes="SignalOwnership" c:symbol-prefixes="signal_ownership">
                 <class name="Emitter" c:type="SignalOwnershipEmitter" parent="GObject.Object"
                   glib:type-name="SignalOwnershipEmitter" glib:get-type="signal_ownership_emitter_get_type">
                   ${signals.join("\n")}
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["SignalOwnership-1.0"], girPath: resolveGirPath([directory.path]), gi });

        const consumer = `import { Emitter } from "@gtkx/gi/signalownership";
            declare const emitter: Emitter;
            ${names
                .map(
                    (name) => `// @ts-expect-error the signal passes a native address
                        emitter.connect("${name}", () => null);`,
                )
                .join("\n")}`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("passes the receiver to methods of GIR regenerated from a typelib", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Regenerated-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.0" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Regenerated" version="1.0" shared-library="libgio-2.0.so.0" c:prefix="G">
                 <class name="Cancellable" parent="GObject.Object" glib:type-name="GCancellable"
                   glib:get-type="g_cancellable_get_type">
                   <constructor name="new" c:identifier="g_cancellable_new">
                     <return-value transfer-ownership="full"><type name="Cancellable"/></return-value>
                   </constructor>
                   <method name="cancel" c:identifier="g_cancellable_cancel">
                     <return-value transfer-ownership="none"><type name="none"/></return-value>
                   </method>
                   <method name="is_cancelled" c:identifier="g_cancellable_is_cancelled">
                     <return-value transfer-ownership="none"><type name="gboolean"/></return-value>
                   </method>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Regenerated-1.0"], girPath: resolveGirPath([directory.path]), gi });

        const cancelled = execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import { Cancellable } from "@gtkx/gi/regenerated";
                const first = Cancellable.new();
                const second = Cancellable.new();
                second.cancel();
                console.log(JSON.stringify([first.isCancelled(), second.isCancelled()]));`,
            ],
            { cwd: directory.path, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
        );

        expect(JSON.parse(cancelled)).toEqual([false, true]);
    });

    it.each([
        {
            kind: "constants",
            declared: "string",
            render: (name: string) =>
                `<constant name="${name}" value="${name}" c:type="G_${name}"><type name="utf8" c:type="gchar*"/></constant>`,
        },
        {
            kind: "functions and types",
            declared: "function",
            render: (name: string) =>
                /^[a-z]/.test(name)
                    ? `<function name="${name}" c:identifier="g_get_monotonic_time">
                         <return-value transfer-ownership="none"><type name="gint64" c:type="gint64"/></return-value>
                       </function>`
                    : `<alias name="${name}" c:type="G${name}"><type name="gint" c:type="gint"/></alias>`,
        },
    ])("binds a library whose $kind have the names of what its bindings import", async ({ declared, render }) => {
        using directory = createProject();
        const libraries = ["Gio-2.0"];
        const gi = { ...resolveStore(directory.path).gi, shouldKeepSources: true };
        const installed = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries, girPath: installed, gi });
        const names = runtimeImportNames(join(gi.storeDir, "gio/gio.ts"));
        expect(names).toEqual(expect.arrayContaining(["AnyClass", "ErrorDomain", "alloc", "promisify", "t"]));
        const gir = installed.map((path) => join(path, "Gio-2.0.gir")).find(existsSync) ?? "";

        writeFileSync(
            join(directory.path, "Gio-2.0.gir"),
            readFileSync(gir, "utf8").replace("</namespace>", `${names.map(render).join("\n")}\n</namespace>`),
        );

        await runCodegen({ libraries, girPath: [directory.path, ...installed], gi });
        expect(sourceDiagnostics(gi.storeDir, "gio")).toEqual([]);

        const consumer = `import * as Gio from "@gtkx/gi/gio";
            const cancellable = new Gio.Cancellable();
            let handled = 0;
            cancellable.on("cancelled", () => handled++);
            cancellable.cancel();
            const [contents] = await Gio.File.newForPath("package.json").loadContentsAsync(null);
            const names = ${JSON.stringify(names.filter((name) => /^[a-z]/.test(name)))};
            const declared = [...new Set(names.map((name) => typeof Reflect.get(Gio, name)))];
            console.log(JSON.stringify({ handled, isRead: contents.length > 0, declared }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ handled: 1, isRead: true, declared: [declared] });
    });

    it("binds a namespace whose GIR gives no shared library through the library its typelib gives", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        compileTypelib(gir, join(directory.path, "lib/girepository-1.0"), "libgio-2.0.so.0");
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Unbound-1.0"],
            girPath: resolveGirPath([dirname(gir)]),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "unbound")).toEqual([]);
        expect(runUnbound(directory.path)).toEqual([0, true]);

        expect(readGeneratedLibraries(gi.storeDir)?.sharedLibraries).toMatchObject({
            "Unbound-1.0": ["libgio-2.0.so.0"],
        });
    });

    it("binds a library its typelib gives by a path in a system library directory through its soname", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        const installed = installedLibrary("libgio-2.0.so.0");
        const local = join(directory.path, "libgtkx-local.so.1");
        const absent = join(dirname(installed), "libgtkx-absent.so.0");
        cpSync(installed, local);
        compileTypelib(gir, join(directory.path, "lib/girepository-1.0"), [installed, local, absent].join(","));
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Unbound-1.0"], girPath: resolveGirPath([dirname(gir)]), gi });

        expect(readGeneratedLibraries(gi.storeDir)?.sharedLibraries).toMatchObject({
            "Unbound-1.0": ["libgio-2.0.so.0", local, absent],
        });

        expect(runUnbound(directory.path)).toEqual([0, true]);
    });

    it("types the notify handler of a narrowed property as the ancestor that declares it does", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Narrowed-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0"
               xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="Gtk" version="4.0"/>
               <namespace name="Narrowed" version="1.0" shared-library="libgtk-4.so.1"
                 c:identifier-prefixes="Narrowed" c:symbol-prefixes="narrowed">
                 <class name="BackButton" parent="Gtk.Button" glib:type-name="NarrowedBackButton"
                   glib:get-type="narrowed_back_button_get_type">
                   <property name="label" writable="1"><type name="utf8" c:type="gchar*"/></property>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi, jsx } = resolveStore(directory.path);
        const girPath = resolveGirPath([directory.path]);
        await runCodegen({ libraries: ["Narrowed-1.0"], girPath, gi, jsx: jsx ?? undefined });

        const consumer = `import type * as Gtk from "@gtkx/gi/gtk";
            import type { GtkButtonProps } from "@gtkx/jsx/gtk";
            import type { NarrowedBackButtonProps } from "@gtkx/jsx/narrowed";
            export const asButton = (props: NarrowedBackButtonProps<Gtk.Button>): GtkButtonProps<Gtk.Button> => props;`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("gives an interface without members the signals and properties of all its prerequisites", async () => {
        using directory = createProject();

        const member = (name: string, signal: string, property: string) => `
            <interface name="${name}" glib:type-name="Merged${name}" glib:get-type="merged_${name.toLowerCase()}_get_type">
              <prerequisite name="GObject.Object"/>
              <property name="${property}" writable="1"><type name="utf8" c:type="gchar*"/></property>
              <glib:signal name="${signal}" when="last">
                <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
              </glib:signal>
            </interface>`;

        writeFileSync(
            join(directory.path, "Merged-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0"
               xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Merged" version="1.0" shared-library="libgobject-2.0.so.0"
                 c:identifier-prefixes="Merged" c:symbol-prefixes="merged">
                 ${member("Table", "renamed", "title")}
                 ${member("Result", "closed", "query")}
                 <interface name="ResultTable" glib:type-name="MergedResultTable"
                   glib:get-type="merged_result_table_get_type">
                   <prerequisite name="Table"/>
                   <prerequisite name="Result"/>
                 </interface>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Merged-1.0"], girPath: resolveGirPath([directory.path]), gi });

        const consumer = `import { getProperty, setProperty } from "@gtkx/gi/gobject";
            import type { ResultTable } from "@gtkx/gi/merged";
            export const watch = (table: ResultTable): void => {
                table.connect("renamed", () => {});
                table.connect("closed", () => {});
            };
            export const read = (table: ResultTable): (string | null)[] => [
                getProperty(table, "title"),
                getProperty(table, "query"),
            ];
            export const write = (table: ResultTable): void => {
                setProperty(table, "title", "Files");
                setProperty(table, "query", "SELECT 1");
            };`;

        expect(diagnostics(directory.path, consumer, { types: ["node"], skipLibCheck: false })).toEqual([]);
    });

    it.each([false, true])(
        "types the hash tables that props take and handlers receive under future.v3ExactPropTypes: %s",
        async (v3ExactPropTypes) => {
            using directory = createProject();

            const table = (key: string, value: string) =>
                `<type name="GLib.HashTable" c:type="GHashTable*"><type name="${key}"/><type name="${value}"/></type>`;

            writeFileSync(
                join(directory.path, "Tables-1.0.gir"),
                `<?xml version="1.0"?>
                 <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
                   xmlns:c="http://www.gtk.org/introspection/c/1.0"
                   xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
                   <include name="Gtk" version="4.0"/>
                   <namespace name="Tables" version="1.0" shared-library="libgtk-4.so.1"
                     c:identifier-prefixes="Tables" c:symbol-prefixes="tables">
                     <class name="Call" parent="GObject.Object" glib:type-name="TablesCall"
                       glib:get-type="tables_call_get_type">
                       <property name="options" writable="1" transfer-ownership="none">${table("utf8", "utf8")}</property>
                       <glib:signal name="members-changed" when="last">
                         <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                         <parameters>
                           <parameter name="updates" transfer-ownership="none">${table("GObject.Object", "guint")}</parameter>
                         </parameters>
                       </glib:signal>
                     </class>
                   </namespace>
                 </repository>`,
            );

            const { gi, jsx } = resolveStore(directory.path);
            const girPath = resolveGirPath([directory.path]);
            const future = { v3ExactPropTypes };
            await runCodegen({ libraries: ["Tables-1.0"], girPath, gi, jsx: jsx ?? undefined, future });

            const records = [
                "export const record = createElement(TablesCall, { options: { theme: 'dark' } });",
                "export const readRecord = createElement(TablesCall, { onNotifyOptions: (options) => options?.['theme'] });",
            ];

            const maps = [
                "export const map = createElement(TablesCall, { options: new Map([['theme', 'dark']]) });",
                "export const readMap = createElement(TablesCall, { onNotifyOptions: (options) => options?.get('theme') });",
            ];

            const consumer = `import { createElement } from "react";
                import type { Object as GObject } from "@gtkx/gi/gobject";
                import { TablesCall } from "@gtkx/jsx/tables";
                export const members = createElement(TablesCall, {
                    onMembersChanged: (updates: Map<GObject, number>) => [...updates.keys()],
                });
                ${[...expectedLines(records, !v3ExactPropTypes), ...expectedLines(maps, v3ExactPropTypes)].join("\n")}`;

            expect(diagnostics(directory.path, consumer)).toEqual([]);
        },
    );

    it("types the notify handler of a property that a subclass gives an unrelated type", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Retyped-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0"
               xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="Gtk" version="4.0"/>
               <namespace name="Retyped" version="1.0" shared-library="libgtk-4.so.1"
                 c:identifier-prefixes="Retyped" c:symbol-prefixes="retyped">
                 <class name="Navigator" parent="GObject.Object" glib:type-name="RetypedNavigator"
                   glib:get-type="retyped_navigator_get_type"/>
                 <class name="PathBar" parent="Gtk.Widget" glib:type-name="RetypedPathBar"
                   glib:get-type="retyped_path_bar_get_type">
                   <property name="root" writable="1" transfer-ownership="none"><type name="Navigator"/></property>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi, jsx } = resolveStore(directory.path);
        const girPath = resolveGirPath([directory.path]);
        await runCodegen({ libraries: ["Adw-1", "Retyped-1.0"], girPath, gi, jsx: jsx ?? undefined });

        const consumer = `import { createElement } from "react";
            import type { Navigator } from "@gtkx/gi/retyped";
            import { RetypedPathBar } from "@gtkx/jsx/retyped";
            export const pathBar = (root: Navigator) => createElement(RetypedPathBar, {
                root,
                onNotifyRoot: (value: Navigator | null) => value === root,
                onNotifyParent: (parent) => parent?.getVisible(),
            });`;

        expect(diagnostics(directory.path, consumer, { types: ["node"], skipLibCheck: false })).toEqual([]);
    });

    it("binds a library its typelib gives by a file name through its soname", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        const versioned = basename(installedLibrary("libgobject-2.0.so.0"));

        compileTypelib(
            gir,
            join(directory.path, "lib/girepository-1.0"),
            ["libgio-2.0", versioned, "libgtkx-absent"].join(","),
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Unbound-1.0"], girPath: resolveGirPath([dirname(gir)]), gi });

        expect(readGeneratedLibraries(gi.storeDir)?.sharedLibraries).toMatchObject({
            "Unbound-1.0": ["libgio-2.0.so.0", "libgobject-2.0.so.0", "libgtkx-absent"],
        });

        expect(runUnbound(directory.path)).toEqual([0, true]);
    });

    it("regenerates bindings when the typelib that gives their shared library changes", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        const typelibDirectory = join(directory.path, "lib/girepository-1.0");
        compileTypelib(gir, typelibDirectory, "libgio-2.0.so.0");
        const { gi } = resolveStore(directory.path);
        const options = { libraries: ["Unbound-1.0"], girPath: resolveGirPath([dirname(gir)]), gi };
        await runCodegen(options);
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: false });
        compileTypelib(gir, typelibDirectory, "libgio-2.0.so.0,libglib-2.0.so.0");
        expect(await runCodegen(options)).toMatchObject({ isRegenerated: true });

        expect(readGeneratedLibraries(gi.storeDir)?.sharedLibraries).toMatchObject({
            "Unbound-1.0": ["libgio-2.0.so.0", "libglib-2.0.so.0"],
        });
    });

    it("prefers the shared library a GIR names over the one its typelib names", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path, 'shared-library="libgio-2.0.so.0"');
        compileTypelib(gir, join(directory.path, "lib/girepository-1.0"), "libgtkx-missing.so.0");
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Unbound-1.0"], girPath: resolveGirPath([dirname(gir)]), gi });
        expect(runUnbound(directory.path)).toEqual([0, true]);
    });

    it("runs on a library that lacks an interface one of its classes implements", async () => {
        using directory = createProject();

        const counted = (name: string, method: string, prefix: string) =>
            `<interface name="${name}" c:type="G${name}" glib:type-name="G${name}" glib:get-type="${prefix}_get_type">
               <prerequisite name="GObject.Object"/>
               <method name="${method}" c:identifier="${prefix}_${method}">
                 <return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>
                 <parameters>
                   <instance-parameter name="self" transfer-ownership="none"><type name="${name}" c:type="G${name}*"/></instance-parameter>
                 </parameters>
               </method>
             </interface>`;

        writeFileSync(
            join(directory.path, "Newer-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Newer" version="1.0" shared-library="libgio-2.0.so.0" c:identifier-prefixes="G"
                 c:symbol-prefixes="g">
                 ${counted("LinkModel", "get_n_links", "g_link_model")}
                 ${counted("ListModel", "get_n_items", "g_list_model")}
                 <class name="ListStore" c:type="GListStore" parent="GObject.Object" glib:type-name="GListStore"
                   glib:get-type="g_list_store_get_type">
                   <implements name="LinkModel"/>
                   <implements name="ListModel"/>
                   <constructor name="new" c:identifier="g_list_store_new">
                     <return-value transfer-ownership="full"><type name="ListStore" c:type="GListStore*"/></return-value>
                     <parameters>
                       <parameter name="item_type" transfer-ownership="none"><type name="GType" c:type="GType"/></parameter>
                     </parameters>
                   </constructor>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Newer-1.0"], girPath: resolveGirPath([directory.path]), gi });

        const consumer = `import { Object as GObject } from "@gtkx/gi/gobject";
            import { LinkModel, ListModel, ListStore } from "@gtkx/gi/newer";
            const store = ListStore.new(GObject);
            const throwsFor = (call: () => unknown): boolean => {
                try {
                    call();
                    return false;
                } catch {
                    return true;
                }
            };
            console.log(JSON.stringify({
                implemented: [store instanceof LinkModel, store instanceof ListModel],
                items: store.getNItems(),
                refusesLinks: throwsFor(() => store.getNLinks()),
            }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({ implemented: [false, true], items: 0, refusesLinks: true });
    });

    it("binds none of the functions of a namespace whose typelib gives no shared library", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        compileTypelib(gir, dirname(gir));
        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Unbound-1.0"],
            girPath: resolveGirPath([dirname(gir)]),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "unbound")).toEqual([]);

        const consumer = `import type { ListStore } from "@gtkx/gi/unbound";
            declare const store: ListStore;
            // @ts-expect-error the namespace binds no functions
            store.getNItems();`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const exported = execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import * as Unbound from "@gtkx/gi/unbound";
                console.log(JSON.stringify([typeof Unbound.ListStore, typeof Unbound.ListStore.new, typeof Unbound.dbusIsName]));`,
            ],
            { cwd: directory.path, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
        );

        expect(JSON.parse(exported)).toEqual(["function", "undefined", "undefined"]);
    });

    it("refuses to bind a namespace whose shared library neither its GIR nor a typelib names", async () => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        const { gi } = resolveStore(directory.path);

        await expect(
            runCodegen({ libraries: ["Unbound-1.0"], girPath: resolveGirPath([dirname(gir)]), gi }),
        ).rejects.toThrow();

        expect(existsSync(join(gi.linkDir, "unbound"))).toBe(false);
    });

    it("refuses a library that depends on another version of a namespace the bindings hold", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Vte-2.91.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="Gtk" version="3.0"/>
               <namespace name="Vte" version="2.91" shared-library="libvte-2.91.so.0" c:identifier-prefixes="Vte"
                 c:symbol-prefixes="vte"/>
             </repository>`,
        );

        await expect(
            generateBindings({
                cwd: directory.path,
                config: { applicationId: "org.gtkx.Terminal", libraries: ["Vte-2.91"], girPath: [directory.path] },
            }),
        ).rejects.toThrow();

        expect(existsSync(join(resolveStore(directory.path).gi.linkDir, "vte"))).toBe(false);
    });

    it.each([
        ["a truncated typelib", (typelib: Buffer) => typelib.subarray(0, 64)],
        ["a typelib longer than its header records", (typelib: Buffer) => Buffer.concat([typelib, Buffer.alloc(1)])],
        ["a file that is not a typelib", () => Buffer.from("<repository/>")],
        [
            "a typelib with its shared library past its end",
            (typelib: Buffer) => {
                const corrupt = Buffer.from(typelib);
                corrupt.writeUInt32LE(corrupt.length, 52);

                return corrupt;
            },
        ],
    ])("refuses to bind a namespace through %s", async (_case, corrupt) => {
        using directory = createProject();
        const gir = writeUnboundGir(directory.path);
        const typelib = compileTypelib(gir, dirname(gir), "libgio-2.0.so.0");
        writeFileSync(typelib, corrupt(readFileSync(typelib)));
        const { gi } = resolveStore(directory.path);

        await expect(
            runCodegen({ libraries: ["Unbound-1.0"], girPath: resolveGirPath([dirname(gir)]), gi }),
        ).rejects.toThrow();

        expect(existsSync(join(gi.linkDir, "unbound"))).toBe(false);
    });

    it("types a method named like a GObject.TypeInstance method with its own signature", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Shadowing-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Shadowing" version="1.0" shared-library="libgio-2.0.so.0" c:prefix="G">
                 <class name="Cancellable" parent="GObject.Object" glib:type-name="GCancellable"
                   glib:get-type="g_cancellable_get_type">
                   <constructor name="new" c:identifier="g_cancellable_new">
                     <return-value transfer-ownership="full"><type name="Cancellable"/></return-value>
                   </constructor>
                   <method name="cancel" c:identifier="g_cancellable_cancel">
                     <return-value transfer-ownership="none"><type name="none"/></return-value>
                   </method>
                   <method name="get_private" c:identifier="g_cancellable_is_cancelled">
                     <return-value transfer-ownership="none"><type name="gboolean"/></return-value>
                   </method>
                 </class>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Shadowing-1.0"],
            girPath: resolveGirPath([directory.path]),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "shadowing")).toEqual([]);

        const consumer = `import { Cancellable } from "@gtkx/gi/shadowing";
            const cancellable = Cancellable.new();
            const before: boolean = cancellable.getPrivate();
            cancellable.cancel();
            console.log(JSON.stringify([before, cancellable.getPrivate()]));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([false, true]);
    });

    it("binds a function exported under its C identifier beside the static it moved to", async () => {
        using directory = createProject();
        const processors = `<return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>`;

        writeFileSync(
            join(directory.path, "Unprefixed-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Unprefixed" version="1.0" shared-library="libglib-2.0.so.0"
                 c:identifier-prefixes="Unprefixed" c:symbol-prefixes="unprefixed">
                 <record name="Host" c:type="UnprefixedHost">
                   <field name="flags" writable="1"><type name="guint" c:type="guint"/></field>
                   <function name="processors" c:identifier="g_get_num_processors">${processors}</function>
                 </record>
                 <function name="g_get_num_processors" c:identifier="g_get_num_processors"
                   moved-to="Host.processors">${processors}</function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Unprefixed-1.0"], girPath: resolveGirPath([directory.path]), gi });

        const counted = execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import { Host, gGetNumProcessors } from "@gtkx/gi/unprefixed";
                console.log(JSON.stringify([Host.processors() > 0, gGetNumProcessors() === Host.processors()]));`,
            ],
            { cwd: directory.path, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
        );

        expect(JSON.parse(counted)).toEqual([true, true]);
    });

    it("binds a class and an enumeration beside records named after them with a leading underscore", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Underscored-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Underscored" version="1.0" shared-library="libgio-2.0.so.0" c:prefix="G">
                 <class name="Geo" c:type="GCancellable" parent="GObject.Object" glib:type-name="GCancellable"
                   glib:get-type="g_cancellable_get_type">
                   <constructor name="new" c:identifier="g_cancellable_new">
                     <return-value transfer-ownership="full"><type name="Geo"/></return-value>
                   </constructor>
                   <method name="is_cancelled" c:identifier="g_cancellable_is_cancelled">
                     <return-value transfer-ownership="none"><type name="gboolean"/></return-value>
                   </method>
                 </class>
                 <record name="_Geo" c:type="_GCancellable">
                   <field name="parent" readable="0" private="1"><type name="GObject.Object" c:type="GObject"/></field>
                 </record>
                 <enumeration name="Priority" c:type="GNormalizeMode" glib:type-name="GNormalizeMode"
                   glib:get-type="g_normalize_mode_get_type">
                   <member name="low" value="0" c:identifier="G_NORMALIZE_DEFAULT"/>
                   <member name="high" value="1" c:identifier="G_NORMALIZE_DEFAULT_COMPOSE"/>
                 </enumeration>
                 <record name="_Priority" c:type="_GCancellable">
                   <field name="parent" readable="0" private="1"><type name="GObject.Object" c:type="GObject"/></field>
                 </record>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Underscored-1.0"], girPath: resolveGirPath([directory.path]), gi });

        const used = execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import { Geo, _Geo, Priority, _Priority } from "@gtkx/gi/underscored";
                console.log(JSON.stringify([Geo.new().isCancelled(), Geo.name, typeof _Geo, Priority.HIGH, typeof _Priority]));`,
            ],
            { cwd: directory.path, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
        );

        expect(JSON.parse(used)).toEqual([false, "Geo", "function", 1, "function"]);

        expect(
            diagnostics(
                directory.path,
                `import type { _BindingFlags, BindingFlags } from "@gtkx/gi/gobject";
                import { Geo, type _Geo, Priority, type _Priority } from "@gtkx/gi/underscored";
                export const bindingFlags = (flags: _BindingFlags): BindingFlags => flags;
                export const geo: Geo = Geo.new();
                export const priority: Priority = Priority.HIGH;
                export type Instances = [_Geo, _Priority];`,
            ),
        ).toEqual([]);
    });

    it("initializes a library whose GIR declares an init function when its namespace is imported", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GstPbutils-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const initialized = execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import * as GstPbutils from "@gtkx/gi/gstpbutils";
                import * as Gst from "@gtkx/gi/gst";
                console.log(JSON.stringify([Gst.isInitialized(), typeof GstPbutils.Discoverer]));`,
            ],
            { cwd: directory.path, encoding: "utf8", stdio: "pipe", timeout: 20_000 },
        );

        expect(JSON.parse(initialized)).toEqual([true, "function"]);
    });

    it.each([
        {
            name: "Omitted",
            members: `<function name="get_resource" c:identifier="g_omitted_get_resource" introspectable="0">
                       <return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>
                       <parameters>
                         <parameter name="resource" direction="out" caller-allocates="0" transfer-ownership="full">
                           <type name="GObject.Object" c:type="GObject**"/>
                         </parameter>
                       </parameters>
                     </function>`,
        },
        { name: "Hollow", members: "" },
    ])("generates the $name namespace that exposes no members like GJS", async ({ name, members }) => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, `${name}-1.0.gir`),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="${name}" version="1.0" shared-library="libgobject-2.0.so.0" c:identifier-prefixes="G"
                 c:symbol-prefixes="g">${members}</namespace>
             </repository>`,
        );

        const libraries = [`${name}-1.0`];
        const girPath = resolveGirPath([directory.path], directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi: { ...gi, shouldKeepSources: true } });
        expect(sourceDiagnostics(gi.storeDir)).toEqual([]);
        const importPath = `@gtkx/gi/${name.toLowerCase()}`;

        const consumer = `import * as Namespace from "${importPath}";
            // @ts-expect-error the namespace exports nothing
            export const getResource = Namespace.getResource;
            console.log(JSON.stringify(Object.keys(Namespace)));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual([]);
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.namespaces()).toContainEqual({ name, importPath, symbols: 0, elements: 0 });
    });

    it("keeps a parameter that follows an optional one required like GJS", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Positional-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GLib" version="2.0"/>
               <include name="Pango" version="1.0"/>
               <namespace name="Positional" version="1.0" shared-library="libpango-1.0.so.0,libglib-2.0.so.0"
                 c:identifier-prefixes="Positional" c:symbol-prefixes="positional">
                 <function name="extents_to_pixels" c:identifier="pango_extents_to_pixels">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="inclusive" direction="inout" caller-allocates="0" transfer-ownership="none"
                       optional="1">
                       <type name="Pango.Rectangle" c:type="PangoRectangle*"/>
                     </parameter>
                     <parameter name="nearest" direction="inout" caller-allocates="0" transfer-ownership="none">
                       <type name="Pango.Rectangle" c:type="PangoRectangle*"/>
                     </parameter>
                   </parameters>
                 </function>
                 <function name="propagate_error" c:identifier="g_propagate_error">
                   <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                   <parameters>
                     <parameter name="dest" direction="inout" caller-allocates="0" transfer-ownership="full"
                       optional="1" nullable="1">
                       <type name="GLib.Error" c:type="GError**"/>
                     </parameter>
                     <parameter name="src" transfer-ownership="full"><type name="GLib.Error" c:type="GError*"/></parameter>
                   </parameters>
                 </function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Positional-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "positional")).toEqual([]);

        const consumer = `import { Error as GLibError, FileError } from "@gtkx/gi/glib";
            import { Rectangle } from "@gtkx/gi/pango";
            import { extentsToPixels, propagateError } from "@gtkx/gi/positional";
            const rounded = [undefined, null].map((inclusive) => {
                const nearest = new Rectangle({ x: 2048, y: 1024, width: 3072, height: 4096 });
                extentsToPixels(inclusive, nearest);
                return [nearest.x, nearest.y, nearest.width, nearest.height];
            });
            const propagated = [undefined, null].map(
                (dest) => propagateError(dest, new GLibError(FileError, FileError.NOENT, "missing"))?.message,
            );
            const rejected: boolean[] = [];
            for (const call of [
                // @ts-expect-error the rectangle rounded in place is required
                () => extentsToPixels(undefined),
                // @ts-expect-error the error to propagate is required
                () => propagateError(null),
            ]) {
                try {
                    call();
                } catch (error) {
                    rejected.push(error instanceof TypeError);
                }
            }
            console.log(JSON.stringify({ rounded, propagated, rejected }));`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
        });

        expect(JSON.parse(output)).toEqual({
            rounded: [
                [2, 1, 3, 4],
                [2, 1, 3, 4],
            ],
            propagated: ["missing", "missing"],
            rejected: [true, true],
        });
    });

    it("emits sources that typecheck under the options the store compiles them with", async () => {
        using directory = createProject();

        writeFileSync(
            join(directory.path, "Probe-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Probe" version="1.0" shared-library="libprobe.so" c:identifier-prefixes="Probe"
                 c:symbol-prefixes="probe">
                 <class name="Node" c:type="ProbeNode" abstract="1" glib:type-name="ProbeNode"
                   glib:get-type="probe_node_get_type" glib:fundamental="1" glib:ref-func="probe_node_ref"
                   glib:unref-func="probe_node_unref">
                   <method name="load_leaf" c:identifier="probe_node_load_leaf">
                     <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
                     <parameters>
                       <instance-parameter name="node" transfer-ownership="none"><type name="Node"/></instance-parameter>
                       <parameter name="leaf" direction="out" caller-allocates="1" transfer-ownership="none">
                         <type name="Leaf" c:type="ProbeLeaf*"/>
                       </parameter>
                     </parameters>
                   </method>
                 </class>
                 <class name="Leaf" c:type="ProbeLeaf" parent="Node" glib:type-name="ProbeLeaf"
                   glib:get-type="probe_leaf_get_type" glib:fundamental="1">
                   <constructor name="new" c:identifier="probe_leaf_new">
                     <return-value transfer-ownership="full"><type name="Leaf" c:type="ProbeLeaf*"/></return-value>
                   </constructor>
                 </class>
                 <interface name="Dialer" c:type="ProbeDialer" glib:type-name="ProbeDialer"
                   glib:get-type="probe_dialer_get_type">
                   <prerequisite name="GObject.Object"/>
                   <method name="connect" c:identifier="probe_dialer_connect">
                     <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
                     <parameters>
                       <instance-parameter name="dialer" transfer-ownership="none"><type name="Dialer"/></instance-parameter>
                       <parameter name="address" transfer-ownership="none"><type name="utf8" c:type="const char*"/></parameter>
                     </parameters>
                   </method>
                 </interface>
                 <record name="Sizes" c:type="ProbeSizes">
                   <field name="sizes" writable="1">
                     <array zero-terminated="0" fixed-size="4"><type name="gsize" c:type="gsize"/></array>
                   </field>
                 </record>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Probe-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir)).toEqual([]);

        const consumer = `import type { Dialer, Node, Sizes } from "@gtkx/gi/probe";
            declare const dialer: Dialer;
            declare const node: Node;
            declare const sizes: Sizes;
            const isConnected: boolean = dialer.connect("address");
            sizes.sizes = [1, 2, 3, 4];
            // @ts-expect-error a gsize view holds bigints, which the field writes element by element as numbers
            sizes.sizes = new BigUint64Array(4);
            // @ts-expect-error new cannot allocate the fundamental Leaf the method fills in
            node.loadLeaf();
            export { isConnected };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("declares opaque pointer aliases that generated signatures reference", async () => {
        using directory = createProject();
        const libraries = ["Gst-1.0"];
        const girPath = resolveGirPath(undefined, directory.path);
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries, girPath, gi });

        const consumer = `import { Clock, type ClockID, type ClockTime } from "@gtkx/gi/gst";
            declare const id: ClockID;
            const time: ClockTime = Clock.idGetTime(id);
            // @ts-expect-error a clock ID is an opaque handle, not an address
            Clock.idGetTime(0x1234n);
            // @ts-expect-error a clock ID is an opaque handle
            Clock.idGetTime("id");
            export { time };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
        const reference = loadApiReference({ libraries, girPath, resolveFrom: directory.path });
        expect(reference.lookup("Gst.ClockID")).toMatchObject({ outcome: "page" });
    });

    it("names enumeration and flags types that consumer declarations infer", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { ApplicationFlags, FileType } from "@gtkx/gi/gio";
            export const fileType = FileType.REGULAR;
            export const flags = ApplicationFlags.HANDLES_OPEN;
            export const defaults = { fileType: FileType.DIRECTORY, flags: ApplicationFlags.NON_UNIQUE };`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
    });

    it("shows enumerations under their public names under future.v3PublicEnumNames", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi, future: { v3PublicEnumNames: true } });

        const invalid = `import type { ApplicationFlags, FileType } from "@gtkx/gi/gio";
            export const fileType: FileType | undefined = "regular";
            export const flags: ApplicationFlags | undefined = "open";`;

        expect(diagnostics(directory.path, invalid)).toEqual([
            "Type '\"regular\"' is not assignable to type 'FileType | undefined'.",
            "Type '\"open\"' is not assignable to type 'ApplicationFlags | undefined'.",
        ]);

        emitLibrary(
            directory.path,
            `import { ApplicationFlags, FileType } from "@gtkx/gi/gio";
            export const fileType = (isFolder: boolean) => (isFolder ? FileType.DIRECTORY : FileType.REGULAR);
            export const folder = FileType.DIRECTORY;
            export const types = { fileType: FileType, flags: ApplicationFlags };`,
        );

        const declarations = readFileSync(join(directory.path, "library.d.ts"), "utf8");
        expect(declarations).toContain("(isFolder: boolean) => FileType.REGULAR | FileType.DIRECTORY;");
        expect(declarations).toContain("fileType: typeof FileType;");
        expect(declarations).toContain("flags: typeof ApplicationFlags;");

        const consumer = `import { FileType } from "@gtkx/gi/gio";
            import { folder } from "./library.js";
            export const directory: FileType.DIRECTORY = folder;
            // @ts-expect-error a file type is no string
            export const name: string = folder;`;

        expect(diagnostics(directory.path, consumer, { skipLibCheck: false, types: ["node"] })).toEqual([]);
    });

    it.each([
        { mode: "by default", v3PublicEnumNames: false },
        { mode: "under future.v3PublicEnumNames", v3PublicEnumNames: true },
    ])("resolves the private enumeration names of published declarations $mode", async ({ v3PublicEnumNames }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi, future: { v3PublicEnumNames } });

        writeFileSync(
            join(directory.path, "library.d.ts"),
            `import * as Gio from "@gtkx/gi/gio";
            export declare const fileType: (isFolder: boolean) => Gio._FileType;
            export declare const folder: Gio.$FileType.DIRECTORY;
            export declare const open: (flags: Gio._ApplicationFlags, types: typeof Gio._FileType & import("@gtkx/runtime").TypedEnum) => void;`,
        );

        const consumer = `import { ApplicationFlags, FileType } from "@gtkx/gi/gio";
            import { fileType, folder, open } from "./library.js";
            export const types: FileType[] = [fileType(true), folder];
            open(ApplicationFlags.HANDLES_OPEN, FileType);
            // @ts-expect-error a file type is no flags type
            open(FileType.REGULAR, FileType);`;

        expect(diagnostics(directory.path, consumer, { skipLibCheck: false, types: ["node"] })).toEqual([]);
    });

    it("accepts an enumeration of an app that takes its values from generated members by default", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { FileType } from "@gtkx/gi/gio";
            export enum Kind { File = FileType.REGULAR, Folder = FileType.DIRECTORY }
            export const other: Kind = 7;
            export const isOther = (kind: Kind): boolean => kind === 7;`;

        expect(diagnostics(directory.path, consumer, { declaration: true, isolatedDeclarations: true })).toEqual([]);
    });

    it.each([
        { mode: "by default", v3PublicEnumNames: false },
        { mode: "under future.v3PublicEnumNames", v3PublicEnumNames: true },
    ])("takes an enumeration where it takes a type, and no instance, $mode", async ({ v3PublicEnumNames }) => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath, gi, future: { v3PublicEnumNames } });

        const consumer = `import { ApplicationFlags, AskPasswordFlags, type Cancellable, FileType, IOErrorEnum } from "@gtkx/gi/gio";
            import { Value } from "@gtkx/gi/gobject";
            import type { TypedEnum } from "@gtkx/runtime";
            export const types: TypedEnum[] = [ApplicationFlags, AskPasswordFlags, FileType, IOErrorEnum];
            export const value = new Value().init(FileType);
            export const init = (cancellable: Cancellable) => {
                // @ts-expect-error an instance is no type
                new Value().init(cancellable);
            };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("says in the documentation of flags types that their members combine", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `export { ApplicationFlags, AskPasswordFlags, FileType } from "@gtkx/gi/gio";
            export { SpawnFlags, UnicodeType } from "@gtkx/gi/glib";`;

        const notes = Object.entries(exportDocumentation(directory.path, consumer)).map(([name, text]) => [
            name,
            text.includes("Members combine with `|`."),
        ]);

        expect(Object.fromEntries(notes)).toEqual({
            ApplicationFlags: true,
            AskPasswordFlags: true,
            SpawnFlags: true,
            FileType: false,
            UnicodeType: false,
        });
    });

    it("takes 0 wherever it takes a flags type that declares no zero member", async () => {
        using directory = createProject();
        const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;
        const returns = (body: string) => `<return-value transfer-ownership="none">${body}</return-value>`;

        const takes = (name: string, body: string, attributes = "") =>
            `<parameter name="${name}" transfer-ownership="none"${attributes}>${body}</parameter>`;

        const member = (name: string, value: number) => `<member name="${name}" value="${String(value)}"/>`;
        const access = type("Access", "MasksAccess");
        const hints = type("Hints", "MasksHints");

        writeFileSync(
            join(directory.path, "Masks-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Masks" version="1.0" shared-library="libmasks.so" c:identifier-prefixes="Masks"
                 c:symbol-prefixes="masks">
                 <bitfield name="Access" c:type="MasksAccess" glib:type-name="MasksAccess"
                   glib:get-type="masks_access_get_type">${member("read", 1)}${member("write", 2)}</bitfield>
                 <bitfield name="Hints" c:type="MasksHints">${member("wide", 1)}${member("tall", 4)}</bitfield>
                 <enumeration name="Level" c:type="MasksLevel" glib:type-name="MasksLevel"
                   glib:get-type="masks_level_get_type">${member("low", 1)}${member("high", 2)}</enumeration>
                 <callback name="AccessFunc" c:type="MasksAccessFunc">${returns(access)}</callback>
                 <class name="Door" c:type="MasksDoor" parent="GObject.Object" glib:type-name="MasksDoor"
                   glib:get-type="masks_door_get_type">
                   <method name="open" c:identifier="masks_door_open">${returns(type("none", "void"))}<parameters>
                     <instance-parameter name="self" transfer-ownership="none">${type("Door", "MasksDoor*")}</instance-parameter>
                     ${takes("access", access)}${takes("hints", hints)}
                   </parameters></method>
                   <method name="set_policy" c:identifier="masks_door_set_policy">${returns(type("none", "void"))}<parameters>
                     <instance-parameter name="self" transfer-ownership="none">${type("Door", "MasksDoor*")}</instance-parameter>
                     ${takes("policy", type("AccessFunc", "MasksAccessFunc"), ' scope="call"')}
                   </parameters></method>
                   <property name="access" writable="1" construct="1" transfer-ownership="none">${access}</property>
                   <glib:signal name="opened" when="last">${returns(type("none", "void"))}<parameters>${takes("access", access)}</parameters></glib:signal>
                 </class>
                 <record name="Grant" c:type="MasksGrant">
                   <field name="access" writable="1">${access}</field>
                 </record>
                 <function name="parse_hints" c:identifier="masks_parse_hints">${returns(hints)}<parameters>${takes("hints", hints)}</parameters></function>
               </namespace>
             </repository>`,
        );

        const { gi } = resolveStore(directory.path);

        await runCodegen({
            libraries: ["Masks-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            gi: { ...gi, shouldKeepSources: true },
        });

        expect(sourceDiagnostics(gi.storeDir, "masks")).toEqual([]);

        const consumer = `import * as Masks from "@gtkx/gi/masks";
            const none: Masks.Access = 0;
            const both: Masks.Access = Masks.Access.READ | Masks.Access.WRITE;
            const hints: Masks.Hints = Masks.parseHints(0);
            export const open = (door: Masks.Door, grant: Masks.Grant) => {
                door.open(0, 0);
                door.open(both, Masks.Hints.WIDE | Masks.Hints.TALL);
                door.access = 0;
                grant.access = 0;
                door.emit("opened", 0);
                door.setPolicy(() => 0);
                door.setPolicy(() => Masks.Access.READ | Masks.Access.WRITE);
                // @ts-expect-error flags take no member of another type
                door.open(Masks.Level.HIGH, 0);
                // @ts-expect-error an enumeration without a zero member takes no 0
                const level: Masks.Level = 0;
                return [new Masks.Door({ access: 0 }), level];
            };
            export { both, hints, none };`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("names generated classes, interfaces and records that consumer declarations export", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Adw-1"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import * as Adw from "@gtkx/gi/adw";
            import * as Gdk from "@gtkx/gi/gdk";
            import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            export const ButtonClass = Gtk.Button;
            export const widgets = [Gtk.Label, Gtk.Widget, Gtk.Application, Gtk.WidgetClass, Adw.Application] as const;
            export const types = { color: Gdk.RGBA, model: Gio.ListModel, settings: Gio.Settings, app: Gio.Application };
            export const objects = [GObject.Object, GObject.ObjectClass, GObject.ParamSpec] as const;`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
    });

    it("lets a package that emits declarations re-export the signal functions", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GObject-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { signalConnect, signalEmit } from "@gtkx/gi/gobject";
            export const connect = signalConnect;
            export const emit = signalEmit;`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
    });

    it("emits declarations for exported classes that declare signals with withSignals", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Application } from "@gtkx/gi/gio";
            import { Object as GObject, TYPE_INT } from "@gtkx/gi/gobject";
            import { registerClass, withSignals } from "@gtkx/runtime";
            class CounterBase extends withSignals(GObject, {
                "cycle-completed": { paramTypes: [TYPE_INT] },
                "source-changed": { paramTypes: [GObject] },
            }) {
                tick(cycles: number): void {
                    this.emit("cycle-completed", cycles);
                    // @ts-expect-error unknown signal
                    this.emit("cycle-complete", cycles);
                }
            }
            export const Counter = registerClass(CounterBase, { typeName: "ConsumerExportedCounter" });
            export class ServiceBase extends withSignals(Application, { ticked: { paramTypes: [TYPE_INT] } }) {
                tick(): void {
                    this.emit("ticked", 1);
                    this.emit("activate");
                }
            }
            export const Service = registerClass(ServiceBase, {
                typeName: "ConsumerExportedService",
                signals: { "owner-changed": { paramTypes: [Application], returnType: GObject } },
            });
            new Counter().connect("cycle-completed", () => {});
            new Service({ applicationId: "org.example.Service" }).on("ticked", () => {});`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
    });

    it("emits declarations for an exported instance of a class that withSignals returns", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        const consumer = `import { Application } from "@gtkx/gi/gio";
            import { withSignals } from "@gtkx/runtime";
            export const app = new (withSignals(Application, { ticked: {} }))({ applicationId: "a.b" });
            app.on("ticked", () => {}).on("activate", () => {});`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
    });

    it("compiles declarations that name the deprecated SignalBaseClass", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        writeFileSync(
            join(directory.path, "service.ts"),
            `import { Application, type ApplicationConstructorProps } from "@gtkx/gi/gio";
            import type { SignalBaseClass, SignalSpec } from "@gtkx/runtime";
            declare const ServiceBase_base: SignalBaseClass<Application, [props?: ApplicationConstructorProps | undefined], Record<"ticked", SignalSpec>, false>;
            export declare class ServiceBase extends ServiceBase_base {}`,
        );

        const consumer = `import { ServiceBase } from "./service.js";
            const service = new ServiceBase({ applicationId: "org.example.Service" });
            service.on("ticked", () => {}).on("activate", () => {});
            export const id: string | null = service.getApplicationId();
            // @ts-expect-error unknown signal
            service.on("tickd", () => {});`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("emits declarations for the element of a registered class that another module exports", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });

        writeFileSync(
            join(directory.path, "service.ts"),
            `import { Application } from "@gtkx/gi/gio";
            import { registerClass } from "@gtkx/runtime";
            export class ServiceBase extends Application {}
            export const Service = registerClass(ServiceBase, { typeName: "ConsumerElementService" });
            export type Service = InstanceType<typeof Service>;`,
        );

        const consumer = `import type { GApplicationProps } from "@gtkx/jsx/gio";
            import { createElementComponent } from "@gtkx/react";
            import { Service } from "./service.js";
            export const ServiceElement = createElementComponent<GApplicationProps<Service>>("ConsumerElementService", Service);
            export const service = new Service({ applicationId: "org.example.Service" });`;

        expect(diagnostics(directory.path, consumer, { declaration: true })).toEqual([]);
    });

    it("keeps the types and documentation of a registered class in the declarations of a library", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });

        emitLibrary(
            directory.path,
            `import { Application } from "@gtkx/gi/gio";
            import { paramSpecInt, ParamFlags } from "@gtkx/gi/gobject";
            import type { GApplicationProps } from "@gtkx/jsx/gio";
            import { createElementComponent } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            export class ServiceBase extends Application {
                /** Requests served at once. */
                declare capacity: number;
                fallback: Service | null = null;
            }
            export const Service = registerClass(ServiceBase, {
                typeName: "LibraryService",
                properties: { capacity: paramSpecInt("capacity", null, null, 0, 100, 0, ParamFlags.READWRITE) },
                signals: { served: {} },
            });
            export type Service = InstanceType<typeof Service>;
            export const ServiceElement = createElementComponent<GApplicationProps<Service>>("LibraryService", Service);`,
        );

        const consumer = `import { Service, ServiceElement } from "./library.js";
            export { ServiceElement };
            const service = new Service({ capacity: 2 });
            service.fallback = new Service();
            service.fallback.connect("served", () => {});
            // @ts-expect-error the property holds a number
            service.capacity = "two";
            // @ts-expect-error the field holds a service
            service.fallback = "none";
            // @ts-expect-error the class declares no such signal
            service.fallback.connect("refused", () => {});`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);

        expect(propDocumentation(directory.path, consumer).ServiceElement?.[0]).toHaveProperty(
            "capacity",
            "Requests served at once.",
        );
    });

    it.each([
        { mode: "the object only by default", v3WiderPropTypes: false },
        { mode: "the element that creates it under future.v3WiderPropTypes", v3WiderPropTypes: true },
    ])("takes, for an object property of a registered class, $mode", async ({ v3WiderPropTypes }) => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({
            libraries: ["Gtk-4.0"],
            girPath: resolveGirPath(undefined, directory.path),
            gi,
            jsx,
            future: { v3WiderPropTypes },
        });

        const elements = [
            "export const paintable = createElement(FrameElement, { paintable: createElement(GtkWidgetPaintable) });",
            "export const adjustment = createElement(FrameElement, { adjustment: createElement(GtkAdjustment) });",
        ];

        const consumer = `import { createElement } from "react";
            import { Paintable, RGBA } from "@gtkx/gi/gdk";
            import { ParamFlags, paramSpecBoxed, paramSpecObject } from "@gtkx/gi/gobject";
            import { Adjustment, Widget, Window } from "@gtkx/gi/gtk";
            import { GtkAdjustment, GtkWidgetPaintable, type GtkWidgetProps, GtkWindow } from "@gtkx/jsx/gtk";
            import { createElementComponent } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            class FrameBase extends Widget {
                declare paintable: Paintable | null;
                declare adjustment: Adjustment;
                declare owner: Window | null;
                declare color: RGBA | null;
            }
            const Frame = registerClass(FrameBase, {
                typeName: "ConsumerObjectFrame",
                properties: {
                    paintable: paramSpecObject("paintable", null, null, Paintable, ParamFlags.READWRITE),
                    adjustment: paramSpecObject("adjustment", null, null, Adjustment, ParamFlags.READWRITE),
                    owner: paramSpecObject("owner", null, null, Window, ParamFlags.READWRITE),
                    color: paramSpecBoxed("color", null, null, RGBA, ParamFlags.READWRITE),
                },
            });
            const FrameElement = createElementComponent<GtkWidgetProps<InstanceType<typeof Frame>>>("ConsumerObjectFrame", Frame);
            export const objects = createElement(FrameElement, {
                paintable: null,
                adjustment: new Adjustment(),
                onNotifyAdjustment: (adjustment) => adjustment.getValue(),
            });
            // @ts-expect-error the property never holds null
            export const missing = createElement(FrameElement, { adjustment: null });
            // @ts-expect-error a window is not created for another element
            export const owner = createElement(FrameElement, { owner: createElement(GtkWindow) });
            // @ts-expect-error no element creates a color
            export const color = createElement(FrameElement, { color: createElement(GtkAdjustment) });
            ${expectedLines(elements, v3WiderPropTypes).join("\n")}`;

        expect(diagnostics(directory.path, consumer)).toEqual([]);
    });

    it("documents an element's props from the fields of its registered class", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Gio-2.0"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });

        const consumer = `import { Application } from "@gtkx/gi/gio";
            import { paramSpecInt, ParamFlags } from "@gtkx/gi/gobject";
            import type { GApplicationProps } from "@gtkx/jsx/gio";
            import { createElementComponent } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            class ServiceBase extends Application {
                /** Requests served at once. */
                declare capacity: number;
            }
            const Service = registerClass(ServiceBase, {
                typeName: "ConsumerDocumentedService",
                properties: { capacity: paramSpecInt("capacity", null, null, 0, 100, 0, ParamFlags.READWRITE) },
            });
            export const ServiceElement = createElementComponent<GApplicationProps<InstanceType<typeof Service>>>("ConsumerDocumentedService", Service);`;

        expect(propDocumentation(directory.path, consumer).ServiceElement?.[0]).toHaveProperty(
            "capacity",
            "Requests served at once.",
        );
    });

    it("shows what a built-in props type documents in place of the library's text", async () => {
        using directory = createProject();
        const { gi, jsx } = resolveStore(directory.path);

        if (jsx === null) {
            throw new Error("JSX store was not resolved");
        }

        await runCodegen({ libraries: ["Adw-1"], girPath: resolveGirPath(undefined, directory.path), gi, jsx });
        const { props } = await resolveElementOptions({}, directory.path);

        const consumer = Object.entries(props).map(([name, declared]) => {
            const namespace = /^(?:Adw|Gtk)/.exec(name)?.[0].toLowerCase() ?? "gio";
            const shown = `import("@gtkx/jsx/${namespace}").${name}Props`;

            return `export declare const ${name}: (shown: ${shown}, declared: import("${declared.module}").${declared.export}) => void;`;
        });

        const documented = Object.entries(propDocumentation(directory.path, consumer.join("\n"))).flatMap(
            ([name, [shown = {}, declared = {}]]) =>
                Object.entries(declared)
                    .filter(([prop, text]) => text !== "" && prop in shown)
                    .map(([prop, text]) => ({ prop: `${name}.${prop}`, text, shown: shown[prop] })),
        );

        expect(documented.map(({ prop }) => prop)).toEqual(
            expect.arrayContaining(["GtkMediaFile.file", "GtkWindow.transientFor"]),
        );

        expect(documented.filter(({ text, shown }) => shown !== text)).toEqual([]);
    });

    it("finds GIR files in the gir-1.0 directory under the introspection libdir", async () => {
        using directory = createProject();
        const bin = join(directory.path, "bin");
        const libdir = join(directory.path, "lib", "multiarch");
        mkdirSync(bin);
        mkdirSync(join(libdir, "gir-1.0"), { recursive: true });

        writeFileSync(
            join(bin, "pkg-config"),
            `#!${process.execPath}\nimport { execFileSync } from "node:child_process";\nconst args = process.argv.slice(2);\nprocess.stdout.write(args[0] === "--variable=libdir" ? ${JSON.stringify(libdir)} : execFileSync(${JSON.stringify(resolveExecutable("pkg-config"))}, args, { encoding: "utf8" }));\n`,
            { mode: 0o755 },
        );

        writeFileSync(
            join(libdir, "gir-1.0", "Multiarch-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
               xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
               <include name="GObject" version="2.0"/>
               <namespace name="Multiarch" version="1.0" shared-library="libgio-2.0.so.0" c:prefix="G">
                 <class name="Cancellable" parent="GObject.Object" glib:type-name="GCancellable"
                   glib:get-type="g_cancellable_get_type">
                   <constructor name="new" c:identifier="g_cancellable_new">
                     <return-value transfer-ownership="full"><type name="Cancellable"/></return-value>
                   </constructor>
                 </class>
               </namespace>
             </repository>`,
        );

        vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["Multiarch-1.0"], girPath: resolveGirPath(undefined, directory.path), gi });

        expect(
            diagnostics(
                directory.path,
                `import { Cancellable } from "@gtkx/gi/multiarch"; export const cancellable: Cancellable = Cancellable.new();`,
            ),
        ).toEqual([]);
    });

    it.each([
        { variable: "GI_GIR_PATH", valueFor: (prefix: string) => join(prefix, "share/gir-1.0") },
        { variable: "XDG_DATA_HOME", valueFor: (prefix: string) => join(prefix, "share") },
        { variable: "XDG_DATA_DIRS", valueFor: (prefix: string) => `${join(prefix, "share")}:/usr/share` },
    ])("finds GIR files in a prefix that $variable names, before the system's", async ({ variable, valueFor }) => {
        using directory = createProject();
        const prefix = join(directory.path, "prefix");
        writeUnboundGir(prefix, 'shared-library="libgio-2.0.so.0"');
        vi.stubEnv(variable, valueFor(prefix));

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        const { gi } = resolveStore(directory.path);
        const girPath = resolveGirPath(undefined, directory.path);
        await runCodegen({ libraries: ["Unbound-1.0"], girPath, gi });

        expect(
            diagnostics(
                directory.path,
                `import { dbusIsName } from "@gtkx/gi/unbound"; export const isName: boolean = dbusIsName("org.gtkx");`,
            ),
        ).toEqual([]);

        expect(girPath.indexOf(join(prefix, "share/gir-1.0"))).toBeLessThan(girPath.indexOf("/usr/share/gir-1.0"));
    });

    it("leaves library teardown to process exit", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await runCodegen({ libraries: ["GtkSource-5"], girPath: resolveGirPath(undefined, directory.path), gi });
        const bootstrap = readFileSync(join(gi.linkDir, "gtksource", "bootstrap.js"), "utf8");
        expect(bootstrap).toContain("init();");
        expect(bootstrap).not.toContain("finalize");
    });

    it("rejects missing and malformed metadata without publishing a store", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        await expect(runCodegen({ libraries: ["Missing-1.0"], girPath: [directory.path], gi })).rejects.toThrow();
        const metadata = join(directory.path, "Broken-1.0.gir");
        mkdirSync(dirname(metadata), { recursive: true });
        writeFileSync(metadata, "<repository><namespace>");
        await expect(runCodegen({ libraries: ["Broken-1.0"], girPath: [directory.path], gi })).rejects.toThrow();
    });

    it("loads the bindings of a libadwaita with sidebars where the library has none", async () => {
        using directory = createProject();
        const { gi } = resolveStore(directory.path);
        const hiddenSidebar = join(directory.path, "hidden-sidebar.so");

        execFileSync(resolveExecutable("gcc"), [
            "-shared",
            "-fPIC",
            "-Wall",
            "-Wextra",
            "-Werror",
            join(import.meta.dirname, "fixtures/hidden-sidebar.c"),
            "-o",
            hiddenSidebar,
        ]);

        await runCodegen({ libraries: ["Adw-1"], girPath: resolveGirPath(undefined, directory.path), gi });

        writeFileSync(
            join(directory.path, "consumer.ts"),
            `import { Sidebar, TabView } from "@gtkx/gi/adw";
            console.log(JSON.stringify([Sidebar.name, TabView.name]));`,
        );

        onTestFinished(await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" })));

        const output = execFileSync(process.execPath, ["consumer.ts"], {
            cwd: directory.path,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
            env: { ...process.env, LD_PRELOAD: hiddenSidebar },
        });

        expect(JSON.parse(output)).toEqual(["Sidebar", "TabView"]);
    });
});

describe("documentation of asynchronous methods, virtual methods and ownership", () => {
    let member: (name: string) => string;
    let declarations = "";

    aroundAll(async (runSuite) => {
        using directory = createProject();
        writeFileSync(join(directory.path, "Post-1.0.gir"), POST_GIR);

        const options = {
            libraries: ["Post-1.0"],
            girPath: resolveGirPath([directory.path], directory.path),
            future: { v3AsyncVfuncs: true as const },
        };

        const { gi } = resolveStore(directory.path);
        await runCodegen({ ...options, gi });
        declarations = readFileSync(join(realpathSync(gi.storeDir), "post", "post.d.ts"), "utf8");
        const reference = loadApiReference({ ...options, resolveFrom: directory.path });

        member = (name) => {
            const result = reference.lookup(`Post.Office.${name}`);

            return result.outcome === "page" ? result.markdown : "";
        };

        await runSuite();
    });

    const declared = (name: string) =>
        declarations
            .split(new RegExp(`\\n\\s*(?:protected )?${name}\\(`))[0]
            ?.split("/**")
            .at(-1);

    it("describes the promise of an asynchronous method instead of the callback and finish function of C", () => {
        for (const name of ["sendAsync", "vfuncSendAsync"]) {
            for (const documentation of [member(name), declared(name)]) {
                expect(documentation).toContain("Sends the parcel.");
                expect(documentation).toContain("The promise settles when the parcel arrives.");
                expect(documentation).toContain("the receipt");
                expect(documentation).not.toMatch(/callback|sendFinish/i);
            }
        }

        expect(member("sendAsync")).toMatch(/- `cancellable`: .*`AbortSignal`/);
        expect(declared("sendAsync")).toMatch(/@param cancellable .*`AbortSignal`/);
    });

    it("documents the arguments, results and errors of a virtual method, and that chaining up can throw", () => {
        const weigh = member("vfuncWeigh");
        expect(weigh).toContain("- `parcel`: the parcel on the scale");

        expect(weigh).toMatch(
            /\*\*Returns\*\*[^*]*`result`: the weight in grams[^*]*`cents`: location to store the postage/,
        );

        expect(weigh).toContain("**Throws**");

        expect(declared("vfuncWeigh")).toMatch(
            /@returns[^@]*`result`: the weight in grams[^@]*`cents`: location to store the postage/,
        );

        expect(declared("vfuncWeigh")).toMatch(/`super\.vfuncWeigh\(\)`[^@]*throws/);
        expect(member("vfuncSendAsync")).toContain("rejects");
    });

    it("documents the outputs that a signal handler returns", () => {
        expect(member("weighed")).toMatch(/`result`: the weight in grams[^*]*`cents`: location to store the postage/);
    });

    it("says when a function takes ownership of a file descriptor, and leaves out ownership of memory", () => {
        for (const documentation of [member("adopt"), declared("adopt")]) {
            expect(documentation).toContain("takes ownership of `lineFd`; you must not close it");
        }

        for (const documentation of [member("keep"), declared("keep")]) {
            expect(documentation).toContain("Keeps a parcel.");
            expect(documentation).not.toContain("ownership");
        }
    });
});

describe("built-in element reference", () => {
    let outDir = "";

    aroundAll(async (runSuite) => {
        using directory = createProject();
        outDir = join(directory.path, "reference");

        writeDocs({
            ...(await resolveElementOptions({}, directory.path)),
            libraries: ["Adw-1"],
            girPath: resolveGirPath(undefined, directory.path),
            resolveFrom: directory.path,
            outDir,
        });

        await runSuite();
    });

    const page = (namespace: string, name: string) => readFileSync(join(outDir, namespace, `${name}.md`), "utf8");

    const block = (namespace: string, name: string, prop: string) =>
        page(namespace, name).split(`### \`${prop}\``)[1]?.split("### ")[0];

    it("documents the children slot of parent-created elements in place of their construct-only props", () => {
        expect(page("adw", "layout")).toContain("### `children`");
        expect(page("adw", "layout")).not.toContain("### `content`");
        expect(page("adw", "view-stack-page")).toContain("### `children`");
        expect(page("adw", "view-stack-page")).not.toContain("### `child`\n");
        expect(page("adw", "layout-slot")).toContain("### `id`");
        expect(page("adw", "layout-slot")).not.toContain("### `children`");
    });

    it("documents a configured prop that replaces an omitted construct-only prop of a parent-created element", () => {
        expect(page("gtk", "notebook-page")).toContain("### `tab`");
        expect(page("gtk", "notebook-page")).not.toContain("### `menu`");
    });

    it("marks configured construct-only props as construct-only", () => {
        expect(block("gio", "menu-item", "label")).toContain("construct-only");
        expect(block("gio", "menu-item", "action")).toContain("construct-only");
        expect(block("gio", "menu-item", "section")).not.toContain("construct-only");
        expect(block("gtk", "shortcut-trigger", "accelerator")).toContain("construct-only");
    });

    it("describes configured prop types with their public names and fields", () => {
        expect(block("gtk", "level-bar", "offsets")).toContain(
            "- `name: string`: Style class applied to the bar's blocks",
        );

        expect(block("gtk", "level-bar", "offsets")).toContain("- `value?: number`: Upper bound of that interval");
        expect(block("gtk", "constraint-layout", "vfl")).toContain("- `views?: Map<string, Gtk.ConstraintTarget>`");
        expect(block("gio", "menu", "items")).toContain("- `submenu?: MenuItem[] | NativeInstance<Gio.MenuModel>`");
        expect(block("gio", "menu", "items")).toContain("- `hiddenWhen?:");
        expect(block("gio", "menu", "items")).toContain("- `icon?: (string | NativeInstance<Gio.Icon>) | null`");
        expect(block("gtk", "widget", "style")).not.toContain("- `");
        expect(block("adw", "alert-dialog", "responses")).toContain("- `appearance?: Adw.ResponseAppearance`");
        expect(block("gtk", "widget", "textDirection")).toContain("`Gtk.TextDirection | null | undefined`");
    });

    it("renders GIR enumeration member links with the emitted member names", () => {
        expect(page("adw", "toast-overlay")).toContain("uses the `Gtk.AccessibleRole.GROUP` role");
        expect(page("adw", "toast-overlay")).not.toContain("`Gtk.AccessibleRole.group`");
    });

    it("documents element constructors and defaults as the declarations type them", () => {
        expect(page("gtk", "overlay")).toContain("new(): Gtk.Overlay");
        expect(page("adw", "timed-animation")).toMatch(/new\([^)]*\): Adw\.TimedAnimation/);
        expect(page("gtk", "range")).toContain("default `1.7976931348623157e+308`");
        expect(page("gtk", "aspect-frame")).toContain("default `0.5`");
        expect(page("gtk", "progress-bar")).toContain("default `Gtk.Orientation.HORIZONTAL`");

        expect(page("gtk", "font-chooser-widget")).toContain(
            "default `Gtk.FontChooserLevel.STYLE | Gtk.FontChooserLevel.SIZE`",
        );
    });

    it("documents parent-owned props as elements that configure the parent's instance", () => {
        expect(block("adw", "application", "styleManager")).toContain("`ReactElement`");
        expect(block("adw", "application", "styleManager")).toContain("configures the instance the parent owns");
    });

    it("documents a prop that holds an object a container creates as taking no element", () => {
        expect(block("adw", "tab-view", "selectedPage")).not.toContain("ReactElement");
        expect(block("adw", "tab-bar", "view")).toContain("ReactElement");
    });

    it("shows the element that places a child on the pages of its container and of the element", () => {
        for (const [container, element] of [
            ["stack", "stack-page"],
            ["notebook", "notebook-page"],
            ["grid", "grid-layout-child"],
            ["assistant", "assistant-page"],
        ] as const) {
            const tag = `Gtk${element.split("-").map(upperFirst).join("")}`;

            for (const name of [container, element]) {
                expect(page("gtk", name)).toMatch(
                    new RegExp(`<Gtk${upperFirst(container)}>\\s*<${tag} [^<]*<\\w+>[^<]*</\\w+>\\s*</${tag}>`),
                );
            }
        }

        expect(page("gtk", "overlay")).toMatch(/overlay=\{\s*<GtkOverlayLayoutChild /);
        expect(page("adw", "view-stack")).toMatch(/<AdwViewStack>\s*<AdwViewStackPage /);
        expect(page("gtk", "box")).not.toContain("## Children");
    });

    it("documents the default prop of a controlled prop beside it", () => {
        expect(block("gtk", "entry", "defaultText")).toContain("`string`");
        expect(block("gtk", "entry", "defaultText")).toContain("from `GtkEditable`");
        expect(page("adw", "spin-row")).toContain("### `defaultValue`");
        expect(page("gtk", "window")).toContain("### `defaultVisible`");
        expect(page("gtk", "popover")).toContain("### `defaultVisible`");
    });
});
