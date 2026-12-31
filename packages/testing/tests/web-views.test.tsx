import * as WebKit from "@gtkx/gi/webkit";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { render, screen, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

const renderWebView = async (title: string) => {
    await render(<WebKitWebView name={title} hexpand vexpand />);
    const view = screen.getByName(title);

    if (!(view instanceof WebKit.WebView)) {
        throw new TypeError("Expected a web view");
    }

    view.loadHtml(`<title>${title}</title>`, null);
    await waitFor(() => expect(view.getTitle()).toBe(title), { timeout: 20_000 });
    const innerWidth = await view.evaluateJavascript("innerWidth", -1, null, null);

    return { view, innerWidth: innerWidth.toInt32() };
};

describe("web views on the headless display", () => {
    it.each(["first", "second"])(
        "gives the page of the %s web view the size of its widget",
        async (title) => {
            const { view, innerWidth } = await renderWebView(title);
            expect(innerWidth).toBe(view.getWidth());
            expect(view.getZoomLevel()).toBe(1);
        },
        40_000,
    );
});
