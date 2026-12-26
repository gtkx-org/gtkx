import type { DeploySettings, NoticeSection } from "../types.js";
import { LIBATOMIC_SONAME } from "../node-runtime/sonames.js";

const LICENSES_URL = "https://www.gnu.org/licenses";

const libatomicNotices = (settings: DeploySettings): NoticeSection => ({
    title: "libatomic",
    files: [`lib/${settings.binaryName}/${LIBATOMIC_SONAME}`],
    summary: [
        "This AppImage includes the libatomic of the system it was built on, part of GCC, for Node.js to load. The",
        `license text is at ${LICENSES_URL}/gpl-3.0.html, and that of the exception, which leaves the`,
        `terms of the application to its authors, at ${LICENSES_URL}/gcc-exception-3.1.html.`,
    ],
    notices: [
        {
            subject: "GNU Atomic Library (libatomic)",
            license: "GPL-3.0-or-later WITH GCC-exception-3.1",
            source: "https://gcc.gnu.org/git/gcc.git",
            copyright: ["Copyright (C) Free Software Foundation, Inc."],
            text: null,
        },
    ],
});

export { libatomicNotices };
