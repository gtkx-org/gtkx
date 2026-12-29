import type { Profiler } from "node:inspector";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

type Surface = { owner: string; name: string; kind: string; isStatic: boolean };
type ScriptReport = Profiler.ScriptCoverage & { source: string };

const tests = join(import.meta.dirname, "../native");

const readReports = (directory: string) =>
    globSync("**/*.test.ts.json", { cwd: directory }).map((name) => ({
        name: name.replace(/\.json$/, ""),
        scripts: JSON.parse(readFileSync(join(directory, name), "utf8")) as ScriptReport[],
    }));

const keyFor = (surface: Surface): string =>
    `${surface.owner}.${surface.kind}:${surface.isStatic ? "static:" : ""}${surface.name}`;

const getName = (node: ts.Node & { name?: ts.DeclarationName }): string | undefined => {
    const name = node.name;

    return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined;
};

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
    ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) === true;

const getKind = (node: ts.Node): string =>
    ts.isGetAccessorDeclaration(node)
        ? "get"
        : ts.isSetAccessorDeclaration(node)
          ? "set"
          : ts.isConstructorDeclaration(node)
            ? "constructor"
            : "method";

const classOwner = (node: ts.ClassLikeDeclaration): string | undefined => {
    if (node.name !== undefined) {
        return node.name.text.replace(/^\$/, "");
    }

    let parent: ts.Node | undefined = node.parent;

    while (parent !== undefined && !ts.isSourceFile(parent)) {
        if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) && parent.name.text.startsWith("make")) {
            return parent.name.text.slice(4);
        }

        parent = parent.parent;
    }

    return undefined;
};

const functionSurface = (namespace: string, name: string): Surface => ({
    owner: namespace,
    name,
    kind: "function",
    isStatic: false,
});

const interfaceNames = (declaration: ts.SourceFile): Set<string> =>
    new Set(
        declaration.statements
            .filter(ts.isVariableStatement)
            .flatMap((statement) => statement.declarationList.declarations)
            .flatMap(({ name, type }) =>
                ts.isIdentifier(name) &&
                type !== undefined &&
                ts.isTypeReferenceNode(type) &&
                ts.isIdentifier(type.typeName) &&
                type.typeName.text === "InterfaceClass"
                    ? [name.text]
                    : [],
            ),
    );

const functionNames = (statement: ts.Statement): string[] => {
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
        return [];
    }

    if (ts.isFunctionDeclaration(statement)) {
        return statement.name === undefined ? [] : [statement.name.text];
    }

    return ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap(({ name, type }) =>
              ts.isIdentifier(name) && type !== undefined && ts.isFunctionTypeNode(type) ? [name.text] : [],
          )
        : [];
};

const interfaceMemberKinds = (member: ts.TypeElement): string[] => {
    if (ts.isMethodSignature(member)) {
        return ["method"];
    }

    if (!ts.isPropertySignature(member)) {
        return [];
    }

    return hasModifier(member, ts.SyntaxKind.ReadonlyKeyword) ? ["get"] : ["get", "set"];
};

const interfaceSurfaces = (statement: ts.InterfaceDeclaration): Surface[] =>
    statement.members.flatMap((member) => {
        const name = getName(member);

        if (name === undefined || name.startsWith("__") || ["on", "connect", "emit"].includes(name)) {
            return [];
        }

        return interfaceMemberKinds(member).map((kind) => ({
            owner: statement.name.text,
            name,
            kind,
            isStatic: false,
        }));
    });

const memberSurfaces = (owner: string, member: ts.ClassElement): Surface[] => {
    const name = ts.isConstructorDeclaration(member) ? "constructor" : getName(member);

    return name === undefined || name.startsWith("__") || ts.isPropertyDeclaration(member)
        ? []
        : [{ owner, name, kind: getKind(member), isStatic: hasModifier(member, ts.SyntaxKind.StaticKeyword) }];
};

const classSurfaces = (statement: ts.ClassDeclaration): Surface[] => {
    const owner = classOwner(statement);

    if (owner === undefined) {
        return [];
    }

    const isAbstract = hasModifier(statement, ts.SyntaxKind.AbstractKeyword);

    return statement.members
        .filter((member) => !(isAbstract && ts.isConstructorDeclaration(member)))
        .flatMap((member) => memberSurfaces(owner, member));
};

