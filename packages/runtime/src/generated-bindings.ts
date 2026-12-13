const loadedLocations = new Map<string, string>();

/**
 * Records where the namespaces of the generated bindings were loaded from. Each GType has one wrapper class, so a
 * second copy of a namespace would replace the classes of the first; it fails here instead, before it registers any.
 * @param meta The `import.meta` of the generated bindings' bootstrap module.
 * @param namespaces Subpaths of `@gtkx/gi` that the bindings hold, such as `gobject`.
 * @throws If another copy of one of the namespaces was already loaded in this process.
 */
function registerGeneratedBindings(meta: ImportMeta, namespaces: readonly string[]): void {
    for (const namespace of namespaces) {
        const loaded = loadedLocations.get(namespace);

        if (loaded !== undefined) {
            throw new Error(
                `Two copies of @gtkx/gi/${namespace} were loaded in this process: ${loaded}, then ` +
                    `${meta.dirname}. Each GType has one wrapper class, so the second copy would replace the ` +
                    "classes of the first, and objects GTK creates would stop being instances of the classes the " +
                    "app imports. This happens when a library bundles its own copy of @gtkx/gi, or when a linked " +
                    "package resolves @gtkx/gi from its own node_modules. A library must leave @gtkx/gi external, " +
                    "so that it imports the app's bindings.",
            );
        }
    }

    for (const namespace of namespaces) {
        loadedLocations.set(namespace, meta.dirname);
    }
}

export { registerGeneratedBindings };
