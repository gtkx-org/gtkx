/**
 * The callback types, keyed by C type, that a call runs in the child process it forks. JavaScript cannot run in a forked
 * child, so a parameter of such a type takes only `null`, and the type is not generated.
 */
const FORKED_CHILD_CALLBACKS: ReadonlySet<string> = new Set(["GSpawnChildSetupFunc"]);

export { FORKED_CHILD_CALLBACKS };
