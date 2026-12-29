import type { AST, Rule, SourceCode } from "eslint";
import ts from "typescript";

type Options = { entrypoints: string[] };
type LocatedComment = ReturnType<SourceCode["getAllComments"]>[number] & Pick<AST.Token, "loc" | "range">;

const ALLOWED_PATTERNS = [
    /^\/\s*<reference\s/,
    /^\s*@ts-expect-error\b/,
    /^\s*(?:eslint|oxlint)-(?:disable|enable)\b/,
    /^\s*@vite-ignore\b/,
    /^\s*[@#]__(?:PURE|NO_SIDE_EFFECTS)__/,
    /^\s*(?:v8|node)\s+ignore\b/,
    /^[\s*]*(?:TODO|FIXME)\b/,
];

const publicDeclarations = new WeakMap<ts.Program, Set<ts.Node>>();

const noComments: Rule.RuleModule = {
    meta: {
        type: "suggestion",
        docs: { description: "Allow only public API JSDoc, tool directives, TODO comments and FIXME comments" },
        messages: {
            prohibitedComment:
                "Remove this comment. Only public API JSDoc, tool directives, TODOs and FIXMEs belong in the code; " +
                "clarify anything else through naming and structure.",
            privateJsDoc:
                "Remove this JSDoc block. It documents a declaration that no public entrypoint exposes; " +
                "clarify it through naming and structure.",
        },
        schema: [
            {
                type: "object",
                properties: { entrypoints: { type: "array", items: { type: "string" } } },
                required: ["entrypoints"],
                additionalProperties: false,
            },
        ],
    },
    create(context) {
        const [{ entrypoints }] = context.options as [Options];
        const { program } = context.sourceCode.parserServices as { program?: ts.Program };
        const file = program?.getSourceFile(context.filename);
        const isEntrypoint = entrypoints.includes(context.filename);

        const isPublicJsDoc = (text: string, position: number): boolean => {
            if (program === undefined || file === undefined) {
                return false;
            }

            if (isEntrypoint && /@packageDocumentation\b/.test(text)) {
                return true;
            }

            const statement = file.statements.find((candidate) => hasPosition(candidate, position));

            if (statement === undefined || isInternalJsDoc(statement, text, position)) {
                return false;
            }

            return (
                isPublicStatement(statement, isEntrypoint, getPublicDeclarations(program, entrypoints)) &&
                !isInPrivateNode(statement, position)
            );
        };

        return {
            Program() {
                const { text } = context.sourceCode;

                for (const comment of context.sourceCode.getAllComments() as LocatedComment[]) {
                    if (isAllowedComment(comment, text)) {
                        continue;
                    }

                    const { type, value, loc, range } = comment;

                    if (type !== "Block" || !value.startsWith("*")) {
                        context.report({ loc, messageId: "prohibitedComment" });
                    } else if (!isPublicJsDoc(value, range[0])) {
                        context.report({ loc, messageId: "privateJsDoc" });
                    }
                }
            },
        };
    },
};

const isAllowedComment = ({ value, range }: LocatedComment, text: string): boolean =>
    text.startsWith("#!", range[0]) || ALLOWED_PATTERNS.some((pattern) => pattern.test(value));

const isInternalJsDoc = (statement: ts.Statement, text: string, position: number): boolean =>
    /@internal\b/.test(text) && position < statement.getStart();

const resolveDeclarations = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Declaration[] => {
    const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;

    return target?.declarations ?? [];
};

const getReferencedName = (node: ts.Node): ts.Node | undefined => {
    if (ts.isTypeReferenceNode(node)) {
        return node.typeName;
    }

    if (ts.isTypeQueryNode(node)) {
        return node.exprName;
    }

    return ts.isExpressionWithTypeArguments(node) ? node.expression : undefined;
};

const isPrivate = (node: ts.Node): boolean =>
    ts.isBlock(node) ||
    (ts.isArrowFunction(node.parent) && node.parent.body === node) ||
    (ts.canHaveModifiers(node) &&
        ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.PrivateKeyword) === true) ||
    (ts.isClassElement(node) && node.name !== undefined && ts.isPrivateIdentifier(node.name));

const findPublicDeclarations = (program: ts.Program, entrypoints: string[]): Set<ts.Node> => {
    const checker = program.getTypeChecker();
    const found = new Set<ts.Node>();

    const addReferences = (node: ts.Node): void => {
        if (isPrivate(node)) {
            return;
        }

        const name = getReferencedName(node);

        if (name !== undefined) {
            resolveDeclarations(checker, checker.getSymbolAtLocation(name)).forEach(addDeclaration);
        }

        ts.forEachChild(node, addReferences);
    };

    const addDeclaration = (declaration: ts.Declaration): void => {
        if (!found.has(declaration) && !program.isSourceFileFromExternalLibrary(declaration.getSourceFile())) {
            found.add(declaration);
            addReferences(declaration);
        }
    };

    for (const file of entrypoints.map((path) => program.getSourceFile(path))) {
        const module = file && checker.getSymbolAtLocation(file);

        for (const symbol of module ? checker.getExportsOfModule(module) : []) {
            resolveDeclarations(checker, symbol).forEach(addDeclaration);
        }
    }

    return found;
};

const getPublicDeclarations = (program: ts.Program, entrypoints: string[]): Set<ts.Node> => {
    const declarations = publicDeclarations.get(program) ?? findPublicDeclarations(program, entrypoints);
    publicDeclarations.set(program, declarations);

    return declarations;
};

const hasPosition = (node: ts.Node, position: number): boolean =>
    node.getFullStart() <= position && position < node.getEnd();

const isInPrivateNode = (node: ts.Node, position: number): boolean =>
    isPrivate(node) ||
    ts.forEachChild(node, (child) => hasPosition(child, position) && isInPrivateNode(child, position)) === true;

const isPublicStatement = (statement: ts.Statement, isEntrypoint: boolean, declarations: Set<ts.Node>): boolean =>
    (isEntrypoint && (ts.isModuleDeclaration(statement) || ts.isExportDeclaration(statement))) ||
    (ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement]).some((declaration) =>
        declarations.has(declaration),
    );

export { noComments };
