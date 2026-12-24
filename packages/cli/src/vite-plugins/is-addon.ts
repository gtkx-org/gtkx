const ADDON_EXTENSION = ".node";

/** Whether the module `id` is a native addon file, and not an import of its URL. */
const isAddon = (id: string): boolean => id.startsWith("/") && !id.includes("?") && id.endsWith(ADDON_EXTENSION);

export { ADDON_EXTENSION, isAddon };
