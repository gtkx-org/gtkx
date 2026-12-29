import { readFileSync } from "node:fs";
import { isPathWithin } from "./path.ts";

const readProjectLibraries = (record: URL, directory: string = process.cwd()): string[] => {
    const projects = JSON.parse(readFileSync(record, "utf8")) as Record<string, string[]>;
    const nearestFirst = Object.entries(projects).toSorted(([left], [right]) => right.length - left.length);
    const nearest = nearestFirst.find(([root]) => isPathWithin(root, directory));
    const opened = nearest === undefined ? nearestFirst : [nearest];

    return [...new Set(opened.flatMap(([, libraries]) => libraries))];
};

export { readProjectLibraries };
