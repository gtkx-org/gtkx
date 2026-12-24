import type { EnvironmentModuleNode } from "vite";

const REPEATED_REGISTRATION_PATTERN = /registerClass: .+ is already registered/;

const isRepeatedRegistration = (cause: unknown): boolean =>
    cause instanceof Error && REPEATED_REGISTRATION_PATTERN.test(cause.message);

/** Follows the imports of `module`, which failed to load with `cause`, to the module that threw it. */
const getRegisteringModule = (
    module: EnvironmentModuleNode,
    cause: unknown,
    seen: Set<EnvironmentModuleNode> = new Set(),
): EnvironmentModuleNode => {
    seen.add(module);

    const failed = module.importedModules
        .values()
        .find((imported) => imported.ssrError === cause && !seen.has(imported));

    return failed === undefined ? module : getRegisteringModule(failed, cause, seen);
};

export { getRegisteringModule, isRepeatedRegistration };
