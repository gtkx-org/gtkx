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

declare class Toc {
    appendEntry(entry: TocEntry): void;
    getEntries(): TocEntry[];
}

declare class TocEntry {
    appendSubEntry(subentry: TocEntry): void;
    getParent(): TocEntry | null;
    getSubEntries(): TocEntry[];
}

export { DeviceMonitor, State, Toc, TocEntry, version };
