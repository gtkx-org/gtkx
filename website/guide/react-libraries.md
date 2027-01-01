---
title: "React Libraries"
description: "Connect React libraries that expect a browser, such as TanStack Query, to a GTKX app."
---

# React Libraries

Hooks and libraries that work without a particular renderer also work in a GTKX app. Some of them read browser globals such as `window` and `localStorage`, which Node lacks, and change their behavior without an error. Connect these libraries to GTK and GIO.

## TanStack Query

[TanStack Query](https://tanstack.com/query/latest) learns about window focus and the network from the browser's `window`, which a GTKX app does not have. Connect it to GTK and GIO where you create the client:

```tsx [src/query-provider.tsx]
import * as Gio from "@gtkx/gi/gio";
import {
    environmentManager,
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";

environmentManager.setIsServer(() => false);

onlineManager.setEventListener((setOnline) => {
    const monitor = Gio.NetworkMonitor.getDefault();
    setOnline(monitor.getNetworkAvailable());
    monitor.on("network-changed", setOnline);

    return () => monitor.off("network-changed", setOnline);
});

const queryClient = new QueryClient();

const ClearOnUnmount = () => {
    useEffect(() => () => queryClient.clear(), []);

    return null;
};

export const QueryProvider = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
        <ClearOnUnmount />
        {children}
    </QueryClientProvider>
);
```

- Without `setIsServer`, TanStack Query acts as on a server: by default it retries no failed query, and it ignores `refetchInterval`.
- `onlineManager` pauses queries and mutations while the network is down, and resumes them when it returns.
- `queryClient.clear()` cancels the timers of the queries that no component uses any more. Otherwise, they keep the process running after the last window closes, for five minutes by default.
- `ClearOnUnmount` must be inside the provider. TanStack's `PersistQueryClientProvider`, if you use it in place of `QueryClientProvider`, then stops saving before the client is cleared. An effect in `QueryProvider` itself would clear the client first, and an empty cache would be saved over the persisted one.

Then refetch stale queries when a window becomes active:

```tsx [src/app.tsx]
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { quit } from "@gtkx/react";
import { focusManager } from "@tanstack/react-query";
import { Board } from "./board.js";
import { QueryProvider } from "./query-provider.js";

export const App = () => (
    <QueryProvider>
        <AdwApplication>
            <AdwApplicationWindow
                title="Board"
                onNotifyIsActive={(isActive) => {
                    if (isActive) focusManager.onFocus();
                }}
                onCloseRequest={quit}
            >
                <Board />
            </AdwApplicationWindow>
        </AdwApplication>
    </QueryProvider>
);
```

## Zustand

[Zustand's `persist` middleware](https://zustand.docs.pmnd.rs/reference/integrations/persisting-store-data) saves a store to `localStorage` by default. Without it, the state stays in memory and is lost when the app quits. Pass a `storage` of your own, such as a file in `GLib.getUserDataDir()`.
