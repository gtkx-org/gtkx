import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { rootElement } from "@gtkx/react";
import * as Adw from "@gtkx/gi/adw";
import {
    act,
    configure,
    render,
    screen,
    userEvent,
    waitFor,
    within,
} from "@gtkx/testing";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import schema from "../data/dev.gtkx.Notes.gschema.xml";
import { App } from "../src/app.js";

configure({ asyncUtilTimeout: 10_000 });

const notesFolder = (): string =>
    Gio.Settings.new(schema.id).getString("folder");

const noteRows = (): Promise<Gtk.Widget[]> =>
    screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);

const openNote = async (name: string): Promise<Gtk.TextView> => {
    await userEvent.click(
        await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name }),
    );

    return screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, {
        name: "Note text",
        as: Gtk.TextView,
    });
};

const IDEAS =
    "---\ntags: [work, ideas]\n---\n# Ideas\n\nA notes app over **plain files**\n";

const findPreview = async () =>
    within(
        await screen.findByRole(Gtk.AccessibleRole.DOCUMENT, {
            name: "Preview",
        }),
    );

const editorText = (view: Gtk.TextView): string => {
    const buffer = view.getBuffer();

    return buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true);
};

const linkNote = (target: string): void =>
    symlinkSync(target, join(notesFolder(), "Linked.md"));

const addTarget = (): string => {
    const folder = join(dirname(notesFolder()), "Elsewhere");
    mkdirSync(folder);
    onTestFinished(() => {
        chmodSync(folder, 0o755);
        rmSync(folder, { recursive: true });
    });
    const target = join(folder, "Target.md");
    writeFileSync(target, "Kept elsewhere\n");

    return target;
};

const brokenLinks: [string, () => void][] = [
    ["a link to itself", () => linkNote("Linked.md")],
    [
        "a link into a folder it can't enter",
        () => {
            const target = addTarget();
            chmodSync(dirname(target), 0o000);
            linkNote(target);
        },
    ],
];

