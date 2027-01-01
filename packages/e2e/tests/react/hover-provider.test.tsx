import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { GtkSourceView } from "@gtkx/jsx/gtksource";
import { registerClass } from "@gtkx/runtime";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";

const answered = vi.fn();

class EmptyProviderBase extends GObject.Object implements GtkSource.HoverProviderImpl {
    vfuncPopulate(): boolean {
        answered();

        return false;
    }
}

class EmptyAsyncProviderBase extends GObject.Object implements GtkSource.HoverProviderImpl {
    vfuncPopulateAsync(
        _context: GtkSource.HoverContext,
        _display: GtkSource.HoverDisplay,
        cancellable: Gio.Cancellable | null,
        callback: Gio.AsyncReadyCallback | null,
    ): void {
        Gio.Task.new(this, cancellable, callback).returnBoolean(true);
    }

    vfuncPopulateFinish(): boolean {
        answered();

        return false;
    }
}

class WordProviderBase extends GObject.Object implements GtkSource.HoverProviderImpl {
    vfuncPopulate(_context: GtkSource.HoverContext, display: GtkSource.HoverDisplay): boolean {
        display.append(new Gtk.Label({ label: "A word" }));

        return true;
    }
}

const EmptyProvider = registerClass(EmptyProviderBase, {
    typeName: "GtkxE2eEmptyHover",
    implements: [GtkSource.HoverProvider],
});

const EmptyAsyncProvider = registerClass(EmptyAsyncProviderBase, {
    typeName: "GtkxE2eEmptyAsyncHover",
    implements: [GtkSource.HoverProvider],
});

const WordProvider = registerClass(WordProviderBase, {
    typeName: "GtkxE2eWordHover",
    implements: [GtkSource.HoverProvider],
});

describe("a hover provider that has nothing to show", () => {
    it.each([
        ["at once", EmptyProvider],
        ["later", EmptyAsyncProvider],
    ])("leaves the popup to the other providers when it answers %s", async (_when, Provider) => {
        answered.mockClear();

        const addProviders = (view: GtkSource.View | null): void => {
            view?.getHover().addProvider(new Provider());
            view?.getHover().addProvider(new WordProvider());
        };

        await render(
            <GtkSourceView
                ref={addProviders}
                buffer={new GtkSource.Buffer({ text: "word word word" })}
                widthRequest={300}
            />,
        );

        await userEvent.hover(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX), { x: 40, y: 8 });
        await expect(screen.findByText("A word")).resolves.toBeInstanceOf(Gtk.Label);
        expect(answered).toHaveBeenCalledOnce();
    });
});
