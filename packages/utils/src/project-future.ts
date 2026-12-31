import { nearestProjects } from "./project-libraries.ts";

type RuntimeFlag = (typeof RUNTIME_FLAGS)[number];
type RuntimeFuture = Record<RuntimeFlag, boolean>;

const RUNTIME_FLAGS = ["v3CollectWrappers", "v3ClosedReplyDescriptors", "v3InvalidTextErrors"] as const;

const BINDINGS_FUTURE_RE: RegExp = /[/\\]\.gtkx[/\\](?:.*[/\\])?gi[/\\]future\.js$/;

const createRuntimeFuture = (isOn: (flag: RuntimeFlag) => boolean): RuntimeFuture => ({
    v3CollectWrappers: isOn("v3CollectWrappers"),
    v3ClosedReplyDescriptors: isOn("v3ClosedReplyDescriptors"),
    v3InvalidTextErrors: isOn("v3InvalidTextErrors"),
});

const readProjectFuture = (record: URL, directory: string = process.cwd()): RuntimeFuture => {
    const projects = nearestProjects<RuntimeFuture>(record, directory);

    return createRuntimeFuture((flag) => projects.every((future) => future[flag]));
};

export { BINDINGS_FUTURE_RE, createRuntimeFuture, readProjectFuture, RUNTIME_FLAGS, type RuntimeFuture };
