import type * as Gtk from "@gtkx/gi/gtk";

let appIconDirectory: string | null = null;

/**
 * Registers the directory holding the icons a production build bundles from `applicationIcon`. An application element
 * adds it to the search path of the default display's icon theme as the application starts up. The build's entry
 * calls it before any of the app's own modules run, when that directory is beside the bundle.
 */
const registerAppIcons = (directory: string): void => {
    appIconDirectory = directory;
};

const addAppIconSearchPath = (theme: Gtk.IconTheme): void => {
    if (appIconDirectory !== null && !(theme.getSearchPath() ?? []).includes(appIconDirectory)) {
        theme.addSearchPath(appIconDirectory);
    }
};

export { addAppIconSearchPath, registerAppIcons };
