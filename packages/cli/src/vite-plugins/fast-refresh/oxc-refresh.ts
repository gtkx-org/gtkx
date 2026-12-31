import { fileURLToPath } from "node:url";
import { type Plugin, type ResolvedConfig, transformWithOxc } from "vite";
import type { sourceLanguage } from "../../internal/source-imports.js";
import {
    REFRESH_ID_FILTER,
    REFRESH_REG,
    REFRESH_RESET_SIG,
    REFRESH_RUNTIME_ID_RE,
    REFRESH_RUNTIME_SPECIFIER,
    REFRESH_SIG,
    refreshSourceLanguage,
} from "./refresh-filter.js";

type SourceLanguage = NonNullable<ReturnType<typeof sourceLanguage>>;
type RefreshSource = { code: string; id: string; language: SourceLanguage };

const RESET_COMMENT = "@refresh reset";
const REFRESH_CODE = [REFRESH_REG, REFRESH_SIG, REFRESH_RESET_SIG];

const transformForRefresh = async (
    { code, id, language }: RefreshSource,
    config: ResolvedConfig,
): ReturnType<typeof transformWithOxc> => {
    const refreshSig = code.includes(RESET_COMMENT) ? REFRESH_RESET_SIG : REFRESH_SIG;
    const typeless = await transformWithOxc(code, id, { lang: language, jsx: "preserve" }, undefined, config);

    return transformWithOxc(
        typeless.code,
        id,
        { lang: "jsx", jsx: { runtime: "automatic", refresh: { refreshSig } } },
        typeless.map,
        config,
    );
};

const injectRefreshRegistration = (
    code: string,
    id: string,
    transformOptions: { ssr?: boolean | undefined } | undefined,
): { code: string; map: null } | undefined => {
    if (refreshSourceLanguage(id, transformOptions) === undefined) {
        return;
    }

    if (!REFRESH_CODE.some((name) => code.includes(name))) {
        return;
    }

    const header = `import { createModuleRegistration as __createModuleRegistration__ } from "${REFRESH_RUNTIME_SPECIFIER}"; const { ${REFRESH_CODE.join(", ")} } = __createModuleRegistration__(${JSON.stringify(id)}); `;

    return { code: header + code, map: null };
};

function gtkxOxcRefresh(): Plugin {
    return {
        name: "gtkx:oxc-refresh",
        enforce: "pre",
        apply: "serve",

        transform: {
            filter: { id: REFRESH_ID_FILTER },

            handler(code, id, transformOptions) {
                const language = refreshSourceLanguage(id, transformOptions);

                if (language === undefined) {
                    return;
                }

                return transformForRefresh({ code, id, language }, this.environment.getTopLevelConfig());
            },
        },
    };
}

function gtkxRefreshRuntime(): Plugin {
    return {
        name: "gtkx:refresh-runtime",
        enforce: "post",
        apply: "serve",

        resolveId: {
            filter: { id: REFRESH_RUNTIME_ID_RE },

            handler(id) {
                if (id !== REFRESH_RUNTIME_SPECIFIER) {
                    return;
                }

                return fileURLToPath(import.meta.resolve(REFRESH_RUNTIME_SPECIFIER));
            },
        },

        transform: {
            filter: { id: REFRESH_ID_FILTER, code: { include: REFRESH_CODE } },

            handler: injectRefreshRegistration,
        },
    };
}

const gtkxFastRefresh = (): Plugin[] => [gtkxOxcRefresh(), gtkxRefreshRuntime()];

export { gtkxFastRefresh };
