import type { AST, Rule, Scope, SourceCode } from "eslint";

type Section = "imports" | "types" | "constants" | "functions" | "classes" | "side effects" | "exports";
type Statement = SourceCode["ast"]["body"][number];
type Binding = Scope.Variable | string;
type Reference = { binding: Binding; isEager: boolean };
type Needs = { statements: Set<number>; bindings: Set<Binding> };
type Call = { node: Rule.Node; isBuiltIn: boolean };

type Module = {
    body: Statement[];
    references: Reference[][];
    declarations: Map<Binding, number[]>;
    calls: Set<number>;
    runs: Set<number>;
};

const ORDER: Section[] = ["imports", "types", "constants", "functions", "classes", "side effects", "exports"];
const MOVABLE_SECTIONS = new Set<Section>(["constants", "classes", "side effects"]);

const SECTIONS = new Map<string, Section>([
    ["ClassDeclaration", "classes"],
    ["ExportAllDeclaration", "exports"],
    ["ExportDefaultDeclaration", "exports"],
    ["ExportNamedDeclaration", "exports"],
    ["FunctionDeclaration", "functions"],
    ["ImportDeclaration", "imports"],
    ["TSDeclareFunction", "functions"],
    ["TSEnumDeclaration", "types"],
    ["TSInterfaceDeclaration", "types"],
    ["TSModuleDeclaration", "types"],
    ["TSTypeAliasDeclaration", "types"],
]);

const moduleOrder: Rule.RuleModule = {
    meta: {
        type: "suggestion",
        fixable: "code",
        docs: {
            description:
                "Lay out every module as imports, types, constants, functions, classes, side effects and exports, " +
                "without changing the order in which its code runs",
        },
        messages: {
            outOfOrder:
                "Move this above the {{blocker}} on line {{line}}. A module reads top to bottom as imports, types, " +
                "constants, functions, classes, side effects and exports.",
        },
        schema: [],
    },
    create(context) {
        const { sourceCode } = context;
        const calls: Call[] = [];

        return {
            ":matches(CallExpression, NewExpression, TaggedTemplateExpression, AwaitExpression)"(node: Rule.Node) {
                if (isLoadTime(sourceCode.getScope(node))) {
                    calls.push({ node, isBuiltIn: isBuiltInCall(sourceCode, node) });
                }
            },
            "Program:exit"() {
                const { body } = sourceCode.ast;
                const sections = resolveSections(readModule(sourceCode, calls));
                const sorted = ORDER.flatMap((section) => body.filter((_, index) => sections[index] === section));

                const fix = (fixer: Rule.RuleFixer): Rule.Fix[] =>
                    sorted.flatMap((statement, index) => {
                        const slot = body[index];
                        const text = sourceCode.text.slice(...getAttachedRange(sourceCode, statement));

                        return slot === undefined
                            ? []
                            : fixer.replaceTextRange(getAttachedRange(sourceCode, slot), text);
                    });

                for (const [index, statement] of body.entries()) {
                    const later = ORDER.slice(ORDER.indexOf(sections[index] ?? "exports") + 1);
                    const blocker = sections.slice(0, index).findIndex((section) => later.includes(section));

                    if (blocker !== -1) {
                        context.report({
                            node: statement,
                            messageId: "outOfOrder",
                            data: { blocker: sections[blocker] ?? "", line: String(body[blocker]?.loc?.start.line) },
                            fix,
                        });
                    }
                }
            },
        };
    },
};

const getOwnSection = (statement: Statement): Section => {
    if (statement.type !== "VariableDeclaration") {
        return SECTIONS.get(statement.type) ?? "side effects";
    }

    return statement.declarations.every(({ init }) => init?.type.endsWith("FunctionExpression"))
        ? "functions"
        : "constants";
};

const findStatement = (body: Statement[], node: { range?: AST.Range | undefined }): number =>
    body.findLastIndex(({ range }) => (range?.[0] ?? 0) <= (node.range?.[0] ?? 0));

const isLoadTime = (scope: Scope.Scope): boolean => scope.variableScope.type !== "function";

