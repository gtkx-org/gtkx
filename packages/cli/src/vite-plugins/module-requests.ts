import type { ParseResult } from "vite";
import { parseSync } from "vite";
import { sourceLanguage } from "../internal/source-imports.js";
import { stripQuery } from "./strip-query.js";

type ModuleRequest = ParseResult["module"]["staticImports"][number]["moduleRequest"];

const moduleRequests = (code: string, id: string, source: string): ModuleRequest[] => {
    const lang = sourceLanguage(stripQuery(id));

    if (lang === undefined) {
        return [];
    }

    const { module, errors } = parseSync(id, code, { lang });

    if (errors.length > 0) {
        return [];
    }

    const requests = [
        ...module.staticImports.map((statement) => statement.moduleRequest),
        ...module.staticExports.flatMap((statement) => statement.entries.map((entry) => entry.moduleRequest)),
    ].filter((request): request is ModuleRequest => request?.value === source);

    return [...new Map(requests.map((request) => [request.start, request])).values()].sort((a, b) => b.start - a.start);
};

const replaceRequests = (code: string, requests: ModuleRequest[], specifier: string): string =>
    requests.reduce(
        (rewritten, request) =>
            rewritten.slice(0, request.start) + JSON.stringify(specifier) + rewritten.slice(request.end),
        code,
    );

export { moduleRequests, replaceRequests };
