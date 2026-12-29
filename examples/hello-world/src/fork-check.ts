import { fork } from "node:child_process";

const child = fork(new URL("./fork-child.ts", import.meta.url));

child.once("message", (name) => process.stdout.write(`${JSON.stringify(name)}\n`));
