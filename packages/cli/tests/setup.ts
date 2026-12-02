import { beforeEach, vi } from "vitest";

beforeEach(({ task }) => {
    vi.setConfig({ expect: { poll: { timeout: task.timeout } } });
});
