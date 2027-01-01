import type { Annotations, BeforeEach } from "./types.js";

const deferCleanups = <TArgs extends object>(
    beforeEach: Annotations<TArgs>["beforeEach"] = [],
    cleanups: AsyncDisposableStack,
): BeforeEach<TArgs>[] =>
    [beforeEach].flat().map((prepare) => async (context) => {
        const cleanup = await prepare(context);

        if (cleanup) {
            cleanups.defer(async () => {
                await cleanup();
            });
        }
    });

export { deferCleanups };
