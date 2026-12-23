import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "org.gtkx.root",
    libraries: ["GtkSource-5", "WebKit-6.0"],
    future: { v3UseGlitter: process.env.NX_TASK_TARGET_CONFIGURATION === "glitter" },
});
