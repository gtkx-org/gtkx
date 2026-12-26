import { XMLParser } from "fast-xml-parser";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const headerSchema = z.object({
    repository: z.object({ include: z.array(z.object({ "@_name": z.string(), "@_version": z.string() })) }),
});

const HEADER_PARSER = new XMLParser({ ignoreAttributes: false, isArray: (name) => name === "include" });

const readIncludes = (library: string, girPath: string[]): string[] => {
    const girFile = girPath.map((directory) => join(directory, `${library}.gir`)).find(existsSync);

    if (girFile === undefined) {
        return [];
    }

    const [header = ""] = readFileSync(girFile, "utf8").split("<namespace", 1);
    const { data } = headerSchema.safeParse(HEADER_PARSER.parse(header));

    return data?.repository.include.map((include) => `${include["@_name"]}-${include["@_version"]}`) ?? [];
};

/**
 * Finds the libraries that a set of GIR libraries needs: itself, and what the GIR files on `girPath` include, at any
 * depth. A library that has no GIR file there adds only itself.
 */
const resolveIncludedLibraries = (libraries: string[], girPath: string[]): Set<string> => {
    const included = new Set(libraries);

    for (const library of included) {
        for (const include of readIncludes(library, girPath)) {
            included.add(include);
        }
    }

    return included;
};

export { resolveIncludedLibraries };
