import { GLITTER_PACKAGE, glitterPlatformPackage } from "@gtkx/utils";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const { resolve } = createRequire(import.meta.resolve(`${GLITTER_PACKAGE}/package.json`));

/** The directory of the libraries of the installed Glitter for the architecture of this machine. */
const GLITTER_LIB_DIR = join(dirname(resolve(`${glitterPlatformPackage(process.arch)}/package.json`)), "base", "lib");

export { GLITTER_LIB_DIR };
