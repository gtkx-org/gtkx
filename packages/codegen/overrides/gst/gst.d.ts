declare enum State {
    NULL = 1,
    READY = 2,
}

declare function version(): [number, number, number, number];
declare class DeviceMonitor {
    getDevices(): object[] | null;
    start(): boolean;
    stop(): void;
}

export { DeviceMonitor, State, version };
