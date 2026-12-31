import type { Plugin } from "vitest/config";
import type { TestProject } from "vitest/node";
import {
    assertSupportedNodeVersion,
    configCandidatePaths,
    createConfigLoader,
    LIBRARY_APPLICATION_ID,
    resolveGlitterArgs,
    viteProjectRoot,
} from "@gtkx/config/internal";
import createConfigPlugin from "@gtkx/config/vite-plugin";
import { installedDirectory } from "@gtkx/utils";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { headlessRuntimeRoot } from "./headless-config.ts";
import {
    type HeadlessOptions,
    PRIVATE_DISPLAY_ENV,
    resolveHeadlessExecutables,
    STATIC_HEADLESS_ENV,
} from "./headless-display.ts";
import { reapStaleHeadlessDisplaysAtStartup } from "./reap-headless-displays.ts";

/**
 * Options accepted by the GTKX Vitest plugin. Every headless display
 * setting is optional and falls back to a built-in default when omitted.
 */
type PluginOptions = Partial<HeadlessOptions> &
    Partial<Record<"configFile", string | undefined>> & {
        /** Compiled gettext catalog directory, resolved relative to the test project's root. */
        localeDir?: string | undefined;
    };

const GTKX_INLINE_DEPS: RegExp[] = [/@gtkx\/(?!native)/, /[/\\]\.gtkx[/\\]/];
const TESTING_PACKAGE = "@gtkx/testing";
const DEFAULT_TIMEOUT = 30_000;

const SHARED_WORKER_MESSAGE = [
    "GTKX tests need Vitest's per-file isolation, but this run sets `isolate: false` (or `--no-isolate`).",
    "Each test file runs in its own worker process with its own GTK runtime and headless display, which GTKX shuts down when the file finishes.",
    "Remove `isolate: false` from the Vitest configuration and `--no-isolate` from the command line.",
].join("\n");

const SHARED_SERVER_MESSAGE = [
    "GTKX's test settings cannot reach a Vitest project that shares the Vite server of the configuration declaring it.",
    "Vitest reads `sharedViteServer` only from the root configuration, so set `sharedViteServer: false` there.",
].join("\n");

const ELEMENTS_SETUP_PATH = fileURLToPath(new URL("elements-setup.js", import.meta.url));

const hasConfigFile = (root: string, configFile: string | undefined): boolean =>
    configFile === undefined ? configCandidatePaths(root).some(existsSync) : existsSync(resolve(root, configFile));

const assertSupportedProject = ({ config, sharedViteServer }: TestProject): void => {
    if (!config.isolate) {
        throw new Error(SHARED_WORKER_MESSAGE);
    }

    if (sharedViteServer) {
        throw new Error(SHARED_SERVER_MESSAGE);
    }
};

const headlessPreloadSpecifier = (options: Partial<HeadlessOptions>): string => {
    const url = new URL("worker-preload.js", import.meta.url);

    for (const [key, value] of Object.entries(options)) {
        url.searchParams.set(key, value);
    }

    url.searchParams.set("runtimeRoot", headlessRuntimeRoot());

    return url.href;
};

