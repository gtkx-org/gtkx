import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { useTranslation } from "@gtkx/i18n";
import { GtkScrolledWindow } from "@gtkx/jsx/gtk";
import {
    GtkSourceBuffer,
    GtkSourceCompletion,
    GtkSourceView,
} from "@gtkx/jsx/gtksource";
import { useProperty } from "@gtkx/react";
import { useEffect, useRef, useState } from "react";
import { NoteLinkProvider } from "../../../note-links/src/editor/note-link-provider.js";

const markdown = GtkSource.LanguageManager.getDefault().getLanguage("markdown");

const useLinkCompletion = (
    completion: GtkSource.Completion | null,
    linkTargets: readonly string[],
): void => {
    const names = useRef(linkTargets);

    useEffect(() => {
        names.current = linkTargets;
    }, [linkTargets]);

    useEffect(() => {
        if (completion === null) {
            return;
        }
        const provider = new NoteLinkProvider();
        provider.noteNames = () => names.current;
        completion.addProvider(provider);

        return () => completion.removeProvider(provider);
    }, [completion]);
};

type NoteEditorProps = {
    text: string;
    linkTargets: readonly string[];
    onChange: (text: string) => void;
};

export const NoteEditor = ({
    text,
    linkTargets,
    onChange,
}: NoteEditorProps) => {
    const { t } = useTranslation();
    const isDark = useProperty(Adw.StyleManager.getDefault(), "dark");
    const styleScheme = GtkSource.StyleSchemeManager.getDefault().getScheme(
        isDark ? "Adwaita-dark" : "Adwaita",
    );
    const [completion, setCompletion] = useState<GtkSource.Completion | null>(
        null,
    );
    useLinkCompletion(completion, linkTargets);

    return (
        <GtkScrolledWindow vexpand hscrollbarPolicy={Gtk.PolicyType.NEVER}>
            <GtkSourceView
                accessibleLabel={t("Note text")}
                wrapMode={Gtk.WrapMode.WORD_CHAR}
                topMargin={18}
                bottomMargin={18}
                leftMargin={18}
                rightMargin={18}
                completion={
                    <GtkSourceCompletion ref={setCompletion} selectOnShow />
                }
                buffer={
                    <GtkSourceBuffer
                        text={text}
                        language={markdown}
                        styleScheme={styleScheme}
                        onChanged={(buffer) => {
                            onChange(
                                buffer.getText(
                                    buffer.getStartIter(),
                                    buffer.getEndIter(),
                                    false,
                                ),
                            );
                        }}
                    />
                }
            />
        </GtkScrolledWindow>
    );
};
