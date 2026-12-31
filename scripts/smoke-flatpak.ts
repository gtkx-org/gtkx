import { resolveExecutable } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { connectSwaymsg } from "./connect-swaymsg.ts";
import { deployHelloWorld, packageHelloWorld } from "./deploy-hello-world.ts";

const APPLICATION_ID = "com.gtkx.hello-world";
const FLATHUB = "https://dl.flathub.org/repo/flathub.flatpakrepo";
const CARRIED = ["libadwaita-1.so.0", "libgtk-4.so.1"].map((library) => `/app/lib/hello-world/glitter/lib/${library}`);
const FLATPAK_PORTAL = "/usr/libexec/flatpak-portal";
const ENTRY = "src/update-check.tsx";
const VERSION = "1.0.0";
const UPDATED_VERSION = "1.1.0";
const WINDOW_TIMEOUT_MS = 60_000;
const flatpak = resolveExecutable("flatpak");
const swaymsg = resolveExecutable("swaymsg");
using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-flatpak-"));

const waitForWindow = async (closing?: string): Promise<string> => {
    const deadline = performance.now() + WINDOW_TIMEOUT_MS;

    while (performance.now() < deadline) {
        const pid = /"pid": (\d+)/.exec(execFileSync(swaymsg, ["-t", "get_tree"], { encoding: "utf8" }))?.[1];

        if (pid !== undefined && pid !== closing) {
            return pid;
        }

        await delay(100);
    }

    throw new Error("The Flatpak opened no window");
};

const checkLibraries = (pid: string): void => {
    const maps = readFileSync(`/proc/${pid}/maps`, "utf8");
    const libraries = [...new Set(maps.match(/\/\S+\/lib(?:gtk-4|adwaita-1)\.so\S*/g))].toSorted();

    if (libraries.join() !== CARRIED.join()) {
        throw new Error(`The Flatpak loaded ${libraries.join(" ")}`);
    }

    process.stdout.write(`The Flatpak opened its window on ${libraries.join(" ")}\n`);
};

const updateFlatpak = (): void => {
    const manifest = join(directory.path, "package.json");
    const updated = { ...(JSON.parse(readFileSync(manifest, "utf8")) as object), version: UPDATED_VERSION };
    writeFileSync(manifest, JSON.stringify(updated));
    packageHelloWorld(directory.path, "flatpak", ENTRY);
};

const checkFlatpak = async (): Promise<void> => {
    const app = spawn(flatpak, ["run", APPLICATION_ID], { stdio: ["ignore", "pipe", "inherit"] });
    const output = text(app.stdout);

    const closed = new Promise<number | null>((resolve) => {
        app.once("close", resolve);
    });

    const pid = await waitForWindow();
    checkLibraries(pid);
    updateFlatpak();
    checkLibraries(await waitForWindow(pid));
    execFileSync(swaymsg, [`[app_id="${APPLICATION_ID}"] kill`]);
    const code = await closed;

    if (code !== 0) {
        throw new Error(`The Flatpak exited with status ${String(code)}`);
    }

    if ((await output) !== `${VERSION}\n${UPDATED_VERSION}\n`) {
        throw new Error(`The updated Flatpak started again as:\n${await output}`);
    }

    process.stdout.write(`The Flatpak started again as ${UPDATED_VERSION} after an update\n`);
};

execFileSync(flatpak, ["remote-add", "--user", "--if-not-exists", "flathub", FLATHUB], { stdio: "inherit" });
deployHelloWorld(directory.path, "flatpak", ENTRY);

const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({}));
const portal = spawn(FLATPAK_PORTAL, { stdio: "inherit" });

try {
    connectSwaymsg();
    await checkFlatpak();
} finally {
    portal.kill();
    stopDisplay();
    execFileSync(flatpak, ["uninstall", "--user", "--noninteractive", APPLICATION_ID], { stdio: "inherit" });
}
