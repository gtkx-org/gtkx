import { join } from "node:path";
import * as WebKit from "@gtkx/gi/webkit";
import { GtkProgressBar } from "@gtkx/jsx/gtk";
import { flushSync, useProperty, useSignal } from "@gtkx/react";
import { useState } from "react";

type DownloadProps = { download: WebKit.Download; folder: string };

const DownloadProgress = ({ download, folder }: DownloadProps) => {
    const progress = useProperty(download, "estimatedProgress");
    const [name, setName] = useState("");

    useSignal(download, "decide-destination", (suggestedName) => {
        setName(suggestedName);
        download.setDestination(join(folder, suggestedName));
        return true;
    });

    return <GtkProgressBar fraction={progress} text={name} showText />;
};

export function Downloads({ folder }: { folder: string }) {
    const [downloads, setDownloads] = useState<WebKit.Download[]>([]);

    useSignal(
        WebKit.NetworkSession.getDefault(),
        "download-started",
        (download) => {
            flushSync(() => setDownloads((current) => [...current, download]));
        },
    );

    return downloads.map((download, index) => (
        <DownloadProgress key={index} download={download} folder={folder} />
    ));
}
