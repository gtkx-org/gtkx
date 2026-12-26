import { type ElfInfo, readOptionalElfInfo } from "@gtkx/utils";
import type { DeploySettings, StagedFile } from "./types.js";
import { elfMachineFor } from "./settings/arch.js";

type LibraryUser = {
    name: string;
    sharedLibraries: string[];
};

type RunnableBinary = {
    file: StagedFile;
    info: ElfInfo;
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
 * Lists the binaries in `staged` that the packages can run. A prebuild for another architecture or for musl, which a
 * multi-platform npm package ships beside the one in use, is left out, and so is a link to another binary.
 */
const runnableBinaries = (settings: DeploySettings, staged: StagedFile[]): RunnableBinary[] =>
    staged.flatMap((file) => {
        const info = file.linkTarget === null ? readOptionalElfInfo(file.abs) : null;

        return info !== null && runsOn(settings, info) ? [{ file, info }] : [];
    });

/** Lists the binaries in `staged` that the packages can run, each with the shared libraries it links. */
const stagedBinaries = (settings: DeploySettings, staged: StagedFile[]): LibraryUser[] =>
    runnableBinaries(settings, staged).map(({ file, info }) => ({ name: file.rel, sharedLibraries: info.needed }));

export { type LibraryUser, listedLibraries, runnableBinaries, stagedBinaries };
