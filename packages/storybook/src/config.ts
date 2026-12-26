/**
 * Configuration for the native Storybook explorer.
 *
 * @packageDocumentation
 */
/**
 * Story discovery and preview configuration for the native explorer: the default export of `.storybook/main`, a `.ts`,
 * `.mts`, `.js` or `.mjs` file.
 */
type StorybookConfig = {
    /**
     * Project-relative globs; defaults to CSF story files under src. A glob may reach a sibling workspace
     * package through `..` segments when every file it matches lies inside the workspace root. `gtkx storybook`
     * skips matched `.mdx` files with a warning listing them, and stops with an error for the first matched file
     * outside the workspace root.
     */
    stories?: string[];
    /** Additional project-relative globs excluded from discovery. */
    exclude?: string[];
    /** Project-relative preview module; defaults to a discovered .storybook/preview file. */
    preview?: string;
};

/** Returns a typed explorer configuration without changing it or resolving its paths. */
const defineConfig = (config: StorybookConfig): StorybookConfig => config;

export { defineConfig, type StorybookConfig };
