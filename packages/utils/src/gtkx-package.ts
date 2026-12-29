const GTKX_PACKAGE = /^(?:@gtkx\/(?!glitter(?:-|$))|create-gtkx$)/;

const isGtkxPackage = (name: string): boolean => GTKX_PACKAGE.test(name);

export { isGtkxPackage };
