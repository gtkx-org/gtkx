import { sanitizeTypeIdentifier } from "@gtkx/utils";
import ts from "typescript";
import type { ApiMemberKind } from "./api-reference.js";
import { getParentRef } from "../gir/ancestry.js";
import type { GirClass } from "../gir/class.js";
import { type GirRecord, isGErrorRecord } from "../gir/record.js";
import { type Callables, dedupeCallables } from "../store/gi/callables.js";
import { renderClassConstructor } from "../store/gi/constructor-props.js";
import { gtypeMemberDeclaration, hasSourceGtype } from "../store/gi/gtype-binding.js";
import { renderInterfaceGuard } from "../store/gi/interface.js";
import { delegatedRecordConstructor, renderRecordConstructor } from "../store/gi/record-constructor.js";
import { ERROR_NAME_GETTER } from "../store/gi/record.js";
import { renderSignalMembers } from "../store/gi/signal.js";
import type { ModuleContext } from "../writer/context.js";
import type { PageMember } from "./override-members.js";
import { docMarkdown } from "./render.js";

/** A class, interface or record whose page lists the members its bindings declare. */
type BindingMemberOwner = { kind: "class" | "interface"; klass: GirClass } | { kind: "record"; record: GirRecord };

type ParsedMember = { source: ts.SourceFile; node: ts.ClassElement };

const PRINTER = ts.createPrinter({ removeComments: true });
const PROPS_PARAMETER = "props";

const MEMBER_DOCS: Readonly<Record<string, string>> = {
    __type__: "GType the instance's class is registered under, carried on the prototype.",
    connect:
        "Connects `handler` to the signal named `signal` and returns the handler ID that `disconnect` takes. " +
        "The handler receives the arguments the signal lists, without the emitting instance first, and returns " +
        'the value the signal expects, if any. A detailed name such as `"notify::label"` connects to one detail ' +
        "of the signal. With `isAfter`, the handler runs after the default handler rather than before.",
    emit:
        "Emits the signal named `sigName` with `args`, the arguments the signal lists without the emitting " +
        "instance, and returns the signal's return value.",
    name: 'Always `"GLib.Error"`, the name that messages and stack traces give the error.',
};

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

const thrownMessage = (node: ts.Node): string | undefined => {
    if (
        ts.isThrowStatement(node) &&
        ts.isNewExpression(node.expression) &&
        node.expression.arguments?.[0] !== undefined &&
        ts.isStringLiteral(node.expression.arguments[0])
    ) {
        return node.expression.arguments[0].text;
    }

    return ts.forEachChild(node, thrownMessage);
};

type ConstructorDocOptions = {
    context: ModuleContext;
    owner: BindingMemberOwner;
    source: ts.SourceFile;
    node: ts.ConstructorDeclaration;
};

const usesIdentifier = (node: ts.Node, source: ts.SourceFile, name: string): boolean =>
    (ts.isIdentifier(node) && node.getText(source) === name) ||
    (ts.forEachChild(node, (child) => usesIdentifier(child, source, name) || undefined) ?? false);

const constructorDoc = ({ context, owner, source, node }: ConstructorDocOptions): string => {
    const name = owner.kind === "record" ? owner.record.name : owner.klass.name;
    const qualified = `${context.namespace.name}.${sanitizeTypeIdentifier(name)}`;
    const delegated =
        owner.kind === "record" ? delegatedRecordConstructor(context, context.namespace.name, owner.record) : undefined;

    if (delegated !== undefined) {
        const summary = `\`new ${qualified}(...)\` calls \`${qualified}.new(...)\` with the same arguments.`;

        return [summary, docMarkdown(context.docLinks, delegated.doc)].filter((text) => text.length > 0).join("\n\n");
    }

    if (node.body !== undefined && usesIdentifier(node.body, source, PROPS_PARAMETER)) {
        const settings = owner.kind === "record" ? "fields" : "properties";

        return `\`new ${qualified}(props)\` creates an instance and sets the ${settings} that \`props\` gives.`;
    }

    const message = thrownMessage(node);

    return message === undefined
        ? `\`new ${qualified}()\` creates an instance.`
        : `\`new ${qualified}()\` throws an \`Error\`: ${message}`;
};

const memberEntry = (context: ModuleContext, owner: BindingMemberOwner, { source, node }: ParsedMember): PageMember => {
    const name = node.name === undefined ? "constructor" : node.name.getText(source);

    return {
        kind: memberKind(node),
        name,
        signature: PRINTER.printNode(ts.EmitHint.Unspecified, declaration(node), source).replace(/;$/, ""),
        doc: ts.isConstructorDeclaration(node)
            ? constructorDoc({ context, owner, source, node })
            : (MEMBER_DOCS[name] ?? ""),
    };
};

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
    }
};

/**
 * The members the bindings declare on a class, interface or record beyond what its GIR entry describes: its
 * constructor, the GType on the prototype of a type no ancestor class carries it for, the signal methods of
 * `GObject.Object`, and the name of a `GLib.Error`. Each is read from the declaration the emitter renders for
 * it, so its signature is the one the generated `.d.ts` gives, and described for an app author.
 */
const bindingMembersFor = (context: ModuleContext, owner: BindingMemberOwner): PageMember[] =>
    parseMembers(ownerBlocks(context, owner)).map((member) => memberEntry(context, owner, member));

export { bindingMembersFor, type BindingMemberOwner };
