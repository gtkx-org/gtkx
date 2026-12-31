import type { ConfigLoader } from "@gtkx/config";
import type { ESTree, UserConfig } from "vite";
import type { Plugin } from "vitest/config";
import { viteProjectRoot } from "@gtkx/config/internal";

const CACHE_NAME_RE = /^\$\d*$/;
const EARLY_RETURN_SENTINEL = "react.early_return_sentinel";

const isCacheSlot = (node: ESTree.Node): boolean =>
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    CACHE_NAME_RE.test(node.object.name) &&
    node.property.type === "Literal" &&
    typeof node.property.value === "number";

const usesCache = (node: ESTree.Node): boolean => {
    switch (node.type) {
        case "ExpressionStatement":
            return usesCache(node.expression);
        case "IfStatement":
            return usesCache(node.test);
        case "AssignmentExpression":
        case "BinaryExpression":
        case "LogicalExpression":
            return usesCache(node.left) || usesCache(node.right);
        default:
            return isCacheSlot(node);
    }
};

const isEarlyReturn = (node: ESTree.Node): boolean =>
    node.type === "IfStatement" &&
    node.test.type === "BinaryExpression" &&
    node.test.right.type === "CallExpression" &&
    node.test.right.arguments.some(
        (argument) => argument.type === "Literal" && argument.value === EARLY_RETURN_SENTINEL,
    );

/**
 * Leaves the code that the React Compiler adds to a component out of Vitest's coverage report, so that the report
 * counts the branches of the component's own source.
 *
 * The GTKX Vitest plugin sets it as `test.coverage.ignoreNode` in a project that compiles its components and has no
 * `ignoreNode` of its own. Vitest reads the coverage options from the root configuration only. When the root
 * configuration of a workspace does not use the plugin, set this function there:
 *
 * ```ts
 * import { ignoreCompilerNodes } from "@gtkx/cli/vitest-plugin";
 * import { defineConfig } from "vitest/config";
 *
 * export default defineConfig({
 *     test: { projects: ["apps/*"], coverage: { ignoreNode: ignoreCompilerNodes } },
 * });
 * ```
 *
 * Vitest calls it with the `v8` coverage provider, not with `istanbul`.
 *
 * @param node A node of the compiled module's syntax tree.
 * @returns Whether the report leaves out the node, or the node with everything inside it.
 */
const ignoreCompilerNodes = (node: ESTree.Node): boolean | "ignore-this-and-nested-nodes" =>
    isEarlyReturn(node) ? "ignore-this-and-nested-nodes" : usesCache(node);

function gtkxCompilerCoverage(loadConfig: ConfigLoader): Plugin {
    return {
        name: "gtkx:compiler-coverage",

        async config(config: UserConfig) {
            const { reactCompiler } = await loadConfig.resolve(viteProjectRoot(config));

            if (reactCompiler === null || config.test?.coverage?.ignoreNode !== undefined) {
                return;
            }

            return { test: { coverage: { ignoreNode: ignoreCompilerNodes } } };
        },
    };
}

export { gtkxCompilerCoverage, ignoreCompilerNodes };
