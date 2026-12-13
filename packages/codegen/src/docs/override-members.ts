import { sortStringsBy } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { ApiMemberKind } from "./api-reference.js";
import type { MemberSection } from "./symbol-page.js";
import { type GirNamespace, namespaceDirectory } from "../gir/namespace.js";
import { namespaceOverrides } from "../store/gi/overrides.js";
import { overrideModulePath } from "../store/gi-store.js";
import { type SignatureEntry, signatureMembers } from "./render.js";

/**
 * A member placed on the page of a class, interface, record or enum by its kind: one an override module adds or
 * redeclares, or one the bindings declare beyond the GIR entry.
 */
type PageMember = SignatureEntry & { kind: ApiMemberKind };

/** The members the overrides declare, keyed by the qualified name of the symbol they belong to, such as `GLib.Variant`. */
type OverrideMembers = ReadonlyMap<string, PageMember[]>;

type DeclaredMember = { owner: string; member: PageMember };

const PRINTER = ts.createPrinter({ removeComments: true });
const STATIC_KINDS: ReadonlySet<ApiMemberKind> = new Set(["constructor", "staticMethod"]);

const isStaticKind = (kind: ApiMemberKind): boolean => STATIC_KINDS.has(kind);

const printSignature = (source: ts.SourceFile, node: ts.Node): string =>
    PRINTER.printNode(ts.EmitHint.Unspecified, node, source).replace(/;$/, "");

const docText = (node: ts.Node): string =>
    ts
        .getJSDocCommentsAndTags(node)
        .filter(ts.isJSDoc)
        .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? "")
        .join("\n\n");

const declaredMember = (
    source: ts.SourceFile,
    owner: string,
    kind: ApiMemberKind,
    node: ts.TypeElement,
    signature: ts.Node = node,
): DeclaredMember => ({
    owner,
    member: {
        kind,
        name: node.name === undefined ? "constructor" : node.name.getText(source),
        signature: printSignature(source, signature),
        doc: docText(node),
    },
});

const instanceMember = (source: ts.SourceFile, owner: string, node: ts.TypeElement): DeclaredMember[] => {
    if (ts.isMethodSignature(node)) {
        return [declaredMember(source, owner, "method", node)];
    }

    return ts.isPropertySignature(node) ? [declaredMember(source, owner, "property", node)] : [];
};

const valueDeclarations = (source: ts.SourceFile, names: readonly string[]): ts.VariableDeclaration[] =>
    source.statements
        .filter(ts.isVariableStatement)
        .flatMap((statement) => [...statement.declarationList.declarations])
        .filter((declaration) => names.includes(declaration.name.getText(source)));

const localFunction = (source: ts.SourceFile, name: string): ts.SignatureDeclaration | undefined => {
    const declared = source.statements.find(
        (statement): statement is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(statement) && statement.name?.text === name,
    );
    const initializer = valueDeclarations(source, [name])[0]?.initializer;

    return declared ?? (initializer !== undefined && ts.isFunctionLike(initializer) ? initializer : undefined);
};

const propertyFunction = (
    source: ts.SourceFile,
    type: ts.TypeNode | undefined,
): ts.SignatureDeclaration | undefined => {
    if (type !== undefined && ts.isFunctionTypeNode(type)) {
        return type;
    }

    return type !== undefined && ts.isTypeQueryNode(type) && ts.isIdentifier(type.exprName)
        ? localFunction(source, type.exprName.text)
        : undefined;
};

const staticMember = (source: ts.SourceFile, owner: string, node: ts.TypeElement): DeclaredMember[] => {
    if (ts.isConstructSignatureDeclaration(node)) {
        return [declaredMember(source, owner, "constructor", node)];
    }

    if (ts.isMethodSignature(node)) {
        return [declaredMember(source, owner, "staticMethod", node)];
    }

    if (!ts.isPropertySignature(node)) {
        return [];
    }

    const fn = propertyFunction(source, node.type);

    if (fn === undefined) {
        return [];
    }

    const method = ts.factory.createMethodSignature(
        undefined,
        node.name,
        node.questionToken,
        fn.typeParameters,
        fn.parameters,
        fn.type,
    );

    return [declaredMember(source, owner, "staticMethod", node, method)];
};

const localTypeAlias = (source: ts.SourceFile, name: string): ts.TypeAliasDeclaration | undefined =>
    source.statements.find(
        (statement): statement is ts.TypeAliasDeclaration =>
            ts.isTypeAliasDeclaration(statement) && statement.name.text === name,
    );

const typeLiteralMembers = (source: ts.SourceFile, type: ts.TypeNode): ts.TypeElement[] => {
    if (ts.isTypeLiteralNode(type)) {
        return [...type.members];
    }

    if (ts.isIntersectionTypeNode(type)) {
        return type.types.flatMap((part) => typeLiteralMembers(source, part));
    }

    const alias =
        ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)
            ? localTypeAlias(source, type.typeName.text)
            : undefined;

    return alias === undefined ? [] : typeLiteralMembers(source, alias.type);
};

