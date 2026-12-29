import { x } from "tinyexec";
import { z } from "zod";
import type { PackageManager } from "./package-managers.js";

/**
 * The package manager that answers questions about published packages: the command that runs it, and the
 * directory whose registry settings it reads.
 */
type RegistryClient = {
    name: PackageManager;
    command: readonly [string, ...string[]];
    root: string;
    isYarnClassic: boolean;
};

/**
 * The versions of the package `name` that the registry holds, and the ones its dist-tags name.
 */
type PackageReleases = {
    name: string;
    versions: string[];
    distTags: Record<string, string>;
};

const RELEASE_FIELDS = ["dist-tags", "versions"];

const ReleasesSchema = z.object({
    "dist-tags": z.record(z.string(), z.string()),
    versions: z.array(z.string()),
});

const YarnClassicLineSchema = z.object({ type: z.literal("inspect"), data: z.unknown() });

const registryQuery = ({ name, isYarnClassic }: RegistryClient, spec: string, fields: string[]): string[] => {
    if (isYarnClassic) {
        return ["info", spec, "--json"];
    }

    return name === "yarn"
        ? ["npm", "info", spec, "--fields", fields.join(","), "--json"]
        : ["view", spec, ...fields, "--json"];
};

const parseYarnClassicOutput = (spec: string, output: string): unknown => {
    for (const line of output.split("\n").filter((entry) => entry.trim().length > 0)) {
        const parsed = YarnClassicLineSchema.safeParse(JSON.parse(line));

        if (parsed.success) {
            return parsed.data.data;
        }
    }

    throw new Error(`yarn info printed no information about ${spec}.`);
};

const parseOutput = (output: string): unknown => {
    const document: unknown = JSON.parse(output);

    return Array.isArray(document) ? document[0] : document;
};

/**
 * Reads `fields` of the published package that `spec` names, such as `@gtkx/react` or `@gtkx/react@2.10.0`, through
 * the project's package manager. Aborting `signal` stops the query.
 */
const readPublishedPackage = async (
    client: RegistryClient,
    spec: string,
    fields: string[],
    signal?: AbortSignal,
): Promise<unknown> => {
    const [command, ...args] = client.command;

    const { exitCode, stdout, stderr } = await x(command, [...args, ...registryQuery(client, spec, fields)], {
        nodeOptions: { cwd: client.root },
        nodePath: false,
        ...(signal !== undefined && { signal }),
    });

    if (exitCode !== 0) {
        throw new Error(
            `Cannot read ${spec} from the registry through ${client.name}.\n${stderr.trim() || stdout.trim()}`,
        );
    }

    return client.isYarnClassic ? parseYarnClassicOutput(spec, stdout) : parseOutput(stdout);
};

/**
 * Reads the releases of each package in `names` through the project's package manager. Aborting `signal` stops the
 * queries.
 */
const readReleases = async (
    client: RegistryClient,
    names: string[],
    signal?: AbortSignal,
): Promise<PackageReleases[]> =>
    Promise.all(
        names.map(async (name) => {
            const { "dist-tags": distTags, versions } = ReleasesSchema.parse(
                await readPublishedPackage(client, name, RELEASE_FIELDS, signal),
            );

            return { name, versions, distTags };
        }),
    );

/**
 * Throws when the registry lacks the GTKX release `version` of one of the packages, as it does while that release is
 * being published.
 */
const assertCompleteRelease = (releases: PackageReleases[], version: string): void => {
    const missing = releases.filter(({ versions }) => !versions.includes(version)).map(({ name }) => name);

    if (missing.length > 0) {
        throw new Error(
            `GTKX ${version} is incomplete on the registry, which has no ${version} of ${missing.join(", ")}. The ` +
                "packages of a release are published one at a time, which can take over an hour. Try again later.",
        );
    }
};

export { assertCompleteRelease, type PackageReleases, readPublishedPackage, readReleases, type RegistryClient };
