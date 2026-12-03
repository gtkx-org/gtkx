import vitest from "@vitest/eslint-plugin";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import functional from "eslint-plugin-functional";
import reactHooks from "eslint-plugin-react-hooks";
import vue from "eslint-plugin-vue";
import { join } from "node:path";
import tseslint from "typescript-eslint";

export default defineConfig(
    includeIgnoreFile(
        [".gitignore", "packages/native/.gitignore", "website/.gitignore"].map((path) =>
            join(import.meta.dirname, path),
        ),
        { gitignoreResolution: true },
    ),
    { ignores: [".codescythe-*/**", "**/*.{js,jsx,mjs}"] },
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
