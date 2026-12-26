import { runCodegen } from "@gtkx/codegen";
import { resolveCodegenInputs } from "@gtkx/codegen/internal";
import { FUTURE_FLAGS } from "@gtkx/config/internal";
import { join } from "node:path";
import config from "./tutorial/flatpak/gtkx.config.ts";

const modulesDir = join(import.meta.dirname, "..", "..", "build", "tutorial-bindings", "node_modules");
const future = Object.fromEntries(FUTURE_FLAGS.map((flag) => [flag, true]));
const { libraries, girPath, store } = await resolveCodegenInputs(import.meta.dirname, {
    ...config,
    libraries: [...config.libraries, "WebKit-6.0"],
    future,
});

if (store.react === null) {
    throw new Error("Cannot resolve @gtkx/react from website/figures; the JSX bindings cannot be generated.");
}

await runCodegen({
    libraries,
    girPath,
    gi: {
        storeDir: join(modulesDir, ".gtkx", "gi"),
        linkDir: join(modulesDir, "@gtkx", "gi"),
        version: store.runtimeVersion,
        dependencies: store.giDependencies,
    },
    jsx: {
        storeDir: join(modulesDir, ".gtkx", "jsx"),
        linkDir: join(modulesDir, "@gtkx", "jsx"),
        version: store.react.version,
        dependencies: store.jsxDependencies,
    },
    future,
});
