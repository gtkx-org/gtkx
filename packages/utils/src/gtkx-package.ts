const GTKX_PACKAGE = /^(?:@gtkx\/(?!glitter(?:-|$))|create-gtkx$)/;

/**
 * Whether a package belongs to the GTKX release train, which publishes every package at one version. `@gtkx/glitter` and
 * the packages it depends on have versions of their own.
 */
const isGtkxPackage = (name: string): boolean => GTKX_PACKAGE.test(name);

export { isGtkxPackage };
