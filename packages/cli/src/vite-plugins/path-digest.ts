import { createHash } from "node:crypto";
import { relative } from "node:path";

const DIGEST_LENGTH = 8;

/** Digests where the file at `path` is under `root`, to tell apart emitted files of the same name. */
const pathDigest = (root: string, path: string): string =>
    createHash("sha256").update(relative(root, path)).digest("hex").slice(0, DIGEST_LENGTH);

export { pathDigest };
