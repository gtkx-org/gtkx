const DEFAULT_PROGRAM_NAME = "gtkx";

const getProgramName = (applicationId: string | null): string =>
    applicationId?.split(".").at(-1) ?? DEFAULT_PROGRAM_NAME;

export { getProgramName };