const declaredSurfaces = (namespace: string, declaration: ts.SourceFile): Surface[] => {
    const interfaces = interfaceNames(declaration);

    return declaration.statements.flatMap((statement) => {
        if (ts.isInterfaceDeclaration(statement)) {
            return interfaces.has(statement.name.text) ? interfaceSurfaces(statement) : [];
        }

        return ts.isClassDeclaration(statement)
            ? classSurfaces(statement)
            : functionNames(statement).map((name) => functionSurface(namespace, name));
    });
};

const assignedName = (fn: ts.ArrowFunction | ts.FunctionExpression): string | undefined =>
    ts.isVariableDeclaration(fn.parent) ? getName(fn.parent) : undefined;

const implementedSurfaces = (namespace: string, node: ts.Node): Surface[] => {
    if (ts.isClassElement(node) && ts.isClassLike(node.parent)) {
        const owner = classOwner(node.parent);

        return owner === undefined ? [] : memberSurfaces(owner, node);
    }

    if (ts.isFunctionDeclaration(node)) {
        return node.name === undefined ? [] : [functionSurface(namespace, node.name.text)];
    }

    const name = ts.isArrowFunction(node) || ts.isFunctionExpression(node) ? assignedName(node) : undefined;

    return name === undefined ? [] : [functionSurface(namespace, name)];
};

const executedKeys = (namespace: string, script: ScriptReport): string[] => {
    const source = ts.createSourceFile(script.url, script.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const implementations: { node: ts.Node; key: string }[] = [];

    const visit = (node: ts.Node): void => {
        implementations.push(
            ...implementedSurfaces(namespace, node).map((surface) => ({ node, key: keyFor(surface) })),
        );

        ts.forEachChild(node, visit);
    };

    visit(source);

    return script.functions.flatMap(({ ranges: [range] }) => {
        if (range === undefined || range.count === 0) {
            return [];
        }

        const match = implementations.find(
            ({ node }) => node.getStart(source) <= range.startOffset && node.end === range.endOffset,
        );

        return match === undefined ? [] : [match.key];
    });
};

const inventoryFor = (namespace: string, reports: ReturnType<typeof readReports>) => {
    const module = namespace.toLowerCase();
    const file = join(tests, "node_modules/@gtkx/gi", module, `${module}.d.ts`);
    const declaration = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const required = new Map(declaredSurfaces(namespace, declaration).map((surface) => [keyFor(surface), surface]));
    const evidence = new Map<string, Set<string>>();

    for (const report of reports) {
        const scripts = report.scripts.filter((script) => script.url.includes(`/${module}/${module}.js`));

        for (const key of scripts.flatMap((script) => executedKeys(namespace, script))) {
            if (required.has(key)) {
                evidence.getOrInsertComputed(key, () => new Set()).add(report.name);
            }
        }
    }

    return {
        generated: required.size,
        executed: evidence.size,
        remaining: [...required].filter(([key]) => !evidence.has(key)).map(([, surface]) => surface),
        evidence: Object.fromEntries(
            [...evidence].sort(([a], [b]) => a.localeCompare(b)).map(([key, suites]) => [key, [...suites].sort()]),
        ),
    };
};

const collectExecutedCoverage = (directory: string) => {
    const reports = readReports(directory);

    return {
        GIMarshallingTests: inventoryFor("GIMarshallingTests", reports),
        Regress: inventoryFor("Regress", reports),
    };
};

if (import.meta.main) {
    const directory = process.argv[2] ?? join(tests, "../../../../build/native-tests/coverage");
    const result = collectExecutedCoverage(directory);
    writeFileSync(join(directory, "inventory.json"), `${JSON.stringify(result, null, 4)}\n`);

    for (const [namespace, entry] of Object.entries(result)) {
        console.info(`${namespace}: ${entry.executed}/${entry.generated} generated APIs executed`);
    }
}

export { keyFor, collectExecutedCoverage };