const isExportedStatement = (statement: ts.VariableStatement): boolean =>
    (ts.getModifiers(statement) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

const exportedNames = (source: ts.SourceFile): string[] =>
    source.statements.flatMap((statement) => {
        if (ts.isVariableStatement(statement) && isExportedStatement(statement)) {
            return statement.declarationList.declarations.map((declaration) => declaration.name.getText(source));
        }

        return ts.isExportDeclaration(statement) &&
            statement.exportClause !== undefined &&
            ts.isNamedExports(statement.exportClause)
            ? statement.exportClause.elements.map((element) => element.name.text)
            : [];
    });

const exportedStatics = (source: ts.SourceFile, names: readonly string[]): DeclaredMember[] =>
    valueDeclarations(source, names).flatMap((declaration) =>
        declaration.type === undefined
            ? []
            : typeLiteralMembers(source, declaration.type).flatMap((node) =>
                  staticMember(source, declaration.name.getText(source), node),
              ),
    );

const augmentedMembers = (source: ts.SourceFile, directory: string): DeclaredMember[] =>
    source.statements
        .filter(ts.isModuleDeclaration)
        .filter((statement) => statement.name.text === `../${directory}.js`)
        .flatMap((statement) =>
            statement.body !== undefined && ts.isModuleBlock(statement.body)
                ? statement.body.statements.filter(ts.isInterfaceDeclaration)
                : [],
        )
        .flatMap((declaration) =>
            declaration.members.flatMap((node) => instanceMember(source, declaration.name.text, node)),
        );

const namespaceMembers = (directory: string): DeclaredMember[] =>
    namespaceOverrides(directory).flatMap((override) => {
        const path = overrideModulePath(directory, override.module);
        const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);
        const published = override.exports === "*" ? exportedNames(source) : override.exports;

        return [...augmentedMembers(source, directory), ...exportedStatics(source, published)];
    });

const mergeOverloads = (members: PageMember[]): PageMember[] => {
    const merged: Map<string, PageMember> = new Map();

    for (const member of members) {
        const key = `${String(isStaticKind(member.kind))}:${member.name}`;
        const previous = merged.get(key);

        merged.set(
            key,
            previous === undefined
                ? member
                : {
                      ...previous,
                      signature: `${previous.signature}\n${member.signature}`,
                      doc: previous.doc.length > 0 ? previous.doc : member.doc,
                  },
        );
    }

    return [...merged.values()];
};

/**
 * Reads the members each namespace's override modules declare on its generated symbols: the instance members a
 * module augmentation of the namespace's bindings adds or redeclares, and the static members and constructors that the
 * type of a published replacement value, such as `GLib.Variant`, declares beside the generated class. Each member
 * keeps the signature and documentation its declaration gives, overloads together.
 */
const overrideMembers = (namespaces: GirNamespace[]): OverrideMembers => {
    const byOwner: Map<string, PageMember[]> = new Map();

    for (const namespace of namespaces) {
        for (const { owner, member } of namespaceMembers(namespaceDirectory(namespace))) {
            const key = `${namespace.name}.${owner}`;
            byOwner.set(key, [...(byOwner.get(key) ?? []), member]);
        }
    }

    return new Map([...byOwner].map(([owner, members]) => [owner, mergeOverloads(members)]));
};

/** The override members of one generated symbol, empty when the overrides declare none. */
const overrideMembersFor = (members: OverrideMembers, namespaceName: string, ownerName: string): PageMember[] =>
    members.get(`${namespaceName}.${ownerName}`) ?? [];

const sectionKindFor = (sections: MemberSection[], member: PageMember): ApiMemberKind =>
    sections.find(
        (section) =>
            isStaticKind(section.kind) === isStaticKind(member.kind) &&
            section.members.some((own) => own.name === member.name),
    )?.kind ?? member.kind;

/**
 * Places members in the sections of a page: a member replaces the member of the same name on its side of the class,
 * static or instance, and joins the section of its own kind otherwise. A member whose section the page lacks is left
 * out.
 */
const withMembers = (sections: MemberSection[], members: PageMember[]): MemberSection[] =>
    sections.map((section) => {
        const replacements = signatureMembers(
            members.filter((member) => sectionKindFor(sections, member) === section.kind),
        );
        const replaced = new Set(replacements.map((member) => member.name));

        return {
            ...section,
            members: sortStringsBy(
                [...section.members.filter((member) => !replaced.has(member.name)), ...replacements],
                (member) => member.name,
            ),
        };
    });

export { docText, overrideMembers, overrideMembersFor, withMembers, type PageMember, type OverrideMembers };
