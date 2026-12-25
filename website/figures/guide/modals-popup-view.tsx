import type * as WebKit from "@gtkx/gi/webkit";
import { AdwWindow } from "@gtkx/jsx/adw";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { flushSync } from "@gtkx/react";
import { type Ref, useRef, useState } from "react";

export function Browser({ ref }: { ref: Ref<WebKit.WebView> }) {
    const [opener, setOpener] = useState<WebKit.WebView | null>(null);
    const [isReady, setIsReady] = useState(false);
    const popup = useRef<WebKit.WebView>(null);

    const closePopup = () => {
        setOpener(null);
        setIsReady(false);
        return true;
    };

    return (
        <>
            <WebKitWebView
                ref={ref}
                vexpand
                onCreate={(_action, view) => {
                    if (opener) return undefined;
                    flushSync(() => setOpener(view));
                    return popup.current ?? undefined;
                }}
            />
            {opener && (
                <AdwWindow visible={isReady} onCloseRequest={closePopup}>
                    <WebKitWebView
                        ref={popup}
                        relatedView={opener}
                        onReadyToShow={() => setIsReady(true)}
                        onClose={closePopup}
                    />
                </AdwWindow>
            )}
        </>
    );
}
