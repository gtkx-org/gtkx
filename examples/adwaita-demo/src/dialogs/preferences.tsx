import { useToast } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwActionRow,
    AdwBanner,
    AdwHeaderBar,
    AdwNavigationPage,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesRow,
    AdwShortcutLabel,
    AdwStatusPage,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GtkButton, GtkImage, GtkLabel } from "@gtkx/jsx/gtk";
import { useState } from "react";

const ToastRow = () => {
    const { show } = useToast();

    return (
        <AdwActionRow
            title="Show a Toast"
            suffix={
                <GtkButton label="Show" valign={Gtk.Align.CENTER} onClicked={() => show({ title: "Example Toast" })} />
            }
        />
    );
};

const PreferencesDialog = ({ onClose }: { onClose: () => void }) => {
    const [subpages, setSubpages] = useState<string[]>([]);
    const open = (title: string) => setSubpages((current) => [...current, title]);
    const close = (title: string) => setSubpages((current) => current.filter((other) => other !== title));

    return (
        <AdwPreferencesDialog contentHeight={1000} searchEnabled onClosed={onClose}>
            <AdwPreferencesPage
                title="L_ayout"
                useUnderline
                iconName="preferences-window-layout-symbolic"
                description="Preferences pages can have a description"
                banner={<AdwBanner title="Preferences pages can have a banner" revealed />}
            >
                <AdwPreferencesGroup
                    title="Pages"
                    description="Preferences are organized in pages, this example has the following pages:"
                >
                    <AdwActionRow title="L_ayout" useUnderline />
                    <AdwActionRow title="S_earch" useUnderline />
                </AdwPreferencesGroup>
                <AdwPreferencesGroup
                    title="Groups"
                    description="Preferences are grouped together, a group can have a title and a description. Descriptions will be wrapped if they are too long. This page has the following groups:"
                >
                    {["An Untitled Group", "Pages", "Groups", "Preferences"].map((title) => (
                        <AdwActionRow key={title} title={title} />
                    ))}
                </AdwPreferencesGroup>
                <AdwPreferencesGroup title="Preferences">
                    <AdwActionRow title="Preferences rows are appended to the list box" />
                    <GtkLabel
                        label="Other widgets are appended after the list box"
                        marginTop={12}
                        marginBottom={12}
                        xalign={0}
                        cssClasses={["dimmed"]}
                    />
                </AdwPreferencesGroup>
                <AdwPreferencesGroup title="Toasts">
                    <ToastRow />
                </AdwPreferencesGroup>
                <AdwPreferencesGroup title="Subpages" description="Preferences dialogs can have subpages">
                    <AdwActionRow
                        title="Open Subpage"
                        activatable
                        onActivated={() => open("Subpage")}
                        suffix={
                            <>
                                <GtkImage iconName="go-next-symbolic" />
                            </>
                        }
                    />
                    <AdwActionRow
                        title="Open Another Subpage"
                        activatable
                        onActivated={() => open("Another Subpage")}
                        suffix={
                            <>
                                <GtkImage iconName="go-next-symbolic" />
                            </>
                        }
                    />
                </AdwPreferencesGroup>
            </AdwPreferencesPage>
            <AdwPreferencesPage title="_Search" useUnderline iconName="preferences-window-search-symbolic">
                <AdwPreferencesGroup
                    title="Searching"
                    description="Preferences can be searched, do so using one of the following ways:"
                >
                    <AdwActionRow title="Activate the Search Button" />
                    <AdwPreferencesRow title="Ctrl + F">
                        <AdwShortcutLabel
                            accelerator="<Control>f"
                            marginTop={12}
                            marginBottom={12}
                            marginStart={12}
                            marginEnd={12}
                        />
                    </AdwPreferencesRow>
                    <AdwActionRow title="Directly Type Your Search" />
                </AdwPreferencesGroup>
            </AdwPreferencesPage>
            {subpages.includes("Subpage") && (
                <AdwNavigationPage title="Subpage" onPopped={() => close("Subpage")}>
                    <AdwToolbarView top={<AdwHeaderBar />}>
                        <AdwStatusPage title="This Is a Subpage">
                            <GtkButton
                                label="Open Another Subpage"
                                canShrink
                                halign={Gtk.Align.CENTER}
                                cssClasses={["pill"]}
                                onClicked={() => open("Another Subpage")}
                            />
                        </AdwStatusPage>
                    </AdwToolbarView>
                </AdwNavigationPage>
            )}
            {subpages.includes("Another Subpage") && (
                <AdwNavigationPage title="Another Subpage" onPopped={() => close("Another Subpage")}>
                    <AdwToolbarView top={<AdwHeaderBar />}>
                        <AdwStatusPage title="This Is Another Subpage" />
                    </AdwToolbarView>
                </AdwNavigationPage>
            )}
        </AdwPreferencesDialog>
    );
};

export { PreferencesDialog };
