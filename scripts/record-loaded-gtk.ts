import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { afterAll } from "vitest";

const buildDirectory = new URL("../build/", import.meta.url);

afterAll(() => {
    const maps = readFileSync("/proc/self/maps", "utf8");
    const libraries = new Set(maps.match(/\/\S+\/lib(?:gtk-4|adwaita-1)\.so\S*/g));

    mkdirSync(buildDirectory, { recursive: true });
    appendFileSync(new URL("loaded-gtk.txt", buildDirectory), [...libraries].map((path) => `${path}\n`).join(""));
});
