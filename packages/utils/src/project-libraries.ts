import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isPathWithin } from "./path.ts";

const nearestProjects = <T>(record: URL, directory: string): T[] => {
    const projects = JSON.parse(readFileSync(record, "utf8")) as Record<string, T>;
    const recordDir = dirname(realpathSync(fileURLToPath(record)));

    const nearestFirst = Object.entries(projects)
        .map(([root, project]) => [resolve(recordDir, root), project] as const)
        .toSorted(([left], [right]) => right.length - left.length);

    const nearest = nearestFirst.find(([root]) => isPathWithin(root, directory));

    return (nearest === undefined ? nearestFirst : [nearest]).map(([, project]) => project);
};

const readProjectLibraries = (record: URL, directory: string = process.cwd()): string[] => [
    ...new Set(nearestProjects<string[]>(record, directory).flat()),
];

export { nearestProjects, readProjectLibraries };
