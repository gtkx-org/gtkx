const DEFAULT_PROGRAM_NAME = "gtkx";

/**
 * Reads the program name off an application ID: its last segment, or `gtkx` without an ID. GTK's X11 backend uses the
 * program name as the class of the application's windows.
 */
const getProgramName = (applicationId: string | null): string =>
    applicationId?.split(".").at(-1) ?? DEFAULT_PROGRAM_NAME;

export { getProgramName };
