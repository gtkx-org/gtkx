import type * as Adw from "@gtkx/gi/adw";
import {
    AdwApplicationWindow,
    AdwBin,
    AdwHeaderBar,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkEntry, GtkMenuButton } from "@gtkx/jsx/gtk";
import { createPortal, quit } from "@gtkx/react";
import { useState } from "react";

function OpenDocument({ title, page }: { title: string; page: Adw.Bin }) {
    const [text, setText] = useState(title);

    return (
        <>
            <GSimpleActionGroup
                prefix="document"
                actions={
                    <GSimpleAction
                        name="revert"
                        enabled={text !== title}
                        onActivate={() => setText(title)}
                    />
                }
            />
            {createPortal(
                <GtkEntry
                    text={text}
                    onChanged={(entry) => setText(entry.getText())}
                />,
                page,
            )}
        </>
    );
}

export function DocumentWindow({ title }: { title: string }) {
    const [page, setPage] = useState<Adw.Bin | null>(null);

    return (
        <AdwApplicationWindow
            title={title}
            onCloseRequest={quit}
            actionGroups={
                page && <OpenDocument key={title} title={title} page={page} />
            }
        >
            <AdwToolbarView
                top={
                    <AdwHeaderBar
                        end={
                            <GtkMenuButton
                                iconName="open-menu-symbolic"
                                tooltipText="Main Menu"
                                menuModel={
                                    <GMenu
                                        items={[
                                            {
                                                label: "Revert",
                                                action: "document.revert",
                                            },
                                        ]}
                                    />
                                }
                            />
                        }
                    />
                }
            >
                <AdwBin ref={setPage} />
            </AdwToolbarView>
        </AdwApplicationWindow>
    );
}
