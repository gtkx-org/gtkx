import vitest from "@vitest/eslint-plugin";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import functional from "eslint-plugin-functional";
import reactHooks from "eslint-plugin-react-hooks";
import vue from "eslint-plugin-vue";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import tseslint from "typescript-eslint";
import { noComments } from "./scripts/eslint/no-comments.ts";

type Manifest = { exports?: Record<string, string | { types: string }> };

const manifestEntrypoints = (path: string): string[] => {
    const { exports = {} } = JSON.parse(readFileSync(path, "utf8")) as Manifest;

    return Object.entries(exports)
        .filter(([subpath]) => subpath !== "./internal")
        .map(([, target]) => (typeof target === "string" ? target : target.types))
        .map((target) => join(dirname(path), target.replace(/^\.\/dist\/(.*)\.d\.ts$/, "src/$1.ts")));
};

const publicEntrypoints = [
    ...globSync(join(import.meta.dirname, "packages/!(native|utils)/package.json")).flatMap(manifestEntrypoints),
    ...globSync(join(import.meta.dirname, "packages/codegen/overrides/*/{index,overrides/*}.ts")),
    join(import.meta.dirname, "packages/react/src/prop-types.ts"),
    join(import.meta.dirname, "packages/runtime/src/public-bindings.ts"),
    join(import.meta.dirname, "packages/utils/src/class/any-class.ts"),
];

export default defineConfig(
    includeIgnoreFile(
        [".gitignore", "packages/native/.gitignore", "website/.gitignore"].map((path) =>
            join(import.meta.dirname, path),
        ),
        { gitignoreResolution: true },
    ),
    { ignores: [".codescythe-*/**"] },
    {
        files: ["**/*.{ts,tsx,js,mjs,vue}"],
        plugins: { gtkx: { rules: { "no-comments": noComments } } },
        rules: { "gtkx/no-comments": ["error", { entrypoints: publicEntrypoints }] },
    },
    {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
            parser: tseslint.parser,
            parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
        },
        plugins: { functional },
        rules: { "functional/prefer-tacit": "error" },
    },
    {
        files: ["**/tests/**/*.{ts,tsx}", "**/*.{test,spec,bench}.{ts,tsx}"],
        plugins: { vitest },
        rules: { "vitest/unbound-method": "error" },
    },
    {
        files: ["packages/react/src/components/controlled.tsx", "packages/e2e/tests/react/layout-effects.test.tsx"],
        plugins: { "react-hooks": { rules: reactHooks.rules, meta: reactHooks.meta } },
    },
    {
        files: ["packages/react/src/components/controlled.tsx"],
        rules: { "react-hooks/refs": "error" },
    },
    {
        files: ["packages/e2e/tests/react/layout-effects.test.tsx"],
        rules: { "react-hooks/set-state-in-effect": "error" },
    },
    {
        files: ["website/**/*.vue"],
        extends: [tseslint.configs.recommended, vue.configs["flat/essential"]],
        languageOptions: {
            parserOptions: { parser: tseslint.parser },
        },
        rules: { "vue/multi-word-component-names": "off" },
    },
);
