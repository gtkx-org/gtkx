/**
 * Names a method a wrapper class can define to set up each new wrapper once its handle is bound. It runs when a
 * GObject's wrapper is registered and when `wrapHandle` creates a wrapper of an explicit class, as it does for a
 * boxed value, but not for a wrapper made for a single callback argument.
 */
const initializeWrapper: unique symbol = Symbol("gtkx.initializeWrapper");

export { initializeWrapper };
