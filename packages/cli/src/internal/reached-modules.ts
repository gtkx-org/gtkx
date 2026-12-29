import { createIdResolver, type Environment } from "vite";
import type { SourceImport } from "./source-imports.js";
import { stripQuery } from "../vite-plugins/strip-query.js";

type ImportRequest = Pick<SourceImport, "source"> & Partial<SourceImport>;

const reachedModules = async (
    environment: Environment,
    requests: ImportRequest[],
    imports: SourceImport[],
    isExcluded: (id: string) => boolean = () => false,
): Promise<Set<string>> => {
    const importsByModule = Map.groupBy(imports, ({ importer }) => importer);
    const resolveId = createIdResolver(environment.getTopLevelConfig());

    const resolveRequest = async ({ source, importer }: ImportRequest): Promise<string[]> => {
        const id = await resolveId(environment, source, importer).catch(() => undefined);

        return id === undefined || isExcluded(id) ? [] : [id];
    };

    const resolveRequests = async (sources: ImportRequest[]): Promise<string[]> => {
        const resolved = await Promise.all(sources.map(resolveRequest));

        return resolved.flat();
    };

    const reached = new Set(await resolveRequests(requests));

    for (const id of reached) {
        for (const target of await resolveRequests(importsByModule.get(stripQuery(id)) ?? [])) {
            reached.add(target);
        }
    }

    return reached;
};

export { reachedModules };
