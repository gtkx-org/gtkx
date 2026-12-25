import * as Gtk from "@gtkx/gi/gtk";
import { AdwAvatar } from "@gtkx/jsx/adw";
import { GtkBox, GtkEventControllerMotion, GtkLabel } from "@gtkx/jsx/gtk";
import { createPortal, flushSync, rootElement } from "@gtkx/react";
import { useRef, useState } from "react";

export function MemberAvatar({ name, team }: { name: string; team: string }) {
    const [hasCard, setHasCard] = useState(false);
    const card = useRef<Gtk.Box>(null);

    return (
        <>
            <AdwAvatar
                size={48}
                text={name}
                showInitials
                hasTooltip
                onQueryTooltip={(_x, _y, _isKeyboard, tooltip) => {
                    flushSync(() => setHasCard(true));
                    tooltip.setCustom(card.current);
                    return true;
                }}
                controllers={
                    <GtkEventControllerMotion
                        onLeave={() => setHasCard(false)}
                    />
                }
            />
            {hasCard &&
                createPortal(
                    <GtkBox
                        ref={card}
                        spacing={12}
                        onUnmap={() => setHasCard(false)}
                    >
                        <AdwAvatar size={48} text={name} showInitials />
                        <GtkBox
                            orientation={Gtk.Orientation.VERTICAL}
                            valign={Gtk.Align.CENTER}
                        >
                            <GtkLabel
                                label={name}
                                xalign={0}
                                cssClasses={["heading"]}
                            />
                            <GtkLabel
                                label={team}
                                xalign={0}
                                cssClasses={["caption"]}
                            />
                        </GtkBox>
                    </GtkBox>,
                    rootElement,
                )}
        </>
    );
}
