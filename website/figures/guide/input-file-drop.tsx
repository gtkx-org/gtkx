import * as Gdk from "@gtkx/gi/gdk";
import type * as Gio from "@gtkx/gi/gio";
import { AdwStatusPage } from "@gtkx/jsx/adw";
import { GtkDropTarget } from "@gtkx/jsx/gtk";

export const DropArea = ({
    onOpenFiles,
}: {
    onOpenFiles: (files: Gio.File[]) => void;
}) => (
    <AdwStatusPage
        iconName="document-open-symbolic"
        title="Drop Files Here"
        controllers={
            <GtkDropTarget
                types={[Gdk.FileList]}
                actions={Gdk.DragAction.COPY}
                onDrop={(dropped) => {
                    if (!(dropped instanceof Gdk.FileList)) return false;
                    onOpenFiles(dropped.getFiles());
                    return true;
                }}
            />
        }
    />
);
