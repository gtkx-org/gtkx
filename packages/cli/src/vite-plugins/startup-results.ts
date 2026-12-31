import type { Plugin } from "vitest/config";
import { releaseStartupResults, shareStartupResults } from "../internal/startup-results.js";

const VITEST_PLUGIN = "vitest:config";

function gtkxStartupResults(): Plugin {
    return {
        name: "gtkx:startup-results",
        enforce: "pre",
        config: shareStartupResults,

        configResolved({ plugins }) {
            if (!plugins.some(({ name }) => name === VITEST_PLUGIN)) {
                releaseStartupResults();
            }
        },

        configureVitest: releaseStartupResults,
    };
}

export { gtkxStartupResults };
