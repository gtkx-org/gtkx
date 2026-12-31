import { createRoot, relaunch } from "@gtkx/react";
import { watch } from "node:fs";
import manifest from "../package.json" with { type: "json" };
import { App } from "./app.js";

process.stdout.write(`${manifest.version}\n`);

watch("/app", { persistent: false }, (_event, fileName) => {
    if (fileName === ".updated") {
        relaunch();
    }
});

createRoot().render(<App />);
