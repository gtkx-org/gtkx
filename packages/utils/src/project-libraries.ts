import { readFileSync } from "node:fs";
import { isPathWithin } from "./path.ts";

/**
 * Reads the shared libraries that a project opens, in the order it lists them, from the generated bindings it may
 * share with other projects.
 *
 * @param record The file of the bindings that lists the libraries of each project, keyed by the project's directory.
 * @param directory A directory of the project. Outside every recorded project, the libraries of them all are returned.
 */
const readProjectLibraries = (record: URL, directory: string = process.cwd()): string[] => {
    const projects = JSON.parse(readFileSync(record, "utf8")) as Record<string, string[]>;
    const nearestFirst = Object.entries(projects).toSorted(([left], [right]) => right.length - left.length);
    const nearest = nearestFirst.find(([root]) => isPathWithin(root, directory));
    const opened = nearest === undefined ? nearestFirst : [nearest];

    return [...new Set(opened.flatMap(([, libraries]) => libraries))];
};

export { readProjectLibraries };
