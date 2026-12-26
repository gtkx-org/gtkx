/**
 * Builds `examples/hello-world` on Glitter as a prebuilt Flatpak, installs it for the current user and starts it in a
 * private headless display. It must open its window with only the GTK and libadwaita that it includes, although its
 * runtime has both, and exit with status 0 once that window is closed. The app is uninstalled at the end. Needs
 * `flatpak` and `flatpak-builder`, and downloads the GNOME runtime and SDK when they are not installed.
 */
import { resolveExecutable } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connectSwaymsg } from "./connect-swaymsg.ts";
import { deployHelloWorld } from "./deploy-hello-world.ts";

const APPLICATION_ID = "com.gtkx.hello-world";
const FLATHUB = "https://dl.flathub.org/repo/flathub.flatpakrepo";
const CARRIED = ["libadwaita-1.so.0", "libgtk-4.so.1"].map((library) => `/app/lib/hello-world/glitter/lib/${library}`);
const WINDOW_TIMEOUT_MS = 60_000;

const flatpak = resolveExecutable("flatpak");
const swaymsg = resolveExecutable("swaymsg");

const waitForWindow = async (): Promise<string> => {
    const deadline = performance.now() + WINDOW_TIMEOUT_MS;
    while (performance.now() < deadline) {
        const pid = /"pid": (\d+)/.exec(execFileSync(swaymsg, ["-t", "get_tree"], { encoding: "utf8" }))?.[1];
        if (pid !== undefined) {
            return pid;
        }
        await delay(100);
    }
    throw new Error("The Flatpak opened no window");
};

const checkFlatpak = async (): Promise<void> => {
    const app = spawn(flatpak, ["run", APPLICATION_ID], { stdio: "inherit" });
    const closed = new Promise<number | null>((resolve) => {
        app.once("close", resolve);
    });
    const maps = readFileSync(`/proc/${await waitForWindow()}/maps`, "utf8");
    execFileSync(swaymsg, [`[app_id="${APPLICATION_ID}"] kill`]);
    const code = await closed;

    const libraries = [...new Set(maps.match(/\/\S+\/lib(?:gtk-4|adwaita-1)\.so\S*/g))].toSorted();
    if (libraries.join() !== CARRIED.join()) {
        throw new Error(`The Flatpak loaded ${libraries.join(" ")}`);
    }
    if (code !== 0) {
        throw new Error(`The Flatpak exited with status ${String(code)}`);
    }
    process.stdout.write(`The Flatpak opened its window on ${libraries.join(" ")}\n`);
};

using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-flatpak-"));
execFileSync(flatpak, ["remote-add", "--user", "--if-not-exists", "flathub", FLATHUB], { stdio: "inherit" });
deployHelloWorld(directory.path, "flatpak");

const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({}));
try {
    connectSwaymsg();
    await checkFlatpak();
} finally {
    stopDisplay();
    execFileSync(flatpak, ["uninstall", "--user", "--noninteractive", APPLICATION_ID], { stdio: "inherit" });
}
