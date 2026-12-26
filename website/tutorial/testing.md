---
description: "Test Notes headless with real files in a temporary folder."
---

# Test the App

Test the app's workflows the way a user runs them: open a note, type, use the menus, and check what is saved in the notes folder. The tests render the whole app in a headless session, find widgets through the accessibility tree, and work on real files in a temporary folder, without mocks.

The project already has the testing setup you chose when [scaffolding it](/tutorial/#check-your-setup): Vitest, `@gtkx/testing`, the `test` script and `vitest.config.ts`. [Testing](/guide/testing) covers the tools in full.

## A temporary notes folder

Replace `vitest.config.ts`:

<<< @/figures/tutorial/testing/vitest.config.ts [vitest.config.ts]

`env` runs the tests in the C locale with English messages, so the names they look for stay the same whatever the language of the machine.

Create `tests/setup.ts`:

<<< @/figures/tutorial/testing/tests/setup.ts [tests/setup.ts]

- `HOME` and `XDG_DATA_HOME` point into a temporary directory, so a note moved to the trash goes to a trash there instead of yours; see [Test data and settings](/guide/testing#test-data-and-settings).
- Before each test, `beforeEach` copies the fixtures into a new notes folder and gives them fixed modification times, so the list's newest-first order is known. It also resets every settings key and sets `folder` to the new notes folder.

The fixtures are two notes. Create `tests/fixtures/Groceries.md`:

<<< @/figures/tutorial/testing/tests/fixtures/Groceries.md [tests/fixtures/Groceries.md]

And `tests/fixtures/Reading list.md`:

<<< @/figures/tutorial/testing/tests/fixtures/Reading list.md [tests/fixtures/Reading list.md]

## Find widgets by role and name

Create `tests/notes.test.tsx` with the suite below.

::: details The complete `tests/notes.test.tsx`

<<< @/figures/tutorial/testing/tests/notes.test.tsx [tests/notes.test.tsx]

:::

The first test checks the order of the list:

```tsx
const noteRows = (): Promise<Gtk.Widget[]> =>
    screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);

describe("Notes", () => {
    it("lists the Markdown files in the folder, newest first", async () => {
        await render(<App />, { container: rootElement });

        const [first, second] = await noteRows();
        expect(first).toHaveAccessibleName("Reading list");
        expect(second).toHaveAccessibleName("Groceries");
    });
```

- `container: rootElement` renders `App` with its own window; see [Rendering a component](/guide/testing#rendering-a-component).
- Queries use the names that earlier chapters gave the rows, the editor and the search entry; an icon button takes its name from its tooltip, as in `{ name: "Note Menu" }`. See [Finding widgets](/guide/testing#finding-widgets).

## Check the notes folder

The tests read the notes folder to check what the app wrote, and write to it to act as another program would:

```tsx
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
```

The app saves 400 milliseconds after the last edit, so `waitFor` retries the assertion. `configure` at the top of the file lets every wait take ten seconds, for a busy disk. See [Interacting and waiting](/guide/testing#interacting-and-waiting).

## Change settings

A test that needs a setting other than its default writes it with `Gio.Settings` before rendering, as "opens the note a preview link points to" does to open notes in the preview.

A setting written while the app is open updates React state outside the `userEvent` helpers, so "switches to another folder with the window and Preferences open" writes the new folder inside `act`:

```tsx
await act(() => {
    Gio.Settings.new(schema.id).setString("folder", otherFolder);
});
```

## Type into the editor

"completes a link to another note after [[" tests the completion provider from [Complete Note Links](/tutorial/note-links). `userEvent.type(editor, "[[read")` opens the popup. The popup belongs to the editor, so `within(editor)` finds the proposal there and not in the sidebar, and `{Enter}` inserts the link.

## Test the stories

The preview's tests render the stories from [Develop the Preview in Storybook](/tutorial/storybook) instead of repeating their Markdown. Create `tests/preview.test.tsx`:

<<< @/figures/tutorial/testing/tests/preview.test.tsx [tests/preview.test.tsx]

`composeStories` turns each story into a component, and props override its arguments; see [Reuse stories in native tests](/guide/storybook#reuse-stories-in-native-tests).

## Run it

<span id="run-the-tests"></span>The tests run in a private headless session, which needs Sway and `dbus-daemon`. Install them as [Setup](/guide/testing#setup) shows, then run:

```bash
npm test
```

Both files pass:

```txt
 ✓ tests/preview.test.tsx (3 tests)
 ✓ tests/notes.test.tsx (40 tests)

 Test Files  2 passed (2)
      Tests  43 passed (43)
```

To run only the tests whose names contain "trash":

```bash
npx vitest run -t trash
```

Change `openNote("Groceries")` in "opens a note in the editor" to `openNote("Shopping")` and run the tests again. The query fails after ten seconds and lists each accessible role on screen with the names of its widgets, such as the list items Reading list and Groceries. Change it back afterwards.
