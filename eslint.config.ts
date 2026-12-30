import stylistic from "@stylistic/eslint-plugin";
import vitest from "@vitest/eslint-plugin";
import functional from "eslint-plugin-functional";
import reactHooks from "eslint-plugin-react-hooks";
import vue from "eslint-plugin-vue";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import tseslint from "typescript-eslint";
import { moduleOrder } from "./scripts/eslint/module-order.ts";
import { noComments } from "./scripts/eslint/no-comments.ts";

type Manifest = { exports?: Record<string, string | { types: string }> };

const gtkx = { rules: { "module-order": moduleOrder, "no-comments": noComments } };
const functionConstant = "VariableDeclaration[declarations.0.init.type=/FunctionExpression$/]";
const statement = ":matches(:statement, TSDeclareFunction)";

const sections = [
    "ImportDeclaration",
    ":matches(TSTypeAliasDeclaration, TSInterfaceDeclaration, TSEnumDeclaration, TSModuleDeclaration)",
    `VariableDeclaration:not(${functionConstant})`,
    `:matches(FunctionDeclaration, TSDeclareFunction, ${functionConstant})`,
    "ClassDeclaration",
    ":statement:not(:declaration)",
    ":matches(ExportAllDeclaration, ExportDefaultDeclaration, ExportNamedDeclaration)",
];

const statementPadding = [
    { blankLine: "never", prev: { selector: statement }, next: { selector: statement } },
    { blankLine: "always", prev: { selector: statement, lineMode: "multiline" }, next: { selector: statement } },
    { blankLine: "always", prev: { selector: statement }, next: { selector: statement, lineMode: "multiline" } },
    { blankLine: "always", prev: { selector: statement }, next: "return" },
    { blankLine: "never", prev: "import", next: "import" },
    { blankLine: "never", prev: "export", next: "export" },
    ...sections.map((section) => ({
        blankLine: "always",
        prev: { selector: `Program > ${section}` },
        next: { selector: `Program > ${statement}:not(${section})` },
    })),
    { blankLine: "never", prev: { selector: ":matches(TSDeclareFunction)" }, next: { selector: statement } },
];

const booleanPrefixes = ["is", "are", "has", "have", "can", "should", "was", "were", "does", "did", "will", "requires"];

const accessorNaming = [
    {
        selector: "default",
        format: null,
        custom: { regex: "^(?!is[A-Z]|(indexOf|indentOf)$).*[a-z0-9]Of$|^get[A-Z].*[a-z0-9]For$", match: false },
    },
    {
        selector: "typeLike",
        format: null,
        custom: { regex: "^(?!SettingsSchemaOf$).*[a-z0-9](Of|For)$", match: false },
    },
];

const booleanNaming = [
    {
        selector: ["variable", "parameter"],
        types: ["boolean"],
        format: ["PascalCase", "UPPER_CASE"],
        prefix: [...booleanPrefixes, ...booleanPrefixes.map((prefix) => `${prefix.toUpperCase()}_`)],
        leadingUnderscore: "allow",
    },
    { selector: ["variable", "parameter"], types: ["boolean"], modifiers: ["destructured"], format: null },
];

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
        plugins: { gtkx },
        rules: { "gtkx/no-comments": ["error", { entrypoints: publicEntrypoints }] },
    },
    {
        files: ["**/*.{ts,tsx,js,mjs}"],
        ignores: ["**/fixtures/**", "tutorial/**", "website/figures/{guide,tutorial}/**"],
        plugins: { "@stylistic": stylistic, gtkx },
        rules: {
            "@stylistic/padding-line-between-statements": ["error", ...statementPadding],
            "gtkx/module-order": "error",
            "no-restricted-syntax": [
                "error",
                {
                    selector: "Program > ExportNamedDeclaration[declaration]",
                    message: "Declare this without `export` and add it to the export list that ends the module.",
                },
            ],
        },
    },
    {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
            parser: tseslint.parser,
            parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
        },
        plugins: { "@typescript-eslint": tseslint.plugin, functional },
        rules: {
            "@typescript-eslint/naming-convention": ["error", ...accessorNaming],
            "functional/prefer-tacit": "error",
        },
    },
    {
        files: ["{packages,scripts}/**/*.{ts,tsx}"],
        ignores: ["**/tests/**", "**/*.{test,spec,bench}.{ts,tsx}", "packages/gl/**"],
        rules: { "@typescript-eslint/naming-convention": ["error", ...accessorNaming, ...booleanNaming] },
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
