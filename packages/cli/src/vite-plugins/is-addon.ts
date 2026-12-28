const ADDON_EXTENSION = ".node";

const isAddon = (id: string): boolean => id.startsWith("/") && !id.includes("?") && id.endsWith(ADDON_EXTENSION);

export { ADDON_EXTENSION, isAddon };
