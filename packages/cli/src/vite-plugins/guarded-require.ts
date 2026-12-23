import type { Rollup } from "vite";
import { type NodePath, type ParseResult, parseSync, traverse } from "@babel/core";

type RequireCall = {
    specifier: string;
    isGuarded: boolean;
};

const REQUIRE = "require";
const GUARDED_BLOCK = "block";

const parseModule = (fileName: string, code: string): ParseResult => {
    const ast = parseSync(code, {
        ast: true,
        babelrc: false,
        configFile: false,
        filename: fileName,
        sourceType: "unambiguous",
        parserOpts: { allowReturnOutsideFunction: true },
    });

    if (ast === null) {
        throw new Error(`Cannot inspect ${fileName}`);
    }

    return ast;
};

const literalString = (path: NodePath): string | null => {
    if (path.isStringLiteral()) {
        return path.node.value;
    }

    if (!path.isTemplateLiteral() || path.node.expressions.length > 0) {
        return null;
    }

    return path.node.quasis[0]?.value.cooked ?? null;
};

/** Whether `path` is inside the block of a `try` statement that catches what the block throws. */
const isGuarded = (path: NodePath): boolean =>
    path.findParent(
        ({ key, parent }) => key === GUARDED_BLOCK && parent.type === "TryStatement" && parent.handler != null,
    ) !== null;

const requireCalls = (id: string, code: string): RequireCall[] => {
    const calls: RequireCall[] = [];

    traverse(parseModule(id, code), {
        CallExpression: (path) => {
            const [argument] = path.get("arguments");
            const specifier = argument === undefined ? null : literalString(argument);

            if (specifier !== null && path.get("callee").isIdentifier({ name: REQUIRE })) {
                calls.push({ specifier, isGuarded: isGuarded(path) });
            }
        },
    });

    return calls;
};

/** Lists the modules that `importer` loads with `require`, and whether every such call for a module is guarded. */
const requiredModules = async (ctx: Rollup.PluginContext, importer: string): Promise<Map<string, boolean>> => {
    const required: Map<string, boolean> = new Map();
    const code = ctx.getModuleInfo(importer)?.code ?? "";
    const calls = code.includes(REQUIRE) ? requireCalls(importer, code) : [];

    for (const { specifier, isGuarded: isGuardedCall } of calls) {
        const id = (await ctx.resolve(specifier, importer, { kind: "require-call" }))?.id;

        if (id !== undefined) {
            required.set(id, isGuardedCall && required.get(id) !== false);
        }
    }

    return required;
};

/** Whether an entry reaches the module `id` without a guarded `require` on the way. */
const isReachedUnguarded = async (
    ctx: Rollup.PluginContext,
    id: string,
    seen: Set<string> = new Set(),
): Promise<boolean> => {
    if (ctx.getModuleInfo(id)?.isEntry) {
        return true;
    }

    seen.add(id);

    for (const importer of moduleImporters(ctx, id)) {
        if (
            !seen.has(importer) &&
            (await requiredModules(ctx, importer)).get(id) !== true &&
            (await isReachedUnguarded(ctx, importer, seen))
        ) {
            return true;
        }
    }

    return false;
};

const moduleImporters = (ctx: Rollup.PluginContext, id: string): string[] => {
    const info = ctx.getModuleInfo(id);

    return info === null ? [] : [...info.importers, ...info.dynamicImporters];
};

export { isGuarded, isReachedUnguarded, literalString, moduleImporters, parseModule, requiredModules };
