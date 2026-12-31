import type { Plugin } from "vite";
import { type NodePath, type PluginObj, transformAsync, types } from "@babel/core";
import { isBuiltin } from "node:module";
import { literalString } from "./guarded-require.js";
import { expressionKind, getInitializer, isDependency, moduleLocation } from "./self-contained.js";
import { stripQuery } from "./strip-query.js";

const CREATE_REQUIRE = "createRequire";
const REQUIRE = "require";

const createdRequire = (callee: NodePath): NodePath | null => {
    const binding = callee.isIdentifier() ? callee.scope.getBinding(callee.node.name) : undefined;

    return binding?.constant ? getInitializer(binding) : callee;
};

const isModuleRequire = (callee: NodePath, file: string): boolean => {
    const created = createdRequire(callee);
    const [location] = created?.isCallExpression() ? created.get("arguments") : [];

    return (
        created !== null &&
        location !== undefined &&
        expressionKind(created) === "require" &&
        moduleLocation(location, file) === file
    );
};

const bundledRequires = (file: string): PluginObj => ({
    visitor: {
        CallExpression(path) {
            const callee = path.get("callee");
            const [argument] = path.get("arguments");
            const specifier = argument === undefined ? null : literalString(argument);

            if (specifier !== null && !isBuiltin(specifier) && isModuleRequire(callee, file)) {
                path.scope.rename(REQUIRE);
                callee.replaceWith(types.identifier(REQUIRE));
            }
        },
    },
});

function gtkxCreatedRequire(): Plugin {
    return {
        name: "gtkx:created-require",
        apply: "build",

        transform: {
            filter: { code: CREATE_REQUIRE },

            async handler(code, id) {
                if (!isDependency(id)) {
                    return null;
                }

                const file = stripQuery(id);

                const result = await transformAsync(code, {
                    filename: file,
                    babelrc: false,
                    configFile: false,
                    compact: false,
                    sourceMaps: true,
                    plugins: [bundledRequires(file)],
                });

                return result === null ? null : { code: result.code ?? code, map: result.map ?? null };
            },
        },
    };
}

export { gtkxCreatedRequire };
