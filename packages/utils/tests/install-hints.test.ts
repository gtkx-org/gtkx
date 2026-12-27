import { missingToolLines } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("node:fs", { spy: true });

describe("missingToolLines", () => {
    it.each([
        { id: "arch", command: "flatpak", install: "sudo pacman -S flatpak" },
        { id: "debian", command: "flatpak", install: "sudo apt install flatpak" },
        { id: "fedora", command: "flatpak", install: "sudo dnf install flatpak" },
        { id: "opensuse-tumbleweed", command: "flatpak", install: "sudo zypper install flatpak" },
        { id: "arch", command: "msgcat", install: "sudo pacman -S gettext" },
        { id: "debian", command: "msgcat", install: "sudo apt install gettext" },
        { id: "fedora", command: "msgcat", install: "sudo dnf install gettext" },
        { id: "opensuse-tumbleweed", command: "msgcat", install: "sudo zypper install gettext-tools" },
        { id: "arch", command: "libatomic.so.1", install: "sudo pacman -S libatomic" },
    ])("gives the command that installs $command on $id", ({ id, command, install }) => {
        vi.mocked(readFileSync).mockReturnValueOnce(`ID=${id}\n`);

        const lines = missingToolLines([{ command, purpose: "packages the app" }]);

        expect(lines.map((line) => line.trim())).toContain(install);
    });
});
