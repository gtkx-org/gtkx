import type { Container } from "./traversal.js";

/**
 * Global configuration for the testing harness, controlling query behavior,
 * error formatting, Strict Mode, and the timeouts used by async utilities and
 * actionability checks.
 */
type Config = {
    /**
     * Whether a successful query throws instead, suggesting a better query, when one is available.
     *
     * @defaultValue `false`
     */
    throwSuggestions: boolean;

    /**
     * Builds the error thrown when a query fails, given a message and optional container.
     *
     * @defaultValue An `Error` with the message, which leaves out the container
     */
    getElementError: (message: string, container?: Container) => Error;

    /**
     * Timeout in milliseconds for async utilities such as `waitFor` and `waitForElementToBeRemoved`. A call's
     * `timeout` option overrides it for that call.
     *
     * @defaultValue `1000`
     */
    asyncUtilTimeout: number;

    /**
     * Timeout in milliseconds a user event waits for its widget to become actionable.
     *
     * @defaultValue `500`
     */
    actionabilityTimeout: number;

    /**
     * Maximum milliseconds `render` waits for the first window of a tree rendered into `rootElement`,
     * and then for window layout and activation. Activation needs a compositor round trip, so this is
     * longer than {@link Config.actionabilityTimeout}. Rendering resolves as soon as activation
     * succeeds, or the compositor maps the window without activating it, without waiting out the
     * timeout.
     *
     * @defaultValue `5000`
     */
    windowActivationTimeout: number;

    /**
     * Whether `render` and `renderHook` render inside React's `StrictMode`. The `isReactStrictMode` option of a
     * `render` call overrides it for that call.
     *
     * @defaultValue `false`
     */
    isReactStrictMode: boolean;
};

/**
 * Function form of a configuration update: receives the current config and
 * returns the fields to override.
 */
type ConfigFn = (existingConfig: Config) => Partial<Config>;

const defaultConfig: Config = {
    throwSuggestions: false,
    getElementError: defaultGetElementError,
    asyncUtilTimeout: 1000,
    actionabilityTimeout: 500,
    windowActivationTimeout: 5000,
    isReactStrictMode: false,
};

const currentConfig: Config = { ...defaultConfig };

function defaultGetElementError(message: string): Error {
    return new ElementError(message);
}

/**
 * Returns the current global testing configuration.
 */
const getConfig = (): Config => currentConfig;

/**
 * Merges the given overrides into the global testing configuration of the current test file.
 *
 * @remarks
 * To change the configuration of every test file, call this in a file that `test.setupFiles` lists. A setup file that
 * sets variables GTK reads as it loads, such as `XDG_DATA_HOME`, must come first and must not import `@gtkx/testing`.
 *
 * @param newConfig Either a partial config object or a function that receives
 * the current config and returns the fields to override.
 */
const configure = (newConfig: Partial<Config> | ConfigFn): void => {
    const updates = typeof newConfig === "function" ? newConfig(currentConfig) : newConfig;
    Object.assign(currentConfig, updates);
};

class ElementError extends Error {
    override name = "ElementError";
}

export { getConfig, configure, type Config, type ConfigFn };
