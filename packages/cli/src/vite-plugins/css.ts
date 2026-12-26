import type { Plugin } from "vite";
import { isPathInside, isPathWithin, isRecord } from "@gtkx/utils";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import postcss, { type Root, type SourceMapOptions } from "postcss";
import { libraryPackages } from "../internal/linked-packages.js";
import { moduleRequests, replaceRequests } from "./module-requests.js";
import { RESOURCE_RESOLVE_OPTION } from "./resource-shared.js";
import { createVirtualNamespace } from "./virtual-module.js";

type CssResolveContext = Parameters<typeof resolveToVirtual>[0];
type CssResolveRequest = Parameters<typeof resolveToVirtual>[1];
type CssLoadContext = { addWatchFile: (file: string) => void; warn: (message: string) => void };

const STYLESHEET_RE = /\.(?:css|less|pcss|postcss|sass|scss|sss|styl|stylus)$/i;
const PLAIN_CSS_RE = /(?<!\.module)\.css$/i;
const STYLESHEET_RUNTIME = "@gtkx/cli/stylesheet-runtime";
const CSS_PACKAGE = "@gtkx/css";
const LIBRARY_CSS = "@gtkx/css/library";
const INJECT_SUFFIX = ".js";
const VIRTUAL_PREFIX = "\0gtkx-css:";
const VIRTUAL_ID_RE = new RegExp(`^${VIRTUAL_PREFIX}`);
const INJECTED_CSS_ID_RE = new RegExp(`^${VIRTUAL_PREFIX}.*\\${INJECT_SUFFIX}$`);
const CSS_URL_RE = /(?<=^|[^\w\-\u0080-\uffff])url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/g;
const CSS_IMPORT_TARGET_RE = /^\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)|"([^"]*)"|'([^']*)')\s*$/;
const NON_RELATIVE_URL_RE = /^(?:[a-z][a-z\d+.-]*:|\/|#|$)/i;
const ABSOLUTE_PATH_RE = /^\//;
const SOURCE_MAP_OPTIONS: SourceMapOptions = { inline: true, sourcesContent: false, absolute: true };
const URL_PLACEHOLDER_RE = /\0gtkx-css-url:(\d+)\0/;
const { isVirtual, toVirtualId, fromVirtualId, resolveToVirtual } = createVirtualNamespace(VIRTUAL_PREFIX);

/** Tells whether the module at a path belongs to a component library rather than to the project that uses it. */
type LibraryModuleTest = (path: string) => boolean;

type BundledStylesheet = {
    imports: string[];
    urls: string[];
    absolutePaths: string[];
    root: Root;
};

type CssPluginState = { isLibraryModule: LibraryModuleTest; isServing: boolean };

const injectedCssId = (filePath: string): string => toVirtualId(filePath) + INJECT_SUFFIX;
const injectedCssPath = (id: string): string => fromVirtualId(id.slice(0, -INJECT_SUFFIX.length));

const isResourceResolve = (options: CssResolveRequest["options"]): boolean => {
    const custom = options?.["custom"];

    return isRecord(custom) && custom[RESOURCE_RESOLVE_OPTION] === true;
};

const resolveCssId = async (
    ctx: CssResolveContext,
    request: CssResolveRequest,
): Promise<{ id: string; moduleSideEffects: true } | undefined> => {
    if (!STYLESHEET_RE.test(request.source) || isResourceResolve(request.options)) {
        return;
    }

    const virtualId = await resolveToVirtual(ctx, request);

    if (virtualId === undefined) {
        return;
    }

    return { id: injectedCssId(fromVirtualId(virtualId)), moduleSideEffects: true };
};

const quotedTarget = (groups: (string | undefined)[]): string => groups.find((group) => group !== undefined) ?? "";

const bundleStylesheet = (filePath: string, content: string): BundledStylesheet => {
    const root = postcss.parse(content, { from: filePath });
    const imports: string[] = [];
    const urls: string[] = [];
    const absolutePaths: string[] = [];
    const resolveTarget = (target: string): string | null => {
        if (ABSOLUTE_PATH_RE.test(target)) {
            absolutePaths.push(target);
        }

        return NON_RELATIVE_URL_RE.test(target) ? null : resolve(dirname(filePath), target);
    };

    root.walkAtRules("import", (rule) => {
        const match = CSS_IMPORT_TARGET_RE.exec(rule.params);
        const target = match === null ? null : resolveTarget(quotedTarget(match.slice(1)));

        if (target !== null) {
            imports.push(target);
            rule.remove();
        }
    });

    root.walkDecls((decl) => {
        decl.value = decl.value.replace(CSS_URL_RE, (url: string, ...groups: (string | undefined)[]) => {
            const target = resolveTarget(quotedTarget(groups.slice(0, 3)));

            if (target === null) {
                return url;
            }

            return `url(\0gtkx-css-url:${String(urls.push(target) - 1)}\0)`;
        });
    });

    return { imports, urls, absolutePaths, root };
};

const readStylesheetImports = (filePath: string): string[] | null => {
    try {
        return bundleStylesheet(filePath, readFileSync(filePath, "utf8")).imports;
    } catch {
        return null;
    }
};

const stylesheetTargets = (filePath: string, content: string): string[] => {
    const root = postcss.parse(content, { from: filePath });
    const targets: string[] = [];

    root.walkAtRules("import", (rule) => {
        const match = CSS_IMPORT_TARGET_RE.exec(rule.params);

        if (match !== null) {
            targets.push(quotedTarget(match.slice(1)));
        }
    });

    root.walkDecls((decl) => {
        for (const match of decl.value.matchAll(CSS_URL_RE)) {
            targets.push(quotedTarget(match.slice(1, 4)));
        }
    });

    return targets;
};

const injectedCssExpression = (css: string): string =>
    css
        .split(URL_PLACEHOLDER_RE)
        .map((part, index) =>
            index % 2 === 0 ? JSON.stringify(part) : `JSON.stringify("resource://" + encodeURI(stylesheetUrl${part}))`,
        )
        .join(" + ");

const libraryModuleTest = (root: string): LibraryModuleTest => {
    const project = realpathSync(root);
    const libraries = libraryPackages(root);

    return (path) =>
        libraries.some(
            (library) =>
                isPathWithin(library, path) && !(isPathInside(library, project) && isPathWithin(project, path)),
        );
};

const loadInjectedCss = (
    ctx: CssLoadContext,
    id: string,
    { isLibraryModule, isServing }: CssPluginState,
): string | undefined => {
    if (!isVirtual(id) || !id.endsWith(INJECT_SUFFIX)) {
        return;
    }

    const filePath = injectedCssPath(id);
    ctx.addWatchFile(filePath);

    if (!PLAIN_CSS_RE.test(filePath)) {
        throw new Error(
            `${JSON.stringify(filePath)} must be a plain .css file; GTKX runs no preprocessor and scopes no CSS ` +
                "module. Rules in a .css file can nest, and css from @gtkx/css generates class names",
        );
    }

    const { imports, urls, absolutePaths, root } = bundleStylesheet(filePath, readFileSync(filePath, "utf8"));
    const css = isServing ? root.toResult({ map: SOURCE_MAP_OPTIONS }).css : root.toString();
    const inject = isLibraryModule(filePath) ? "injectLibraryGlobal" : "injectGlobal";

    for (const path of absolutePaths) {
        ctx.warn(
            `${filePath} refers to "${path}", an absolute path GTK cannot load from an imported stylesheet. ` +
                "Use a path relative to the stylesheet or a resource:// URI.",
        );
    }

    return [
        ...imports.map((target) => `import ${JSON.stringify(target)};`),
        ...urls.map(
            (target, index) => `import stylesheetUrl${String(index)} from ${JSON.stringify(`${target}?resource`)};`,
        ),
        `import { ${inject} } from ${JSON.stringify(STYLESHEET_RUNTIME)};`,
        `${inject}(${injectedCssExpression(css)});`,
    ].join("\n");
};

const rewriteLibraryCssImports = (code: string, id: string, isLibraryModule: LibraryModuleTest) => {
    if (!isLibraryModule(id)) {
        return;
    }

    const requests = moduleRequests(code, id, CSS_PACKAGE);

    return requests.length === 0 ? undefined : { code: replaceRequests(code, requests, LIBRARY_CSS), map: null };
};

function gtkxCss(): Plugin {
    const state: CssPluginState = { isLibraryModule: () => false, isServing: false };

    return {
        name: "gtkx:css",
        enforce: "pre",

        configResolved(config) {
            state.isLibraryModule = libraryModuleTest(config.root);
            state.isServing = config.command === "serve";
        },

        resolveId: {
            filter: { id: STYLESHEET_RE },

            handler(source, importer, options) {
                return resolveCssId(this, { source, importer, options });
            },
        },

        load: {
            filter: { id: VIRTUAL_ID_RE },

            handler(id) {
                return loadInjectedCss(this, id, state);
            },
        },

        transform: {
            filter: { code: CSS_PACKAGE },

            handler(code, id) {
                return rewriteLibraryCssImports(code, id, state.isLibraryModule);
            },
        },
    };
}

export {
    bundleStylesheet,
    gtkxCss,
    INJECTED_CSS_ID_RE,
    injectedCssId,
    injectedCssPath,
    readStylesheetImports,
    STYLESHEET_RE,
    STYLESHEET_RUNTIME,
    stylesheetTargets,
};
