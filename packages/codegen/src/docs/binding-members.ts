import { sanitizeTypeIdentifier } from "@gtkx/utils";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { ApiMemberKind } from "./api-reference.js";
import { getParentRef } from "../gir/ancestry.js";
import type { GirClass } from "../gir/class.js";
import type { GirEnum } from "../gir/enum.js";
import { type GirRecord, isGErrorRecord } from "../gir/record.js";
import { type Callables, dedupeCallables } from "../store/gi/callables.js";
import { renderClassConstructor } from "../store/gi/constructor-props.js";
import { gtypeMemberDeclaration, hasSourceGtype } from "../store/gi/gtype-binding.js";
import { renderInterfaceGuard } from "../store/gi/interface.js";
import { renderRecordConstructor } from "../store/gi/record-constructor.js";
import { ERROR_NAME_GETTER } from "../store/gi/record.js";
import { renderSignalMembers } from "../store/gi/signal.js";
import type { ModuleContext } from "../writer/context.js";
import { docText, type PageMember } from "./override-members.js";

/** A class, interface, record or enum whose page lists the members its bindings declare. */
type BindingMemberOwner =
    | { kind: "class" | "interface"; klass: GirClass }
    | { kind: "record"; record: GirRecord }
    | { kind: "enum"; enumeration: GirEnum };

type ParsedMember = { source: ts.SourceFile; node: ts.ClassElement };

const PRINTER = ts.createPrinter({ removeComments: true });

const RUNTIME_COMPILER_OPTIONS: ts.CompilerOptions = {
    noEmit: true,
    noLib: true,
    types: [],
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
};

const enumGtypeCache: { block: string | undefined } = { block: undefined };

const parseMembers = (blocks: readonly string[]): ParsedMember[] => {
    const source = ts.createSourceFile(
        "members.ts",
        `class Members {\n${blocks.join("\n")}\n}`,
        ts.ScriptTarget.ESNext,
        true,
    );

    return source.statements
        .filter(ts.isClassDeclaration)
        .flatMap((declaration) => declaration.members.map((node) => ({ source, node })));
};

const declaredParameter = (parameter: ts.ParameterDeclaration): ts.ParameterDeclaration =>
    parameter.initializer === undefined
        ? parameter
        : ts.factory.updateParameterDeclaration(
              parameter,
              parameter.modifiers,
              parameter.dotDotDotToken,
              parameter.name,
              ts.factory.createToken(ts.SyntaxKind.QuestionToken),
              parameter.type,
              undefined,
          );

const declaration = (node: ts.ClassElement): ts.Node => {
    if (ts.isConstructorDeclaration(node)) {
        return ts.factory.updateConstructorDeclaration(
            node,
            node.modifiers,
            node.parameters.map(declaredParameter),
            undefined,
        );
    }

    if (ts.isMethodDeclaration(node)) {
        return ts.factory.updateMethodDeclaration(
            node,
            node.modifiers,
            node.asteriskToken,
            node.name,
            node.questionToken,
            node.typeParameters,
            node.parameters.map(declaredParameter),
            node.type,
            undefined,
        );
    }

    if (ts.isGetAccessorDeclaration(node)) {
        return ts.factory.updateGetAccessorDeclaration(
            node,
            node.modifiers,
            node.name,
            node.parameters,
            node.type,
            undefined,
        );
    }

    return ts.isPropertyDeclaration(node)
        ? ts.factory.updatePropertyDeclaration(
              node,
              node.modifiers?.filter((modifier) => modifier.kind !== ts.SyntaxKind.DeclareKeyword),
              node.name,
              node.questionToken,
              node.type,
              undefined,
          )
        : node;
};

const isStatic = (node: ts.MethodDeclaration): boolean =>
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword);

const memberKind = (node: ts.ClassElement): ApiMemberKind => {
    if (ts.isConstructorDeclaration(node)) {
        return "constructor";
    }

    if (ts.isMethodDeclaration(node)) {
        return isStatic(node) ? "staticMethod" : "method";
    }

    return "property";
};

const memberEntry = ({ source, node }: ParsedMember): PageMember => ({
    kind: memberKind(node),
    name: node.name === undefined ? "constructor" : node.name.getText(source),
    signature: PRINTER.printNode(ts.EmitHint.Unspecified, declaration(node), source).replace(/;$/, ""),
    doc: docText(node),
});

