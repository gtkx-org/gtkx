import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

const installedDirectory = (from: string, name: string): string | null => {
    for (let directory = from; ; directory = dirname(directory)) {
        const candidate = join(directory, "node_modules", name);

        if (existsSync(join(candidate, "package.json"))) {
            return realpathSync(candidate);
        }

        if (dirname(directory) === directory) {
            return null;
        }
    }
};

export { installedDirectory };
