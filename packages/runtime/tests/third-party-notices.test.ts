import { readThirdPartyNotices } from "@gtkx/runtime";
import { expect, it } from "vitest";

it("finds no third-party notices in a test", () => {
    expect(readThirdPartyNotices()).toBeNull();
});
