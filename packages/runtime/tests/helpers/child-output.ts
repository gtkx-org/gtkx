import type { ChildProcess } from "node:child_process";

type MarkerWait = {
    child: ChildProcess;
    read: () => string;
    marker: string;
    subject: string;
};

const collectOutput = (child: ChildProcess): (() => string) => {
    let buffer = "";

    const append = (chunk: Buffer): void => {
        buffer += chunk.toString();
    };

    child.stdout?.on("data", append);
    child.stderr?.on("data", append);

    return () => buffer;
};

const waitForMarker = ({ child, read, marker, subject }: MarkerWait): Promise<void> =>
    new Promise<void>((resolve, reject) => {
        child.stdout?.on("data", () => {
            if (read().includes(marker)) {
                resolve();
            }
        });

        child.once("exit", () => {
            reject(new Error(`${subject} exited before it printed "${marker}":\n${read()}`));
        });
    });

export { collectOutput, waitForMarker };
