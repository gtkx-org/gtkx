import { TEST_NOTIFICATIONS_SERVICE } from "@gtkx/utils";
import { type InterfaceDescriptor, type MessageBus, type ReplyError, sessionBus } from "@homebridge/dbus-native";
import packageManifest from "../package.json" with { type: "json" };

type ShownNotification = { summary: string; body: string; actions: string[] };

type Startup = {
    isPending: () => boolean;
    succeed: () => boolean;
    fail: (error: Error) => boolean;
};

const NOTIFICATIONS_NAME = "org.freedesktop.Notifications";
const NOTIFICATIONS_PATH = "/org/freedesktop/Notifications";
const NAME_TIMEOUT_MS = 15_000;
const DBUS_NAME_FLAG_ALLOW_REPLACEMENT = 0x1;
const CLOSED_BY_USER = 2;
const CLOSED_BY_CALL = 3;

const DESCRIPTOR: InterfaceDescriptor = {
    name: NOTIFICATIONS_NAME,
    methods: {
        Notify: [
            "susssasa{sv}i",
            "u",
            ["app_name", "replaces_id", "app_icon", "summary", "body", "actions", "hints", "expire_timeout"],
            ["id"],
        ],
        CloseNotification: ["u", "", ["id"], []],
        GetCapabilities: ["", "as", [], ["capabilities"]],
        GetServerInformation: ["", "ssss", [], ["name", "vendor", "version", "spec_version"]],
    },
    signals: {
        NotificationClosed: ["uu", "id", "reason"],
        ActionInvoked: ["us", "id", "action_key"],
    },
};

const TEST_DESCRIPTOR: InterfaceDescriptor = {
    name: TEST_NOTIFICATIONS_SERVICE.interface,
    methods: {
        GetNotifications: ["", "a(ussas)", [], ["notifications"]],
        InvokeAction: ["us", "", ["id", "action_key"], []],
        Dismiss: ["u", "", ["id"], []],
        DismissAll: ["", "", [], []],
    },
};

const toError = (cause: ReplyError): Error => {
    if (cause instanceof Error) {
        return cause;
    }

    const name = cause.name ?? "Error";

    return new Error(cause.message === undefined || cause.message === "" ? name : `${name}: ${cause.message}`);
};

const createStartup = (resolve: () => void, reject: (error: Error) => void): Startup => {
    let isPending = true;

    const settle = (complete: () => void): boolean => {
        if (!isPending) {
            return false;
        }

        isPending = false;
        clearTimeout(timer);
        complete();

        return true;
    };

    const fail = (error: Error): boolean =>
        settle(() => {
            reject(error);
        });

    const timer = setTimeout(() => {
        fail(
            new Error(
                `The notifications service did not acquire ${NOTIFICATIONS_NAME} and ${TEST_NOTIFICATIONS_SERVICE.name} within ${String(NAME_TIMEOUT_MS)}ms`,
            ),
        );
    }, NAME_TIMEOUT_MS);

    return { isPending: () => isPending, succeed: () => settle(resolve), fail };
};

const watchConnection = (
    { connection }: MessageBus,
    busAddress: string,
    startup: Startup,
    onFailure: (cause: ReplyError) => void,
): void => {
    connection.on("error", (cause: ReplyError) => {
        if (!startup.isPending() || !connection.stream.destroyed) {
            onFailure(cause);
        }
    });

    connection.on("end", () => {
        if (!startup.isPending()) {
            onFailure(new Error(`the D-Bus session bus closed the connection to ${busAddress}`));
        }
    });
};

const requestNames = (bus: MessageBus, startup: Startup, onFailure: (cause: ReplyError) => void): void => {
    bus.requestName(NOTIFICATIONS_NAME, DBUS_NAME_FLAG_ALLOW_REPLACEMENT, (error) => {
        if (error) {
            onFailure(error);
        }
    });

    bus.requestName(TEST_NOTIFICATIONS_SERVICE.name, 0, (error) => {
        if (error) {
            onFailure(error);
        } else {
            startup.succeed();
        }
    });
};

const startNotificationService = async (
    busAddress: string,
    closedReason: () => Promise<Error>,
): Promise<() => void> => {
    const bus = sessionBus({ busAddress });
    const service = new NotificationService();
    bus.exportInterface(service, NOTIFICATIONS_PATH, DESCRIPTOR);
    bus.exportInterface(service, TEST_NOTIFICATIONS_SERVICE.path, TEST_DESCRIPTOR);
    let isReporting = true;

    await new Promise<void>((resolve, reject) => {
        const startup = createStartup(resolve, reject);

        const onFailure = (cause: ReplyError): void => {
            const error = toError(cause);

            if (!startup.fail(error) && isReporting) {
                process.stderr.write(`[gtkx] the D-Bus session bus connection failed: ${error.message}\n`);
            }
        };

        watchConnection(bus, busAddress, startup, onFailure);

        bus.connection.stream.once("close", () => {
            if (startup.isPending()) {
                void closedReason().then(startup.fail);
            }
        });

        requestNames(bus, startup, onFailure);
    });

    bus.connection.stream.unref();

    return () => {
        isReporting = false;
        bus.connection.stream.destroy();
    };
};

class NotificationService extends EventTarget {
    private lastId = 0;
    private readonly shown: Map<number, ShownNotification> = new Map();

    CloseNotification(id: number): Error | undefined {
        return this.close(id, CLOSED_BY_CALL);
    }

    Dismiss(id: number): Error | undefined {
        return this.close(id, CLOSED_BY_USER);
    }

    DismissAll(): void {
        for (const id of this.shown.keys()) {
            this.close(id, CLOSED_BY_USER);
        }
    }

    emit(name: string, ...args: unknown[]): boolean {
        return this.dispatchEvent(new CustomEvent(name, { detail: args }));
    }

    GetCapabilities(): string[] {
        return ["actions", "body"];
    }

    GetNotifications(): [number, string, string, string[]][] {
        return [...this.shown].map(([id, { summary, body, actions }]) => [id, summary, body, actions]);
    }

    GetServerInformation(): string[] {
        return ["GTKX Test Notifications", "GTKX", packageManifest.version, "1.3"];
    }

    InvokeAction(id: number, actionKey: string): Error | undefined {
        if (!this.shown.has(id)) {
            return new Error("Unknown notification");
        }

        this.emit("ActionInvoked", id, actionKey);

        return this.close(id, CLOSED_BY_USER);
    }

    Notify(
        _appName: string,
        replacesId: number,
        _appIcon: string,
        summary: string,
        body: string,
        actions: string[],
    ): number {
        const id = replacesId === 0 ? this.lastId + 1 : replacesId;
        this.lastId = Math.max(this.lastId, id);
        this.shown.set(id, { summary, body, actions });

        return id;
    }

    private close(id: number, reason: number): Error | undefined {
        if (!this.shown.delete(id)) {
            return new Error("Unknown notification");
        }

        this.emit("NotificationClosed", id, reason);

        return undefined;
    }
}

export { startNotificationService };
