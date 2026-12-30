import { parseSync } from "vite";
import { sourceLanguage } from "../internal/source-imports.js";
import { stripQuery } from "./strip-query.js";

type SpecifierParser = (source: string) => object | null;
type RetainedModule = { code: string; moduleSideEffects: true };

const hasSideEffectImport = (code: string, id: string, query: string, parseSpecifier: SpecifierParser): boolean => {
    const lang = sourceLanguage(stripQuery(id));

    if (lang === undefined || !code.includes(query)) {
        return false;
    }

    const parsed = parseSync(id, code, { lang });

    if (parsed.errors.length > 0) {
        return false;
    }

    return parsed.module.staticImports.some(
        (statement) => statement.entries.length === 0 && parseSpecifier(statement.moduleRequest.value) !== null,
    );
};

const retainSideEffectImports =
    (query: string, parseSpecifier: SpecifierParser) =>
    (code: string, id: string): RetainedModule | null =>
        hasSideEffectImport(code, id, query, parseSpecifier) ? { code, moduleSideEffects: true } : null;

export { retainSideEffectImports };
