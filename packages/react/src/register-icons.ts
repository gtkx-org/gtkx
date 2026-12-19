import { registerAppIcons as registerAppIconsImpl } from "./internal.js";

/**
 * Registers the directory holding the icons a production build bundles from `applicationIcon`.
 *
 * @deprecated Since 2.6. Only the entry that `gtkx build` generates calls it, and it has no replacement. It will be
 * removed in 3.0 with the `@gtkx/react/register-icons` entry point.
 */
const registerAppIcons: (directory: string) => void = registerAppIconsImpl;

export { registerAppIcons };
