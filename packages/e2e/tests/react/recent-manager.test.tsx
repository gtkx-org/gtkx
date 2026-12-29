import * as Gtk from "@gtkx/gi/gtk";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const describeItem = (info: Gtk.RecentInfo | null): unknown[] => [
    info?.getDisplayName(),
    info?.getDescription(),
    info?.getMimeType(),
    info?.getGroups(),
    info?.getPrivateHint(),
    info?.getApplicationInfo("notes")?.[1],
];

it("adds a resource with the metadata an object gives", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-recent-"));
    const manager = new Gtk.RecentManager({ filename: join(directory.path, "recently-used.xbel") });
    const uri = "file:///home/user/notes.md";

    const added = manager.addFull(uri, {
        displayName: "Meeting notes",
        description: "Notes from the weekly meeting",
        mimeType: "text/markdown",
        appName: "notes",
        appExec: "notes %u",
        groups: ["work", "notes"],
        isPrivate: true,
    });

    expect(added).toBe(true);

    expect(describeItem(manager.lookupItem(uri))).toEqual([
        "Meeting notes",
        "Notes from the weekly meeting",
        "text/markdown",
        ["work", "notes"],
        true,
        `notes ${uri}`,
    ]);
});

it("adds a resource without the optional metadata", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-recent-"));
    const manager = new Gtk.RecentManager({ filename: join(directory.path, "recently-used.xbel") });
    const uri = "file:///home/user/report.txt";
    const added = manager.addFull(uri, { mimeType: "text/plain", appName: "notes", appExec: "notes %f" });
    expect(added).toBe(true);

    expect(describeItem(manager.lookupItem(uri))).toEqual([
        "report.txt",
        null,
        "text/plain",
        [],
        false,
        "notes /home/user/report.txt",
    ]);
});

it("records the groups of every resource it adds", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-recent-"));
    const manager = new Gtk.RecentManager({ filename: join(directory.path, "recently-used.xbel") });
    const uris = Array.from({ length: 256 }, (_, index) => `file:///home/user/notes-${index}.md`);

    const groups = uris.map((uri) => {
        manager.addFull(uri, { mimeType: "text/markdown", appName: "notes", appExec: "notes %u", groups: ["work"] });

        return manager.lookupItem(uri)?.getGroups();
    });

    expect(groups).toEqual(uris.map(() => ["work"]));
});