/**
 * Vitest plugin that runs each test worker against its own isolated headless
 * Wayland display. It configures the forks pool, injects the worker preload and
 * setup files, and sets the environment needed for headless GTK4 rendering. In a
 * project with a configuration file, its setup file registers the element behaviors
 * that `elements.behaviors` names before each test file loads.
 *
 * The display draws 60 frames a second, as a desktop monitor does. It never maximizes or suspends a window: on an open
 * window, `maximize()` and `minimize()` leave the `maximized` and `suspended` properties `false`, and a window that
 * opens with `maximized` set reports the state without filling the display. `fullscreen()` works. GStreamer's default
 * audio and video sinks discard what they receive, so a test that plays media makes no sound and opens no video window.
 *
 * A value in `test.env` replaces the default this environment gives a GTK or
 * GStreamer variable, such as `GSK_RENDERER` or `GDK_DEBUG`. The plugin drops the
 * variables the private display sets for the worker and its compositor from
 * `test.env`: `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`,
 * `SWAYSOCK`, `I3SOCK`, `DISPLAY` and the `WLR_*` variables it gives Sway.
 *
 * Each worker's session bus has a notifications service. It shows the notifications the app sends, which
 * `findNotification` from `@gtkx/testing` reads, and gives way to a notification daemon that requests
 * `org.freedesktop.Notifications` with the replace flag, taking the name back when that daemon leaves.
 * The bus has the limits that `dbus-daemon` sets for a desktop's session bus.
 *
 * A worker's standard input is `/dev/null`, so code that reads it gets its end instead of waiting.
 *
 * The processes and threads that a test starts, and those they start in turn, inherit
 * the worker's display and session bus. In a project that uses
 * Glitter, the workers and the Node.js processes they fork load GTK and libadwaita from Glitter.
 *
 * Each worker's compositor, session bus, and private runtime directory are torn
 * down when the worker exits normally, along with processes still running in that
 * runtime, such as GTK's sandboxed image loaders. Creating the plugin does the same for the
 * displays that killed workers of earlier runs left in its temporary directory as `gtkx-xdg-*`,
 * which `gtkx cleanup` also does on demand. A run that is still going
 * keeps its displays, even in another container that shares that directory. Workers create
 * their runtime directories there too, even when `test.env` gives them another `TMPDIR`.
 * When that directory's path leaves too little room for the display's sockets, `/tmp`
 * takes its place.
 *
 * A linked package that has a copy of `@gtkx/testing` of its own, as a package of a pnpm workspace has when it uses
 * another version of Vitest, gets the project's copy instead, so both share renders, `screen` and the configuration.
 *
 * `test.css` defaults to `true`, so a stylesheet imported with `?raw`, `?inline` or `?url` gives its text or path, as
 * it does in the app.
 *
 * Test files always run in isolated workers: Vitest fails to start when a project
 * sets `isolate: false`, because GTKX shuts each worker's runtime down after its file.
 *
 * The plugin turns `sharedViteServer` off, so each inline Vitest project resolves its
 * own Vite configuration and gets these settings. Vitest reads that option only from
 * the root configuration: when a nested configuration uses the plugin and declares
 * inline projects, Vitest fails to start until the root configuration turns it off.
 *
 * When Sway or `dbus-daemon` is missing from `PATH`, Vitest fails to start,
 * before any worker launches, with an error listing each missing tool and, on a
 * distribution it recognizes, the command that installs it. Loading the
 * configuration without starting Vitest does not require them.
 *
 * @param options Plugin options; the headless display `size` is forwarded to each worker.
 * @returns A Vitest config plugin.
 */
const gtkx = (options: PluginOptions = {}): Plugin => {
    assertSupportedNodeVersion();
    reapStaleHeadlessDisplaysAtStartup();
    const { configFile, localeDir, ...headlessOptions } = options;
    const loadConfig = createConfigLoader({ configFile, defaultApplicationId: LIBRARY_APPLICATION_ID });

    const configPlugin = createConfigPlugin({
        name: "gtkx:vitest",
        loadConfig,
        localeDir,
        async config(config) {
            const root = viteProjectRoot(config);
            const { config: projectConfig } = await loadConfig.load(root);
            const env = config.test?.env ?? {};

            for (const name of PRIVATE_DISPLAY_ENV) {
                Reflect.deleteProperty(env, name);
            }

            return {
                resolve: { dedupe: installedDirectory(root, TESTING_PACKAGE) === null ? [] : [TESTING_PACKAGE] },
                test: {
                    globals: true,
                    css: config.test?.css ?? true,
                    execArgv: [
                        "--disable-sigusr1",
                        ...(await resolveGlitterArgs(projectConfig, root)),
                        `--import=${headlessPreloadSpecifier(headlessOptions)}`,
                    ],
                    setupFiles: hasConfigFile(root, configFile) ? [ELEMENTS_SETUP_PATH] : [],
                    testTimeout: config.test?.testTimeout ?? DEFAULT_TIMEOUT,
                    hookTimeout: config.test?.hookTimeout ?? DEFAULT_TIMEOUT,
                    pool: "forks",
                    isolate: config.test?.isolate ?? true,
                    sharedViteServer: false,
                    env: { ...STATIC_HEADLESS_ENV, ...env },
                    server: {
                        deps: {
                            inline: GTKX_INLINE_DEPS,
                        },
                    },
                },
            };
        },
    });

    return {
        ...configPlugin,
        configureVitest({ project }) {
            assertSupportedProject(project);
            resolveHeadlessExecutables();
        },
    };
};

export default gtkx;
export { type HeadlessOptions } from "./headless-display.ts";
export { type PluginOptions };