/**
 * The declaration `@gtkx/runtime` publishes for a member of one of its exported types, with its documentation, as an
 * editor shows it on a generated value whose type includes that type.
 */
const runtimeMemberBlock = (typeName: string, memberName: string): string => {
    const origin = fileURLToPath(import.meta.url);
    const entry = ts.resolveModuleName("@gtkx/runtime", origin, RUNTIME_COMPILER_OPTIONS, ts.sys).resolvedModule;

    if (entry === undefined) {
        throw new Error("Cannot resolve the declarations of @gtkx/runtime");
    }

    const program = ts.createProgram([entry.resolvedFileName], RUNTIME_COMPILER_OPTIONS);
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(entry.resolvedFileName);
    const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    const exported = (moduleSymbol === undefined ? [] : checker.getExportsOfModule(moduleSymbol)).find(
        ({ name }) => name === typeName,
    );

    if (exported === undefined) {
        throw new Error(`@gtkx/runtime exports no ${typeName}`);
    }

    const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const member = checker.getDeclaredTypeOfSymbol(symbol).getProperty(memberName)?.valueDeclaration;

    if (member === undefined) {
        throw new Error(`@gtkx/runtime declares no ${typeName}.${memberName}`);
    }

    return member.getFullText().trim();
};

const enumGtypeBlock = (): string => (enumGtypeCache.block ??= runtimeMemberBlock("TypedEnum", "__type__"));

const callablesFor = (source: GirClass | GirRecord): Callables => ({
    constructors: dedupeCallables(source.constructors),
    functions: dedupeCallables(source.functions),
    methods: dedupeCallables(source.methods),
});

const classBlocks = (context: ModuleContext, klass: GirClass): string[] => {
    const hasParent = getParentRef(klass) !== undefined;
    const constructorBlock = renderClassConstructor(context, {
        klass,
        className: sanitizeTypeIdentifier(klass.name),
        hasParent,
        callables: callablesFor(klass),
    });

    return [
        ...(hasParent ? [] : [gtypeMemberDeclaration(context)]),
        ...(constructorBlock === undefined ? [] : [constructorBlock]),
        ...renderSignalMembers(context, klass),
    ];
};

const interfaceBlocks = (context: ModuleContext, iface: GirClass): string[] => [
    ...(hasSourceGtype(context.namespace, iface) ? [gtypeMemberDeclaration(context)] : []),
    renderInterfaceGuard(context, sanitizeTypeIdentifier(iface.name)),
];

const recordBlocks = (context: ModuleContext, record: GirRecord): string[] => {
    const isErrorSubclass = isGErrorRecord(context.namespace.name, record);
    const constructorBlock = renderRecordConstructor(context, {
        record,
        className: sanitizeTypeIdentifier(record.name),
        callables: callablesFor(record),
        isErrorSubclass,
    });

    return [
        ...(record.glibGetType === undefined ? [] : [gtypeMemberDeclaration(context)]),
        constructorBlock,
        ...(isErrorSubclass ? [ERROR_NAME_GETTER] : []),
    ];
};

const ownerBlocks = (context: ModuleContext, owner: BindingMemberOwner): string[] => {
    switch (owner.kind) {
        case "class": {
            return classBlocks(context, owner.klass);
        }
        case "interface": {
            return interfaceBlocks(context, owner.klass);
        }
        case "record": {
            return recordBlocks(context, owner.record);
        }
        case "enum": {
            return hasSourceGtype(context.namespace, owner.enumeration) ? [enumGtypeBlock()] : [];
        }
    }
};

/**
 * The members the bindings declare on a class, interface, record or enum beyond what its GIR entry describes: its
 * constructor, the GType on the prototype of a type no ancestor class carries it for, the GType of an enum, the signal
 * methods of `GObject.Object`, and the name of a `GLib.Error`. Each is read from the declaration the emitter renders
 * for it, or from `@gtkx/runtime` for an enum, so its signature and documentation are the ones the generated `.d.ts`
 * gives.
 */
const bindingMembersFor = (context: ModuleContext, owner: BindingMemberOwner): PageMember[] =>
    parseMembers(ownerBlocks(context, owner)).map(memberEntry);

export { bindingMembersFor, type BindingMemberOwner };
