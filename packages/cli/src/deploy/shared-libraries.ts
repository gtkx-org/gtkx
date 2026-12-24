import { type ElfInfo, readOptionalElfInfo } from "@gtkx/utils";
import type { DeploySettings, StagedFile } from "./types.js";
import { elfMachineFor } from "./settings/arch.js";

type LibraryUser = {
    name: string;
    sharedLibraries: string[];
};

const MUSL_LIBC = /^libc\.(?:so$|musl-)/;

const runsOn = (settings: DeploySettings, info: ElfInfo): boolean =>
    info.machine === elfMachineFor(settings.arch.node) && !info.needed.some((soname) => MUSL_LIBC.test(soname));

/** Lists the app's `libraries`, each with the shared library that its bindings open. */
const listedLibraries = ({ libraries, sharedLibraries }: DeploySettings): LibraryUser[] =>
    libraries.flatMap((library) => {
        const sharedLibrary = sharedLibraries[library];

        return sharedLibrary === undefined ? [] : [{ name: library, sharedLibraries: [sharedLibrary] }];
    });

/**
 * Lists the binaries in `staged` that the packages can run, each with the shared libraries it links. A prebuild for
 * another architecture or for musl, which a multi-platform npm package ships beside the one in use, is left out.
 */
const stagedBinaries = (settings: DeploySettings, staged: StagedFile[]): LibraryUser[] =>
    staged.flatMap((file) => {
        const info = readOptionalElfInfo(file.abs);

        return info !== null && runsOn(settings, info) ? [{ name: file.rel, sharedLibraries: info.needed }] : [];
    });

export { type LibraryUser, listedLibraries, stagedBinaries };
