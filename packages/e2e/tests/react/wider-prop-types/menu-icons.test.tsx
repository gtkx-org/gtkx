import type { ReactElement } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
import { GtkPopoverMenu } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { beforeEach, describe, expect, it } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3WiderPropTypes: true;
    }
}

const menuRef = createRef<Gio.Menu>();
const changes: number[][] = [];

const cover = (color: number): Gio.Icon => {
    const pixels = new Uint8Array(16).fill(color);

    return Gio.BytesIcon.new(Gdk.MemoryTexture.new(2, 2, Gdk.MemoryFormat.R8G8B8A8, pixels, 8).saveToPngBytes());
};

const recordChanges = (): void => {
    menuRef.current?.on("items-changed", (...change) => {
        changes.push(change);
    });
};

const iconAt = (index: number, attribute: string): Gio.Icon | null => {
    const value = menuRef.current?.getItemAttributeValue(index, attribute, null) ?? null;

    return value === null ? null : Gio.Icon.deserialize(value);
};

const popover = (menu: ReactElement): ReactElement => <GtkPopoverMenu menuModel={menu} />;

describe("pictures in menu items under future.v3WiderPropTypes", () => {
    beforeEach(() => {
        changes.length = 0;
    });

    it.each([
        { prop: "icon", attribute: "icon", item: (icon: Gio.Icon) => <GMenuItem icon={icon} /> },
        { prop: "verbIcon", attribute: "verb-icon", item: (icon: Gio.Icon) => <GMenuItem verbIcon={icon} /> },
    ])("replace the entry when the one in its $prop changes", async ({ attribute, item }) => {
        const draw = (color: number) => popover(<GMenu ref={menuRef}>{item(cover(color))}</GMenu>);
        const { rerender } = await render(draw(0));
        recordChanges();
        await rerender(draw(0));
        expect(changes).toEqual([]);
        expect(iconAt(0, attribute)?.equal(cover(0))).toBe(true);
        await rerender(draw(255));
        expect(iconAt(0, attribute)?.equal(cover(255))).toBe(true);
    });

    it("tell the entries of an items array apart", async () => {
        const draw = (colors: number[]) =>
            popover(<GMenu ref={menuRef} items={colors.map((color) => ({ icon: cover(color) }))} />);

        const { rerender } = await render(draw([0, 128, 255]));
        recordChanges();
        await rerender(draw([128, 255]));
        expect(changes).toEqual([[0, 1, 0]]);
        expect(iconAt(0, "icon")?.equal(cover(128))).toBe(true);
    });
});
