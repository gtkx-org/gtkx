import { posix } from "node:path";
import type { StagedFile } from "../types.js";
import { SCHEMA_SUFFIX } from "../../settings/schema.js";

const SHARE_SCHEMAS = "share/glib-2.0/schemas";

const sharedSchemaFiles = (staged: StagedFile[]): string[] =>
    staged
        .filter(({ rel }) => posix.dirname(rel) === SHARE_SCHEMAS && rel.endsWith(SCHEMA_SUFFIX))
        .map(({ abs }) => abs);

export { SHARE_SCHEMAS, sharedSchemaFiles };
