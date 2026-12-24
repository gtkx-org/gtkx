const GLIBC_SONAMES = [
    "ld-linux-aarch64.so.1",
    "ld-linux-x86-64.so.2",
    "libanl.so.1",
    "libc.so.6",
    "libdl.so.2",
    "libm.so.6",
    "libmvec.so.1",
    "libpthread.so.0",
    "libresolv.so.2",
    "librt.so.1",
    "libutil.so.1",
] as const;

const LIBATOMIC_SONAME = "libatomic.so.1";

const PACKAGED_SONAMES = [LIBATOMIC_SONAME, "libgcc_s.so.1", "libstdc++.so.6"] as const;

type PackagedSoname = (typeof PACKAGED_SONAMES)[number];

const RUNTIME_SONAMES: Set<string> = new Set([...GLIBC_SONAMES, ...PACKAGED_SONAMES]);

export { LIBATOMIC_SONAME, PACKAGED_SONAMES, type PackagedSoname, RUNTIME_SONAMES };
