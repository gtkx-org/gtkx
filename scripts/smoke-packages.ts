/**
 * Packages `examples/hello-world` on Glitter as a deb, an rpm and an AppImage and starts each in a clean container: the
 * deb and the AppImage on Debian 13, the rpm on Fedora 44. Each must open its window with only the GTK and libadwaita
 * that it includes, on a system that has neither. The AppImage starts once the deb and libatomic are removed, on the
 * other libraries that the deb depends on. Needs Docker or Podman's `docker` command.
 */
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { deployHelloWorld } from "./deploy-hello-world.ts";

type Distribution = { name: string; image: string; script: string };

const FUNCTIONS = `
. /etc/os-release
export DISPLAY=:7 APPIMAGE_EXTRACT_AND_RUN=1 DEBIAN_FRONTEND=noninteractive
export XDG_RUNTIME_DIR=$(mktemp -d)
carried=/usr/lib/hello-world/glitter/lib

fail() {
    echo "$PRETTY_NAME: $1" >&2
    exit 1
}

quietly() {
    "$@" > /tmp/output 2>&1 || { cat /tmp/output; fail "$1 failed"; }
}

open_display() {
    Xvfb "$DISPLAY" -noreset > /dev/null 2>&1 &
    timeout 30 sh -c 'until xwininfo -root > /dev/null 2>&1; do sleep 0.1; done' || fail "Xvfb did not start"
}

check() {
    ! ldconfig -p | grep -E 'lib(gtk-4|adwaita-1)\\.so' || fail "the distribution's GTK or libadwaita is installed"

    dbus-run-session -- "$1" &
    for _ in $(seq 300); do
        window=$(xwininfo -name "Hello GTKX" -stats -wm 2> /dev/null || true)
        [[ $window != *IsViewable* ]] || break
        sleep 0.2
    done
    [[ $window == *IsViewable* ]] || fail "$1 opened no window"

    pid=$(sed -n 's/.*Process id: \\([0-9]*\\).*/\\1/p' <<< "$window")
    libraries=$(grep -oE '/[^ ]*/lib(gtk-4|adwaita-1)\\.so[^ ]*' "/proc/$pid/maps" | sort -u | xargs)
    [ "$(sed -E 's|/tmp/appimage_extracted_[^/]*||g' <<< "$libraries")" = \\
        "$carried/libadwaita-1.so.0 $carried/libgtk-4.so.1" ] || fail "$1 loaded $libraries"
    echo "$PRETTY_NAME: $1 opened its window on $libraries"

    kill "$pid"
    wait $! || true
}

tar -x -C /opt
`;

const DISTRIBUTIONS: Distribution[] = [
    {
        name: "debian",
        image: "docker.io/library/debian:13",
        script: `
quietly apt-get update
quietly apt-get install -y /opt/*.deb dbus xvfb x11-utils
open_display
check hello-world
quietly dpkg --remove --force-depends hello-world libatomic1
check /opt/*.AppImage
`,
    },
    {
        name: "fedora",
        image: "registry.fedoraproject.org/fedora:44",
        script: `
quietly dnf install -y /opt/*.rpm dbus-daemon xorg-x11-server-Xvfb xwininfo
open_display
check hello-world
`,
    },
];

using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-packages-"));
const packages = execFileSync(
    resolveExecutable("tar"),
    ["-c", "-C", deployHelloWorld(directory.path, "deb,rpm,appimage"), "."],
    { maxBuffer: Number.POSITIVE_INFINITY },
);

const startsOn = ({ name, image, script }: Distribution): Promise<boolean> => {
    const container = `${basename(directory.path)}-${name}`;
    const run = ["run", "--rm", "--interactive", "--name", container, image];
    const child = spawn(resolveExecutable("docker"), [...run, "bash", "-euo", "pipefail", "-c", FUNCTIONS + script], {
        stdio: ["pipe", "inherit", "inherit"],
    });
    child.stdin.end(packages);

    return new Promise((resolve) => {
        child.once("close", (code) => {
            resolve(code === 0);
        });
    });
};

const results = await Promise.all(DISTRIBUTIONS.map(startsOn));

if (results.includes(false)) {
    throw new Error("A package failed its check");
}
