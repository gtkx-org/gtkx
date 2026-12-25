import { join } from "node:path";
import ts from "typescript";
import type { JsDocDeprecation } from "../writer/doc-tags.js";
import { propsDependencies, type PropsDependencies } from "./props-dependencies.js";
import { VIRTUAL_GI_ROOT } from "./props-modules.js";
import { createPropsProgram, type PropsExport, type PropsProgramOptions } from "./props-program.js";

type PropTypeField = {
    name: string;
    type: string;
    doc: string;
    isOptional: boolean;
};

type PropTypeShape = {
    name: string;
    fields: PropTypeField[];
};

type HandwrittenProp = {
    name: string;
    type: string;
    doc: string;
    deprecation?: JsDocDeprecation | undefined;
    shapes: PropTypeShape[];
};

type PropsCatalog = {
    byType: Map<string, HandwrittenProp[]>;
    dependencies: PropsDependencies;
};

type ExportContext = {
    checker: ts.TypeChecker;
    declaration: ts.Node;
    type: ts.Type;
};

const WHITESPACE_RUN = /\s+/g;
const TYPE_FORMAT = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
const COMMENT_FREE_PRINTER = ts.createPrinter({ removeComments: true });

const exportContext = (program: ts.Program, entry: PropsExport): ExportContext => {
    const source = program.getSourceFile(entry.fileName);
    const checker = program.getTypeChecker();
    const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    const exported =
        moduleSymbol === undefined
            ? undefined
            : checker.getExportsOfModule(moduleSymbol).find((symbol) => symbol.name === entry.name);

    if (exported === undefined || source === undefined) {
        throw new Error(`${entry.fileName} exports no type named ${entry.name}`);
    }

    const symbol = (exported.flags & ts.SymbolFlags.Alias) === 0 ? exported : checker.getAliasedSymbol(exported);

    if ((symbol.flags & ts.SymbolFlags.Type) === 0) {
        throw new Error(`${entry.fileName} does not export ${entry.name} as a type`);
    }

    return {
        checker,
        type: checker.getDeclaredTypeOfSymbol(symbol),
        declaration: symbol.declarations?.[0] ?? source,
    };
};

const isSymbolProperty = (checker: ts.TypeChecker, property: ts.Symbol): boolean =>
    property.declarations?.some((declaration) => {
        const name = ts.getNameOfDeclaration(declaration);

        return (
            name !== undefined &&
            ts.isComputedPropertyName(name) &&
            (checker.getTypeAtLocation(name.expression).flags & ts.TypeFlags.ESSymbolLike) !== 0
        );
    }) === true;

const formatType = (context: ExportContext, type: ts.Type): string =>
    context.checker.typeToString(type, context.declaration, TYPE_FORMAT);

const formatDoc = (doc: string): string => doc.replaceAll(WHITESPACE_RUN, " ").trim();

const isDerivedType = (checker: ts.TypeChecker, node: ts.Node): boolean =>
    ts.isIndexedAccessTypeNode(node) ||
    (ts.isTypeReferenceNode(node) &&
        ((checker.getSymbolAtLocation(node.typeName)?.flags ?? 0) & ts.SymbolFlags.TypeParameter) !== 0) ||
    ts.forEachChild(node, (child) => isDerivedType(checker, child) || undefined) === true;

/**
 * `node` with each type that follows a `future` flag spelled as what every project can pass, whatever its flags: an
 * `ArrayProp<T>` as `T[]`, and a `SlotNode` as an element or an array of them.
 */
const spellOutFlaggedTypes = (node: ts.Node): ts.Node => {
    const visited = ts.visitEachChild(node, spellOutFlaggedTypes, undefined);

    if (!ts.isTypeReferenceNode(node) || !ts.isTypeReferenceNode(visited)) {
        return visited;
    }

    const name = node.typeName.getText();
    const [element] = visited.typeArguments ?? [];

    if (name === "SlotNode") {
        const reactElement = ts.factory.createTypeReferenceNode("ReactElement");

        return ts.factory.createUnionTypeNode([reactElement, ts.factory.createArrayTypeNode(reactElement)]);
    }

    return name === "ArrayProp" && element !== undefined ? ts.factory.createArrayTypeNode(element) : visited;
};

const propertyTypeText = (context: ExportContext, property: ts.Symbol, type: ts.Type): string => {
    const declaration = property.valueDeclaration;
    const node = declaration !== undefined && ts.isPropertySignature(declaration) ? declaration.type : undefined;

    return node === undefined || isDerivedType(context.checker, node)
        ? formatType(context, type)
        : COMMENT_FREE_PRINTER.printNode(ts.EmitHint.Unspecified, spellOutFlaggedTypes(node), node.getSourceFile())
              .replaceAll(WHITESPACE_RUN, " ")
              .trim();
};

