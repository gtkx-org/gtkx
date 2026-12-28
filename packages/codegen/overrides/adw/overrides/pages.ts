import { keepPagesOwner } from "../../gtk/overrides/pages.js";
import { Leaflet, Squeezer, ViewStack } from "../adw.js";

for (const { prototype } of [Leaflet, Squeezer, ViewStack]) {
    keepPagesOwner(prototype);
}
