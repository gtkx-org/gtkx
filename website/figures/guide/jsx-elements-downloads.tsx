import { existsSync } from "node:fs";
import { basename, join, parse } from "node:path";
import * as WebKit from "@gtkx/gi/webkit";
import { GtkProgressBar } from "@gtkx/jsx/gtk";
import { flushSync, useProperty, useSignal } from "@gtkx/react";
import { useState } from "react";

type DownloadProps = { download: WebKit.Download; folder: string };

const usedPaths = new Set<string>();

const freePath = (folder: string, fileName: string) => {
    const { name, ext } = parse(fileName);
    let path = join(folder, fileName);
    for (let copy = 1; existsSync(path) || usedPaths.has(path); copy += 1) {
        path = join(folder, `${name} (${copy})${ext}`);
    }
    usedPaths.add(path);
    return path;
};

const DownloadProgress = ({ download, folder }: DownloadProps) => {
    const progress = useProperty(download, "estimatedProgress");
    const [name, setName] = useState("");

    useSignal(download, "decide-destination", (suggestedName) => {
        const path = freePath(folder, suggestedName);
        setName(basename(path));
        download.setDestination(path);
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