const spellsOutFields = (node: ts.TypeNode, checker: ts.TypeChecker, file: ts.SourceFile): boolean => {
    if (ts.isTypeLiteralNode(node)) {
        return true;
    }

    if (ts.isIntersectionTypeNode(node)) {
        return node.types.every((member) => spellsOutFields(member, checker, file));
    }

    if (!ts.isTypeReferenceNode(node) || node.typeArguments !== undefined) {
        return false;
    }

    const declaration = checker.getSymbolAtLocation(node.typeName)?.declarations?.[0];

    return (
        declaration !== undefined &&
        ts.isTypeAliasDeclaration(declaration) &&
        declaration.getSourceFile() === file &&
        spellsOutFields(declaration.type, checker, file)
    );
};

const describedAlias = (context: ExportContext, type: ts.Type): ts.TypeAliasDeclaration | undefined => {
    const declaration = type.aliasSymbol?.declarations?.[0];
    const file = context.declaration.getSourceFile();

    return declaration !== undefined &&
        ts.isTypeAliasDeclaration(declaration) &&
        declaration.typeParameters === undefined &&
        declaration.getSourceFile() === file &&
        spellsOutFields(declaration.type, context.checker, file)
        ? declaration
        : undefined;
};

const toPropTypeField = (context: ExportContext, field: ts.Symbol): PropTypeField => {
    const { checker } = context;

    return {
        name: field.name,
        type: propertyTypeText(context, field, checker.getTypeOfSymbol(field)),
        doc: formatDoc(ts.displayPartsToString(field.getDocumentationComment(checker))),
        isOptional: (field.flags & ts.SymbolFlags.Optional) !== 0,
    };
};

const propTypeShapes = (context: ExportContext, type: ts.Type): PropTypeShape[] => {
    const { checker } = context;
    const shapes: Map<string, PropTypeShape> = new Map();
    const visit = (candidate: ts.Type): void => {
        if (candidate.isUnion()) {
            candidate.types.forEach(visit);
            return;
        }

        const element = checker.isArrayType(candidate)
            ? checker.getIndexTypeOfType(candidate, ts.IndexKind.Number)
            : undefined;

        if (element !== undefined) {
            visit(element);
            return;
        }

        const alias = describedAlias(context, candidate);

        if (alias === undefined || shapes.has(alias.name.text)) {
            return;
        }

        const fields = checker.getPropertiesOfType(candidate).filter((field) => !isSymbolProperty(checker, field));
        shapes.set(alias.name.text, {
            name: alias.name.text,
            fields: fields.map((field) => toPropTypeField(context, field)),
        });

        for (const field of fields) {
            visit(checker.getTypeOfSymbol(field));
        }
    };
    visit(type);

    return [...shapes.values()];
};

const findDeprecation = (checker: ts.TypeChecker, properties: ts.Symbol[]): JsDocDeprecation | undefined => {
    const tag = properties
        .flatMap((property) => property.getJsDocTags(checker))
        .find((candidate) => candidate.name === "deprecated");

    return tag === undefined ? undefined : { since: undefined, doc: formatDoc(ts.displayPartsToString(tag.text)) };
};

const indexDoc = (declaration: ts.IndexSignatureDeclaration | undefined): string => {
    if (declaration === undefined) {
        return "";
    }

    const comments = ts
        .getJSDocCommentsAndTags(declaration)
        .map((node) => (ts.isJSDoc(node) ? ts.getTextOfJSDocComment(node.comment) : undefined));

    return formatDoc(comments.filter((text) => text !== undefined).join(" "));
};

const declaredProps = (context: ExportContext): HandwrittenProp[] => {
    const { checker, type, declaration } = context;
    const properties = checker
        .getPropertiesOfType(type)
        .filter((property) => !isSymbolProperty(checker, property))
        .map((property) => {
            const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration);

            return {
                name: property.name,
                type: propertyTypeText(context, property, propertyType),
                doc: formatDoc(ts.displayPartsToString(property.getDocumentationComment(checker))),
                deprecation: findDeprecation(checker, [property]),
                shapes: propTypeShapes(context, propertyType),
            };
        });
    const indices = checker
        .getIndexInfosOfType(type)
        .filter((info) => (info.keyType.flags & ts.TypeFlags.ESSymbolLike) === 0)
        .map((info) => ({
            name: formatType(context, info.keyType).replaceAll("`", ""),
            type: formatType(context, info.type),
            doc: indexDoc(info.declaration),
            shapes: propTypeShapes(context, info.type),
        }));

    return [...properties, ...indices];
};

type UnionProp = {
    name: string;
    doc: string;
    deprecation?: JsDocDeprecation | undefined;
    keyType?: ts.TypeNode | undefined;
};

type UnionExport = {
    entry: PropsExport;
    props: UnionProp[];
};

