import { errorCode } from "@gtkx/utils";
import { readFileSync } from "node:fs";

const readFileOrNull = (path: string): string | null => {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return null;
    }
};

const readFileIfExists = (path: string): string | null => {
    try {
        return readFileSync(path, "utf8");
    } catch (error) {
        if (errorCode(error) === "ENOENT") {
            return null;
        }

        throw error;
    }
};

export { readFileIfExists, readFileOrNull };
