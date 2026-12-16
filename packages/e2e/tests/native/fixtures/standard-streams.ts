const Gio = await import("@gtkx/gi/gio");

const child = Gio.Subprocess.new(["sh", "-c", "echo written by the child"], Gio.SubprocessFlags.NONE);
await child.waitAsync(null);
process.exitCode = child.getExitStatus();
