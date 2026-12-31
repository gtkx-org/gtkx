import * as Gio from "@gtkx/gi/gio";

const pending: Gio.ApplicationCommandLine[] = [];

const application = new Gio.Application({
    applicationId: process.argv[2] ?? "",
    flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE,
});

application.on("command-line", (commandLine) => {
    pending.push(commandLine);
    process.stdout.write(`HANDLING isRemote=${String(commandLine.getIsRemote())}\n`);

    return 0;
});

application.hold();
await application.runAsync(["launch"]);