const isBuiltInCall = (sourceCode: SourceCode, node: Rule.Node): boolean => {
    if (node.type !== "CallExpression" && node.type !== "NewExpression") {
        return false;
    }

    const callee = node.callee.type === "MemberExpression" ? node.callee.object : node.callee;

    return callee.type === "Identifier" && sourceCode.isGlobalReference(callee);
};

const readReferences = ({ ast: { body }, scopeManager }: SourceCode, moduleScopes: Scope.Scope[]): Reference[][] => {
    const references = body.map((): Reference[] => []);

    for (const reference of scopeManager.scopes.flatMap((scope) => scope.references)) {
        const { from, identifier, resolved } = reference;
        const isType = "isTypeReference" in reference && reference.isTypeReference === true;

        if (!isType && (resolved === null || moduleScopes.includes(resolved.scope))) {
            references[findStatement(body, identifier)]?.push({
                binding: resolved ?? identifier.name,
                isEager: isLoadTime(from),
            });
        }
    }

    return references;
};

const readModule = (sourceCode: SourceCode, calls: Call[]): Module => {
    const { body } = sourceCode.ast;
    const moduleScopes = sourceCode.scopeManager.scopes.filter(({ type }) => type === "global" || type === "module");
    const variables = moduleScopes.flatMap((scope) => scope.variables);

    return {
        body,
        references: readReferences(sourceCode, moduleScopes),
        declarations: new Map(
            variables.map((variable) => [variable, variable.defs.map(({ name }) => findStatement(body, name))]),
        ),
        calls: new Set(calls.map(({ node }) => findStatement(body, node))),
        runs: new Set(calls.filter(({ isBuiltIn }) => !isBuiltIn).map(({ node }) => findStatement(body, node))),
    };
};

const collectNeeds = ({ body, references, declarations, calls }: Module, root: number): Needs => {
    const statements = new Set([root]);
    const bindings = new Set<Binding>();
    const isCalling = calls.has(root);

    for (const index of statements) {
        const used = references[index]?.filter(({ isEager }) => isEager || isCalling || index !== root) ?? [];

        for (const { binding } of used) {
            bindings.add(binding);

            (declarations.get(binding) ?? [])
                .filter((declaration) => declaration < root || body[declaration]?.type === "FunctionDeclaration")
                .forEach((declaration) => statements.add(declaration));
        }
    }

    return { statements, bindings };
};

const getLaterSection = (left: Section, right: Section): Section =>
    ORDER.indexOf(left) > ORDER.indexOf(right) ? left : right;

const resolveSections = (module: Module): Section[] => {
    const { body, runs } = module;
    const sections = body.map(getOwnSection);
    const changedBindings = new Set<Binding>();
    let lastRun: Section = "imports";

    for (const [index, section] of sections.entries()) {
        if (!MOVABLE_SECTIONS.has(section)) {
            continue;
        }

        const { statements, bindings } = collectNeeds(module, index);

        let resolved = [...statements]
            .filter((statement) => body[statement]?.type !== "FunctionDeclaration")
            .map((statement) => sections[statement] ?? section)
            .reduce(getLaterSection, section);

        if (!changedBindings.isDisjointFrom(bindings)) {
            resolved = getLaterSection(resolved, "side effects");
        }

        if (section === "side effects" || runs.has(index)) {
            resolved = getLaterSection(resolved, lastRun);
            lastRun = resolved;
        }

        sections[index] = resolved;

        if (section === "side effects") {
            bindings.forEach((binding) => changedBindings.add(binding));
        }
    }

    return sections;
};

const getAttachedRange = (sourceCode: SourceCode, statement: Statement): AST.Range => {
    const [statementStart, end] = sourceCode.getRange(statement);
    let start = statementStart;

    for (const comment of sourceCode.getCommentsBefore(statement).toReversed()) {
        const [commentStart, commentEnd] = sourceCode.getRange(comment);
        const gap = sourceCode.text.slice(commentEnd, start);

        if (/\S|\n[^\S\n]*\n/.test(gap) || sourceCode.text.startsWith("#!", commentStart)) {
            break;
        }

        start = commentStart;
    }

    return [start, end];
};

export { moduleOrder };
