import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { collectOutput, waitForMarker } from "./child-output.js";

const OWNER_FIXTURE = fileURLToPath(new URL("../fixtures/application-owner.ts", import.meta.url));
const TSX_LOADER = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;
const LAUNCH_FIXTURE = fileURLToPath(new URL("../fixtures/command-line-launch.ts", import.meta.url));
const OWNED_MARKER = "OWNER isPrimary=true";
const OWNED_SUBJECT = "the application owner";
const OWNED_TIMEOUT_MS = 20_000;
const owners: ChildProcess[] = [];

const startFixture = (fixture: string, applicationId: string): ChildProcess => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, fixture, applicationId], {
        stdio: ["ignore", "pipe", "pipe"],
    });

    owners.push(child);

    return child;
};

const startApplicationOwner = async (applicationId: string): Promise<void> => {
    const child = startFixture(OWNER_FIXTURE, applicationId);

    await waitForMarker({
        child,
        read: collectOutput(child),
        marker: OWNED_MARKER,
        subject: OWNED_SUBJECT,
        timeoutMs: OWNED_TIMEOUT_MS,
    });
};

const startWaitingLaunch = async (applicationId: string): Promise<ChildProcess> => {
    const running = startFixture(LAUNCH_FIXTURE, applicationId);
    const read = collectOutput(running);
    const wait = { child: running, read, subject: "the running instance", timeoutMs: OWNED_TIMEOUT_MS };
    await waitForMarker({ ...wait, marker: "HANDLING isRemote=false" });
    const launch = startFixture(LAUNCH_FIXTURE, applicationId);
    await waitForMarker({ ...wait, marker: "HANDLING isRemote=true" });

    return launch;
};

const stopApplicationOwners = (): void => {
    const running = [...owners];
    owners.length = 0;

    for (const child of running) {
        child.kill("SIGKILL");
    }
};

export { startApplicationOwner, startWaitingLaunch, stopApplicationOwners };
