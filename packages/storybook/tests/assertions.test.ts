import { composeStories } from "@gtkx/storybook";
import { expect, it } from "vitest";

it.fails("fails a test that makes fewer assertions than it expects", () => {
    expect.assertions(2);
    expect(composeStories).toBeTypeOf("function");
});