const unionProps = (context: ExportContext, variants: readonly ts.Type[]): UnionProp[] => {
    const { checker } = context;
    const properties = Map.groupBy(
        variants
            .flatMap((variant) => checker.getPropertiesOfType(variant))
            .filter((property) => !isSymbolProperty(checker, property)),
        (property) => property.name,
    );
    const indices = Map.groupBy(
        variants
            .flatMap((variant) => checker.getIndexInfosOfType(variant))
            .filter((info) => (info.keyType.flags & ts.TypeFlags.ESSymbolLike) === 0),
        (info) => formatType(context, info.keyType),
    );

    return [
        ...[...properties].map(([name, members]) => ({
            name,
            doc: formatDoc(
                [
                    ...new Set(
                        members.map((property) => ts.displayPartsToString(property.getDocumentationComment(checker))),
                    ),
                ].join(" "),
            ),
            deprecation: findDeprecation(checker, members),
        })),
        ...[...indices].map(([name, members]) => {
            const [first] = members;
            const keyType =
                first === undefined
                    ? undefined
                    : checker.typeToTypeNode(first.keyType, context.declaration, ts.NodeBuilderFlags.NoTruncation);

            if (keyType === undefined) {
                throw new Error("Cannot represent a configured element prop index");
            }

            return {
                name: name.replaceAll("`", ""),
                doc: [...new Set(members.map((info) => indexDoc(info.declaration)))].filter(Boolean).join(" "),
                keyType,
            };
        }),
    ];
};

const propsProbe = (entries: UnionExport[]): string => {
    const statements = entries.flatMap(({ entry, props }) =>
        props.map((prop) => {
            const name =
                prop.keyType === undefined
                    ? ts.factory.createStringLiteral(prop.name)
                    : ts.factory.createComputedPropertyName(
                          ts.factory.createAsExpression(ts.factory.createIdentifier("undefined"), prop.keyType),
                      );
            const object = ts.factory.createObjectLiteralExpression([
                ts.factory.createPropertyAssignment(name, ts.factory.createIdentifier("undefined")),
            ]);
            const type = ts.factory.createImportTypeNode(
                ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(entry.fileName)),
                undefined,
                ts.factory.createIdentifier(entry.name),
            );

            return ts.factory.createExpressionStatement(ts.factory.createAsExpression(object, type));
        }),
    );
    const source = ts.factory.createSourceFile(
        statements,
        ts.factory.createToken(ts.SyntaxKind.EndOfFileToken),
        ts.NodeFlags.None,
    );

    return ts.createPrinter().printFile(source);
};

const contextualProps = (
    program: ts.Program,
    fileName: string,
    entries: UnionExport[],
): [string, HandwrittenProp[]][] => {
    const source = program.getSourceFile(fileName);

    if (source === undefined) {
        throw new Error("Cannot load configured element prop context");
    }

    const values: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isPropertyAssignment(node)) {
            values.push(node.initializer);
        }

        ts.forEachChild(node, visit);
    };
    visit(source);
    let index = 0;

    return entries.map(({ entry, props }) => {
        const context = exportContext(program, entry);

        return [
            entry.glibName,
            props.map((prop) => {
                const initializer = values[index++];
                const type = initializer === undefined ? undefined : context.checker.getContextualType(initializer);

                if (type === undefined) {
                    throw new Error("Cannot resolve a configured element prop context");
                }

                return {
                    name: prop.name,
                    type: formatType(context, type),
                    doc: prop.doc,
                    deprecation: prop.deprecation,
                    shapes: propTypeShapes(context, type),
                };
            }),
        ];
    });
};

const resolveUnionProps = (
    entries: UnionExport[],
    withSource: (fileName: string, source: string) => ts.Program,
): [string, HandwrittenProp[]][] => {
    if (entries.length === 0) {
        return [];
    }

    const fileName = join(VIRTUAL_GI_ROOT, "props.ts");

    return contextualProps(withSource(fileName, propsProbe(entries)), fileName, entries);
};

const createPropsCatalog = (options: PropsProgramOptions): PropsCatalog => {
    if (Object.keys(options.props).length === 0) {
        return { byType: new Map(), dependencies: propsDependencies(new Map(), []) };
    }

    const { program, exports, dependencies, withSource } = createPropsProgram(options);
    const unions: UnionExport[] = [];
    const byType: Map<string, HandwrittenProp[]> = new Map();

    for (const entry of exports) {
        const context = exportContext(program, entry);

        if (context.type.isUnion()) {
            unions.push({ entry, props: unionProps(context, context.type.types) });
        } else {
            byType.set(entry.glibName, declaredProps(context));
        }
    }

    return { byType: new Map([...byType, ...resolveUnionProps(unions, withSource)]), dependencies };
};

export { createPropsCatalog, type HandwrittenProp, type PropsCatalog, type PropTypeShape };
