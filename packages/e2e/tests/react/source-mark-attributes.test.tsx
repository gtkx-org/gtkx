import type * as GtkSource from "@gtkx/gi/gtksource";
import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import { GtkSourceBuffer, GtkSourceMark, GtkSourceMarkAttributes, GtkSourceView } from "@gtkx/jsx/gtksource";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

type Shown = { icon: string | null; background: string | null; priority: number } | null;

const color = (spec: string): Gdk.RGBA => {
    const rgba = new Gdk.RGBA();
    rgba.parse(spec);

    return rgba;
};

describe("The mark attributes of a source view", () => {
    const view = createRef<GtkSource.View>();

    const editor = (markAttributes?: ReactNode) => (
        <GtkSourceView
            ref={view}
            showLineMarks
            markAttributes={markAttributes}
            buffer={
                <GtkSourceBuffer>
                    {"first\n"}
                    <GtkSourceMark category="breakpoint" />
                    second
                </GtkSourceBuffer>
            }
        />
    );

    const shownFor = (category: string): Shown => {
        const [attributes, priority] = view.current?.getMarkAttributes(category) ?? [null, 0];

        if (attributes === null) {
            return null;
        }

        const [hasBackground, background] = attributes.getBackground();

        return {
            icon: attributes.getIconName() || null,
            background: hasBackground ? background.toString() : null,
            priority,
        };
    };

    const RED = color("red").toString();
    const NOTHING: Shown = { icon: null, background: null, priority: 0 };

    it("sets the icon, color and priority of each category", async () => {
        await render(
            editor(
                <>
                    <GtkSourceMarkAttributes category="breakpoint" priority={2} iconName="media-record-symbolic" />
                    <GtkSourceMarkAttributes category="error" background={color("red")} />
                </>,
            ),
        );

        expect(shownFor("breakpoint")).toEqual({ icon: "media-record-symbolic", background: null, priority: 2 });
        expect(shownFor("error")).toEqual({ icon: null, background: RED, priority: 0 });
        expect(shownFor("warning")).toBeNull();
    });

    it("follows the props of the elements", async () => {
        const { rerender } = await render(
            editor(<GtkSourceMarkAttributes category="breakpoint" priority={2} iconName="media-record-symbolic" />),
        );

        await rerender(
            editor(
                <GtkSourceMarkAttributes category="breakpoint" priority={5} iconName="media-playback-stop-symbolic" />,
            ),
        );

        expect(shownFor("breakpoint")).toEqual({
            icon: "media-playback-stop-symbolic",
            background: null,
            priority: 5,
        });

        await rerender(editor(<GtkSourceMarkAttributes category="error" iconName="media-playback-stop-symbolic" />));
        expect(shownFor("breakpoint")).toEqual(NOTHING);
        expect(shownFor("error")).toEqual({ icon: "media-playback-stop-symbolic", background: null, priority: 0 });
    });

    it("shows nothing for a category whose element is removed", async () => {
        const { rerender } = await render(
            editor(<GtkSourceMarkAttributes category="breakpoint" priority={2} background={color("red")} />),
        );

        await rerender(editor());
        expect(shownFor("breakpoint")).toEqual(NOTHING);
        await rerender(editor(<GtkSourceMarkAttributes category="breakpoint" iconName="media-record-symbolic" />));
        expect(shownFor("breakpoint")).toEqual({ icon: "media-record-symbolic", background: null, priority: 0 });
    });

    it("uses the last element of a category, and the one before it once that is removed", async () => {
        const attributes = (icons: string[]) =>
            icons.map((icon) => <GtkSourceMarkAttributes key={icon} category="breakpoint" iconName={icon} />);

        const { rerender } = await render(editor(attributes(["first", "second"])));
        expect(shownFor("breakpoint")?.icon).toBe("second");
        await rerender(editor(attributes(["first"])));
        expect(shownFor("breakpoint")?.icon).toBe("first");
    });
});
