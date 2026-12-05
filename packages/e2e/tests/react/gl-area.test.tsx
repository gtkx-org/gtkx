import { GtkGLArea } from "@gtkx/jsx/gtk";
import { render, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

describe("a GL area rendered from React", () => {
    it.each([true, false])("renders with a new render handler when autoRender is %s", async (autoRender) => {
        const renders: string[] = [];
        const area = (handler: string) => (
            <GtkGLArea
                vexpand
                autoRender={autoRender}
                onRender={() => {
                    renders.push(handler);

                    return true;
                }}
            />
        );

        const { rerender } = await render(area("first"));
        await waitFor(() => {
            expect(renders).toContain("first");
        });
        await rerender(area("second"));

        await waitFor(() => {
            expect(renders).toContain("second");
        });
    });
});
