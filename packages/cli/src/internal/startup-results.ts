import type { SourceImport } from "./source-imports.js";

type StartupResults = {
    codegen: Promise<boolean>;
    files: string[];
    importSources: string[] | null;
    mentions: SourceImport[];
};

type ResultMaps = { [Kind in keyof StartupResults]: Map<string, StartupResults[Kind]> };

const startup: { results: ResultMaps | undefined } = { results: undefined };

const shareStartupResults = (): void => {
    startup.results ??= { codegen: new Map(), files: new Map(), importSources: new Map(), mentions: new Map() };
};

const releaseStartupResults = (): void => {
    startup.results = undefined;
};

const startupResult = <Kind extends keyof StartupResults>(
    kind: Kind,
    key: string,
    compute: () => StartupResults[Kind],
): StartupResults[Kind] => {
    const results: ResultMaps[Kind] | undefined = startup.results?.[kind];

    return results === undefined ? compute() : results.getOrInsertComputed(key, compute);
};

export { releaseStartupResults, shareStartupResults, startupResult };
