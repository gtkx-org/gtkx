import { readFileSync } from "node:fs";
import { isPathWithin } from "./path.ts";

const nearestProjects = <T>(record: URL, directory: string): T[] => {
    const projects = JSON.parse(readFileSync(record, "utf8")) as Record<string, T>;
    const nearestFirst = Object.entries(projects).toSorted(([left], [right]) => right.length - left.length);
    const nearest = nearestFirst.find(([root]) => isPathWithin(root, directory));

    return (nearest === undefined ? nearestFirst : [nearest]).map(([, project]) => project);
};

const readProjectLibraries = (record: URL, directory: string = process.cwd()): string[] => [
    ...new Set(nearestProjects<string[]>(record, directory).flat()),
];

export { nearestProjects, readProjectLibraries };
