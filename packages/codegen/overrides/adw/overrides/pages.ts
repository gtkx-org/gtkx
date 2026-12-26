import { keepPagesOwner } from "../../gtk/overrides/pages.js";
import { Leaflet, Squeezer, ViewStack } from "../adw.js";

/* These widgets expect each pages model they return to be finalized before the widget itself, as GtkStack does. */
for (const { prototype } of [Leaflet, Squeezer, ViewStack]) {
    keepPagesOwner(prototype);
}
