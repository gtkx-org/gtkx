import { it } from "vitest";
import { RELEASE_CASES, expectModelsReleased } from "./helpers/model-release.js";

it.each(RELEASE_CASES)("frees the models of %s once it unmounts", async (_name, shown, hidden) => {
    await expectModelsReleased(shown, hidden);
});