describe("Notes", () => {
    it("lists the Markdown files in the folder, newest first", async () => {
        await render(<App />, { container: rootElement });

        const [first, second] = await noteRows();
        expect(first).toHaveAccessibleName("Reading list");
        expect(second).toHaveAccessibleName("Groceries");
    });

    it("says when the notes folder can't be opened, until another one is chosen", async () => {
        const folder = notesFolder();
        const file = join(dirname(folder), "Not a folder");
        writeFileSync(file, "");
        Gio.Settings.new(schema.id).setString("folder", file);
        await render(<App />, {
            container: rootElement,
            isReactStrictMode: true,
            onCaughtError: () => {},
        });

        expect(await screen.findByText("Can’t Open Folder")).toBeDefined();

        await act(() => {
            Gio.Settings.new(schema.id).setString("folder", folder);
        });

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeDefined();
        expect(screen.queryByText("Can’t Open Folder")).toBeNull();
    });

    it("opens a note in the editor", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");

        expect(editorText(editor)).toBe(
            readFileSync(join(notesFolder(), "Groceries.md"), "utf8"),
        );
    });

    it("saves what is typed to the note's file", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "- Rice\n");

        await waitFor(() => {
            expect(
                readFileSync(join(notesFolder(), "Groceries.md"), "utf8"),
            ).toContain("- Rice");
        });
    });

    it("shows notes added and removed outside the app", async () => {
        await render(<App />, { container: rootElement });
        await noteRows();

        writeFileSync(
            join(notesFolder(), "Ideas.md"),
            "A notes app over plain files\n",
        );
        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Ideas",
            }),
        ).toBeDefined();

        rmSync(join(notesFolder(), "Groceries.md"));
        await waitFor(() => {
            expect(
                screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Groceries",
                }),
            ).toBeNull();
        });
    });

    it("reloads an open note changed outside the app", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        writeFileSync(
            join(notesFolder(), "Groceries.md"),
            "# Groceries\n\n- Bread\n",
        );

        await waitFor(() => {
            expect(editorText(editor)).toBe("# Groceries\n\n- Bread\n");
        });
    });

    it("takes another program's change over edits still waiting to be saved", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "- Rice\n");
        writeFileSync(
            join(notesFolder(), "Groceries.md"),
            "# Groceries\n\n- Bread\n",
        );

        expect(
            await screen.findByText(
                "Another program replaced your unsaved edits to “Groceries”",
            ),
        ).toBeDefined();
        expect(editorText(editor)).toBe("# Groceries\n\n- Bread\n");
        expect(readFileSync(join(notesFolder(), "Groceries.md"), "utf8")).toBe(
            "# Groceries\n\n- Bread\n",
        );
    });

    it("creates an untitled note and opens it", async () => {
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.BUTTON, {
                name: "New Note (Ctrl+N)",
            }),
        );

        const editor = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, {
            name: "Note text",
            as: Gtk.TextView,
        });
        expect(editorText(editor)).toBe("");
        expect(existsSync(join(notesFolder(), "Untitled.md"))).toBe(true);
        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Untitled",
            }),
        ).toBeDefined();
    });

    it("numbers a new note when the name is taken", async () => {
        writeFileSync(join(notesFolder(), "Untitled.md"), "");
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.BUTTON, {
                name: "New Note (Ctrl+N)",
            }),
        );

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Untitled 2",
            }),
        ).toBeDefined();
        expect(readFileSync(join(notesFolder(), "Untitled.md"), "utf8")).toBe(
            "",
        );
    });

    it("renames the open note's file", async () => {
        await render(<App />, { container: rootElement });
        const text = readFileSync(join(notesFolder(), "Groceries.md"), "utf8");

        await openNote("Groceries");
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Note Menu" }),
        );
        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, {
                name: "Rename…",
            }),
        );
        const entry = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, {
            name: "Note name",
        });
        await userEvent.clear(entry);
        await userEvent.type(entry, "Shopping{Enter}");

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Shopping",
            }),
        ).toBeDefined();
        expect(readFileSync(join(notesFolder(), "Shopping.md"), "utf8")).toBe(
            text,
        );
        expect(existsSync(join(notesFolder(), "Groceries.md"))).toBe(false);
    });

    it("won't rename a note to a name already taken", async () => {
        await render(<App />, { container: rootElement });

        await openNote("Groceries");
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Note Menu" }),
        );
        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, {
                name: "Rename…",
            }),
        );
        const entry = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, {
            name: "Note name",
        });
        await userEvent.clear(entry);
        await userEvent.type(entry, "Reading list");

        expect(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Rename" }),
        ).toBeDisabled();
    });

    it("moves a note to the trash and undoes it", async () => {
        await render(<App />, { container: rootElement });
        const path = join(notesFolder(), "Groceries.md");
        const text = readFileSync(path, "utf8");

        await openNote("Groceries");
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Note Menu" }),
        );
        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, {
                name: "Move to Trash",
            }),
        );

        expect(
            await screen.findByText("“Groceries” moved to Trash"),
        ).toBeDefined();
        expect(existsSync(path)).toBe(false);
        expect(
            readdirSync(
                join(process.env.XDG_DATA_HOME ?? "", "Trash", "files"),
            ),
        ).toContain("Groceries.md");
        expect(
            screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeNull();

        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Undo" }),
        );

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeDefined();
        expect(readFileSync(path, "utf8")).toBe(text);
    });

    it("follows the style chosen in Preferences", async () => {
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.BUTTON, {
                name: "Main Menu",
            }),
        );
        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, {
                name: "Preferences",
            }),
        );
        await userEvent.selectOptions(
            await screen.findByRole(Gtk.AccessibleRole.COMBO_BOX, {
                name: "Style",
            }),
            2,
        );

        await waitFor(() => {
            expect(Adw.StyleManager.getDefault().getColorScheme()).toBe(
                Adw.ColorScheme.FORCE_DARK,
            );
        });
    });

    it("switches to another folder with the window and Preferences open", async () => {
        const otherFolder = join(dirname(notesFolder()), "Other notes");
        mkdirSync(otherFolder, { recursive: true });
        writeFileSync(join(otherFolder, "Ideas.md"), IDEAS);
        await render(<App />, { container: rootElement });
        const root = (await openNote("Groceries")).getRoot();

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.BUTTON, {
                name: "Main Menu",
            }),
        );
        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, {
                name: "Preferences",
            }),
        );
        await act(() => {
            Gio.Settings.new(schema.id).setString("folder", otherFolder);
        });

        const ideas = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
            name: "Ideas",
        });
        expect(ideas.getRoot()).toBe(root);
        expect(
            screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeNull();
        expect(
            screen.queryByRole(Gtk.AccessibleRole.TEXT_BOX, {
                name: "Note text",
            }),
        ).toBeNull();
        expect(
            await screen.findByRole(Gtk.AccessibleRole.COMBO_BOX, {
                name: "Style",
            }),
        ).toBeDefined();

        await userEvent.keyboard(
            screen.getByRole(Gtk.AccessibleRole.DIALOG, {
                name: "Preferences",
            }),
            "{Escape}",
        );
        await userEvent.keyboard(ideas, "{F2}");
        await expect(
            screen.findByRole(
                Gtk.AccessibleRole.ALERT_DIALOG,
                { name: "Rename Note" },
                { timeout: 500 },
            ),
        ).rejects.toThrow();
    });

    it("restores a trashed note into its own folder after a switch", async () => {
        const folder = notesFolder();
        const otherFolder = join(dirname(folder), "Other notes");
        mkdirSync(otherFolder, { recursive: true });
        writeFileSync(join(otherFolder, "Ideas.md"), IDEAS);
        const text = readFileSync(join(folder, "Groceries.md"), "utf8");
        await render(<App />, { container: rootElement });

        await openNote("Groceries");
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Note Menu" }),
        );
        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, {
                name: "Move to Trash",
            }),
        );
        await screen.findByText("“Groceries” moved to Trash");
        await act(() => {
            Gio.Settings.new(schema.id).setString("folder", otherFolder);
        });
        await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
            name: "Ideas",
        });
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Undo" }),
        );

        await waitFor(() => {
            expect(readFileSync(join(folder, "Groceries.md"), "utf8")).toBe(
                text,
            );
        });
        expect(existsSync(join(otherFolder, "Groceries.md"))).toBe(false);
        expect(
            screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeNull();

        await act(() => {
            Gio.Settings.new(schema.id).setString("folder", folder);
        });
        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeDefined();
    });

    it("shows the open note as rendered Markdown", async () => {
        await render(<App />, { container: rootElement });

        await openNote("Groceries");
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, {
                name: "Preview (Ctrl+Shift+P)",
            }),
        );

        const preview = await findPreview();
        expect(
            preview.getByRole(Gtk.AccessibleRole.HEADING, {
                name: "Groceries",
            }),
        ).toBeVisible();
        expect(preview.getByText("Oat milk")).toBeVisible();
        expect(
            screen.queryByRole(Gtk.AccessibleRole.TEXT_BOX, {
                name: "Note text",
            }),
        ).toBeNull();
    });

    it("opens the note a preview link points to", async () => {
        writeFileSync(
            join(notesFolder(), "Index.md"),
            "[Shopping list](Groceries.md)\n",
        );
        Gio.Settings.new(schema.id).setBoolean("preview", true);
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Index",
            }),
        );
        await userEvent.keyboard(
            (await findPreview()).getByText("Shopping list"),
            "{Enter}",
        );

        expect(
            await screen.findByRole(Gtk.AccessibleRole.HEADING, {
                name: "Groceries",
            }),
        ).toBeVisible();
    });

    it("completes a link to another note after [[", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "[[read");
        await within(editor).findByText("Reading list");
        await userEvent.keyboard(editor, "{Enter}");

        expect(editorText(editor)).toMatch(
            /\[Reading list\]\(<Reading list\.md>\)$/,
        );
        await waitFor(() => {
            expect(
                readFileSync(join(notesFolder(), "Groceries.md"), "utf8"),
            ).toContain("[Reading list](<Reading list.md>)");
        });
    });

    it("opens a completed link to a note whose name has special characters", async () => {
        writeFileSync(
            join(notesFolder(), "Todo: 100% [`<draft>`].md"),
            "# Plan\n",
        );
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "[[todo");
        await within(editor).findByText("Todo: 100% [`<draft>`]");
        await userEvent.keyboard(editor, "{Enter}");
        await userEvent.click(
            screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, {
                name: "Preview (Ctrl+Shift+P)",
            }),
        );
        await userEvent.keyboard(
            (await findPreview()).getByText(/Todo: 100% \[`<draft>`\]$/),
            "{Enter}",
        );

        expect(
            await screen.findByRole(Gtk.AccessibleRole.HEADING, {
                name: "Plan",
            }),
        ).toBeVisible();
    });

    it("completes a link from letters spread through a note's name", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "[[rdlst");

        expect(await within(editor).findByText("Reading list")).toBeDefined();
    });

    it("completes a link to a note whose name has letters outside ASCII", async () => {
        writeFileSync(join(notesFolder(), "Café.md"), "# Café\n");
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "[[café");

        expect(await within(editor).findByText("Café")).toBeDefined();
    });

    it("shows each note's first paragraph as plain text", async () => {
        await render(<App />, { container: rootElement });

        expect(
            await screen.findByText(
                "The Left Hand of Darkness by Ursula K. Le Guin.",
            ),
        ).toBeVisible();
        expect(screen.getByText("Oat milk")).toBeVisible();
    });

    it("says when a note's tags can't be read and still shows the note", async () => {
        writeFileSync(
            join(notesFolder(), "Ideas.md"),
            "---\ntags: [ideas, 2026]\n---\n# Ideas\n\nPlain files.\n",
        );
        Gio.Settings.new(schema.id).setBoolean("preview", true);
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Ideas",
            }),
        );

        const preview = await findPreview();
        expect(
            await preview.findByText(/^Couldn’t read the tags/),
        ).toBeVisible();
        expect(preview.getByText("Plain files.")).toBeVisible();
        expect(preview.queryByText("#ideas")).toBeNull();
    });

    it("filters the notes by a tag from their front matter", async () => {
        writeFileSync(join(notesFolder(), "Ideas.md"), IDEAS);
        await render(<App />, { container: rootElement });

        await userEvent.selectOptions(
            await screen.findByRole(Gtk.AccessibleRole.COMBO_BOX, {
                name: "All Notes",
            }),
            2,
        );

        await waitFor(() => {
            expect(
                screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Groceries",
                }),
            ).toBeNull();
        });
        expect(
            screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Ideas" }),
        ).toBeDefined();
        expect(screen.getByText("A notes app over plain files")).toBeVisible();
    });

    it("shows a note whose tags are not valid YAML", async () => {
        writeFileSync(
            join(notesFolder(), "Alias.md"),
            "---\ntags: *urgent*\n---\n\nNot a YAML alias\n",
        );
        await render(<App />, { container: rootElement });

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Alias",
            }),
        ).toBeVisible();
    });

    it("previews a note's tags without its front matter", async () => {
        writeFileSync(join(notesFolder(), "Ideas.md"), IDEAS);
        Gio.Settings.new(schema.id).setBoolean("preview", true);
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Ideas",
            }),
        );

        const preview = await findPreview();
        expect(
            preview.getByRole(Gtk.AccessibleRole.HEADING, { name: "Ideas" }),
        ).toBeVisible();
        expect(preview.getByText("#work")).toBeVisible();
        expect(preview.queryByText("tags: [work, ideas]")).toBeNull();
    });

    it("finds notes by their text", async () => {
        await render(<App />, { container: rootElement });

        await userEvent.type(
            await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX, {
                name: "Search Notes",
            }),
            "lemons",
        );

        await waitFor(() => {
            expect(
                screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Reading list",
                }),
            ).toBeNull();
        });
        expect(
            screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeDefined();
    });

    it("keeps search results in step with the notes", async () => {
        await render(<App />, { container: rootElement });
        const listed = (name: string) =>
            screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name });

        await userEvent.type(
            await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX, {
                name: "Search Notes",
            }),
            "lemons",
        );
        await waitFor(() => expect(listed("Reading list")).toBeNull());

        writeFileSync(
            join(notesFolder(), "Reading list.md"),
            "# Reading list\n\nWhen life gives you lemons.\n",
        );
        writeFileSync(
            join(notesFolder(), "Pesto.md"),
            "# Pesto\n\nBasil, pine nuts, lemons.\n",
        );
        writeFileSync(
            join(notesFolder(), "Groceries.md"),
            "# Groceries\n\n- Bread\n",
        );
        await waitFor(() => {
            expect(listed("Groceries")).toBeNull();
            expect(listed("Reading list")).not.toBeNull();
            expect(listed("Pesto")).not.toBeNull();
        });
        expect(screen.queryByText("Couldn’t search the notes")).toBeNull();
    });

    it("focuses the search entry on Ctrl+F", async () => {
        await render(<App />, { container: rootElement });

        const editor = await openNote("Groceries");
        await userEvent.keyboard(editor, "{Control>}f{/Control}");

        expect(
            screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX, {
                name: "Search Notes",
            }),
        ).toHaveFocus();
    });

    it("says when a note can't be saved", async () => {
        await render(<App />, { container: rootElement });
        const path = join(notesFolder(), "Groceries.md");
        chmodSync(notesFolder(), 0o555);
        onTestFinished(() => chmodSync(notesFolder(), 0o755));

        const editor = await openNote("Groceries");
        await userEvent.type(editor, "- Rice\n");

        expect(
            await screen.findByText("Couldn’t save “Groceries”"),
        ).toBeDefined();
        expect(readFileSync(path, "utf8")).not.toContain("- Rice");
    });

    it("says the folder can't be read when it loses read permission while open", async () => {
        await render(<App />, {
            container: rootElement,
            onCaughtError: () => {},
        });
        await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
            name: "Groceries",
        });

        chmodSync(notesFolder(), 0o000);
        onTestFinished(() => chmodSync(notesFolder(), 0o755));

        expect(await screen.findByText("Can’t Open Folder")).toBeDefined();
        expect(screen.getByText(/EACCES/)).toBeDefined();
        expect(
            screen.getByRole(Gtk.AccessibleRole.BUTTON, {
                name: "Preferences",
            }),
        ).toBeDefined();
    });

    it("says when it may list the notes folder but not enter it", async () => {
        chmodSync(notesFolder(), 0o444);
        onTestFinished(() => chmodSync(notesFolder(), 0o755));
        await render(<App />, {
            container: rootElement,
            onCaughtError: () => {},
        });

        expect(await screen.findByText("Can’t Open Folder")).toBeDefined();
        expect(screen.getByText(/EACCES/)).toBeDefined();
    });

    it("opens a folder that holds a note it can't read, without the note", async () => {
        chmodSync(join(notesFolder(), "Groceries.md"), 0o000);
        await render(<App />, { container: rootElement });

        expect(
            await screen.findByText("Couldn’t read “Groceries”"),
        ).toBeDefined();
        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Reading list",
            }),
        ).toBeDefined();
        expect(
            screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeNull();
    });

    it("leaves out a note it can't read until the note can be read again", async () => {
        await render(<App />, { container: rootElement });
        await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
            name: "Groceries",
        });
        const path = join(notesFolder(), "Groceries.md");

        chmodSync(path, 0o000);

        expect(
            await screen.findByText("Couldn’t read “Groceries”"),
        ).toBeDefined();
        await waitFor(() => {
            expect(
                screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Groceries",
                }),
            ).toBeNull();
        });
        expect(
            screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Reading list",
            }),
        ).toBeDefined();

        chmodSync(path, 0o644);
        /* TODO: Write the note again until chokidar stops dropping a permission change within 50 ms of another change.
         * https://github.com/gtkx-org/gtkx/issues/2201
         */
        writeFileSync(path, readFileSync(path));

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeDefined();
    });

    it.each(brokenLinks)(
        "opens a folder that holds %s, without the note",
        async (_link, addLink) => {
            addLink();
            await render(<App />, { container: rootElement });

            expect(
                await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Groceries",
                }),
            ).toBeDefined();
            expect(
                screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Linked",
                }),
            ).toBeNull();
            expect(
                await screen.findByText("Couldn’t read “Linked”"),
            ).toBeDefined();
        },
    );

    it.each(brokenLinks)(
        "leaves out %s added while the folder is open",
        async (_link, addLink) => {
            await render(<App />, { container: rootElement });
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            });

            addLink();

            expect(
                await screen.findByText("Couldn’t read “Linked”"),
            ).toBeDefined();
            expect(
                screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Groceries",
                }),
            ).toBeDefined();
            expect(
                screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, {
                    name: "Linked",
                }),
            ).toBeNull();
        },
    );

    it.each([
        ["in another encoding", Buffer.from("Café\n", "latin1")],
        ["with a zero byte", Buffer.from("Soup\0\n")],
    ])("leaves a note %s out of the list", async (_content, content) => {
        writeFileSync(join(notesFolder(), "Menu.md"), content);
        await render(<App />, { container: rootElement });

        expect(await screen.findByText("Couldn’t read “Menu”")).toBeDefined();
        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Groceries",
            }),
        ).toBeDefined();
        expect(
            screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Menu" }),
        ).toBeNull();
    });

    it("reloads a linked note when the file it points to changes", async () => {
        const target = addTarget();
        linkNote(target);
        await render(<App />, { container: rootElement });
        const editor = await openNote("Linked");

        writeFileSync(target, "Changed elsewhere\n");

        await waitFor(() => {
            expect(editorText(editor)).toBe("Changed elsewhere\n");
        });
    });

    it("offers to create the first note in an empty folder", async () => {
        rmSync(notesFolder(), { recursive: true });
        await render(<App />, { container: rootElement });

        await userEvent.click(
            await screen.findByRole(Gtk.AccessibleRole.BUTTON, {
                name: "New Note",
            }),
        );

        expect(
            await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Untitled",
            }),
        ).toBeDefined();
        expect(existsSync(join(notesFolder(), "Untitled.md"))).toBe(true);
    });
});
