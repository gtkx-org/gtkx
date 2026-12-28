import * as Pango from "@gtkx/gi/pango";
import { GtkTextBuffer, GtkTextTag, GtkTextView } from "@gtkx/jsx/gtk";

export function ShoppingList() {
    return (
        <GtkTextView
            editable={false}
            cursorVisible={false}
            leftMargin={12}
            rightMargin={12}
            topMargin={12}
            buffer={
                <GtkTextBuffer>
                    {"Call Ada\n"}
                    <GtkTextTag strikethrough>{"Buy brushes\n"}</GtkTextTag>
                    <GtkTextTag weight={Pango.Weight.BOLD}>
                        {"Buy paint"}
                    </GtkTextTag>
                </GtkTextBuffer>
            }
        />
    );
}
