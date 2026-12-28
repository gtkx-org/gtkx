import { t } from "@gtkx/runtime/internal";
import { expect, test } from "vitest";

test("the mandatory leak check rejects an unowned native allocation", () => {
    const duplicateWithoutOwnership = t.bind("libc.so.6", "strdup", [t.string()], t.string("borrowed"));
    expect(duplicateWithoutOwnership("gtkx-leak-check-canary")).toBe("gtkx-leak-check-canary");
});
