import type { NativeInstance } from "@gtkx/runtime";
import { Variant } from "@gtkx/gi/glib";
import {
    BusType,
    DBusConnection,
    DBusMessage,
    DBusObjectManagerClient,
    DBusProxy,
    DBusSendMessageFlags,
    dbusIsInterfaceName,
    dbusIsMemberName,
    dbusIsName,
} from "../gio.js";

/* GDBus checks these arguments with g_return_if_fail() and returns without calling back when one fails, so the
 * promise of the call would never settle. Each entry runs the same checks first and rejects instead, or throws when it
 * is given a callback.
 */

const OBJECT_MANAGER_CALLBACK_INDEX = 6;

const connectionMethods: {
    getUniqueName: DBusConnection["getUniqueName"];
    call: DBusConnection["call"];
    callWithUnixFdList: DBusConnection["callWithUnixFdList"];
    sendMessageWithReply: DBusConnection["sendMessageWithReply"];
} = DBusConnection.prototype;
const proxyMethods: { call: DBusProxy["call"]; callWithUnixFdList: DBusProxy["callWithUnixFdList"] } =
    DBusProxy.prototype;
const messageMethods: { getLocked: DBusMessage["getLocked"] } = DBusMessage.prototype;
const { getUniqueName } = connectionMethods;
const { getLocked } = messageMethods;

const checkArgument = (isValid: boolean, description: string): void => {
    if (!isValid) {
        throw new TypeError(description);
    }
};

const checkBusType = (busType: BusType): void => {
    checkArgument(busType !== BusType.NONE, "Gio.BusType.NONE names no message bus");
};

const checkBusName = (name: string | null): void => {
    checkArgument(name === null || dbusIsName(name), `"${name}" is not a valid D-Bus name`);
};

const checkOwnerName = (connection: NativeInstance<DBusConnection>, name: string | null): void => {
    checkArgument(
        name !== null || getUniqueName.call(connection) === null,
        "A message bus connection needs a bus name",
    );
    checkBusName(name);
};

const checkObjectPath = (objectPath: string): void => {
    checkArgument(Variant.isObjectPath(objectPath), `"${objectPath}" is not a valid D-Bus object path`);
};

const checkInterfaceName = (interfaceName: string): void => {
    checkArgument(dbusIsInterfaceName(interfaceName), `"${interfaceName}" is not a valid D-Bus interface name`);
};

const checkMethodName = (methodName: string): void => {
    checkArgument(dbusIsMemberName(methodName), `"${methodName}" is not a valid D-Bus method name`);
};

const checkParameters = (parameters: Variant | null): void => {
    checkArgument(parameters?.getType().isTuple() ?? true, "The parameters of a D-Bus call must be a tuple");
};

const checkTimeout = (timeoutMsec: number): void => {
    checkArgument(timeoutMsec >= -1, `${timeoutMsec} is not a valid D-Bus timeout`);
};

const checkBefore = <Call extends (...args: never[]) => unknown>(
    call: Call,
    check: (...args: Parameters<Call>) => void,
    callbackIndex?: number,
): Call =>
    new Proxy(call, {
        apply(target, thisArg: unknown, args: Parameters<Call>): unknown {
            const run = (): unknown => {
                check(...args);

                return Reflect.apply(target, thisArg, args);
            };

            return callbackIndex !== undefined && args[callbackIndex] !== undefined ? run() : Promise.try(run);
        },
    });

DBusProxy.new = checkBefore(DBusProxy.new, (connection, _flags, _info, name, objectPath, interfaceName) => {
    checkOwnerName(connection, name);
    checkObjectPath(objectPath);
    checkInterfaceName(interfaceName);
});
DBusProxy.newForBus = checkBefore(DBusProxy.newForBus, (busType, _flags, _info, name, objectPath, interfaceName) => {
    checkBusType(busType);
    checkBusName(name);
    checkObjectPath(objectPath);
    checkInterfaceName(interfaceName);
});
DBusObjectManagerClient.new = checkBefore(
    DBusObjectManagerClient.new,
    (connection, _flags, name, objectPath) => {
        checkOwnerName(connection, name);
        checkObjectPath(objectPath);
    },
    OBJECT_MANAGER_CALLBACK_INDEX,
);
DBusObjectManagerClient.newForBus = checkBefore(
    DBusObjectManagerClient.newForBus,
    (busType, _flags, name, objectPath) => {
        checkBusType(busType);
        checkBusName(name);
        checkObjectPath(objectPath);
    },
    OBJECT_MANAGER_CALLBACK_INDEX,
);

const checkConnectionCall = (
    busName: string | null,
    objectPath: string,
    interfaceName: string,
    methodName: string,
    parameters: Variant | null,
    _replyType: unknown,
    _flags: unknown,
    timeoutMsec: number,
): void => {
    checkBusName(busName);
    checkObjectPath(objectPath);
    checkInterfaceName(interfaceName);
    checkMethodName(methodName);
    checkParameters(parameters);
    checkTimeout(timeoutMsec);
};

DBusConnection.prototype.call = checkBefore(connectionMethods.call, checkConnectionCall);
DBusConnection.prototype.callWithUnixFdList = checkBefore(connectionMethods.callWithUnixFdList, checkConnectionCall);
DBusConnection.prototype.sendMessageWithReply = checkBefore(
    connectionMethods.sendMessageWithReply,
    (message, flags, timeoutMsec) => {
        checkArgument(
            (flags & DBusSendMessageFlags.PRESERVE_SERIAL) !== 0 || !getLocked.call(message),
            "A locked D-Bus message needs Gio.DBusSendMessageFlags.PRESERVE_SERIAL",
        );
        checkTimeout(timeoutMsec);
    },
);

const checkProxyCall = (methodName: string, parameters: Variant | null, _flags: unknown, timeoutMsec: number): void => {
    checkArgument(
        dbusIsMemberName(methodName) || dbusIsInterfaceName(methodName),
        `"${methodName}" is not a valid D-Bus method name`,
    );
    checkParameters(parameters);
    checkTimeout(timeoutMsec);
};

DBusProxy.prototype.call = checkBefore(proxyMethods.call, checkProxyCall);
DBusProxy.prototype.callWithUnixFdList = checkBefore(proxyMethods.callWithUnixFdList, checkProxyCall);
