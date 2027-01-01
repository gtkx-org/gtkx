import { keepFollowed, keepModelOwner, keepPagesOwner } from "../../gtk/overrides/pages.js";
import {
    ApplicationWindow,
    Leaflet,
    NavigationView,
    SidebarSection,
    Squeezer,
    TabView,
    ToggleGroup,
    ViewStack,
    Window,
} from "../adw.js";

for (const { prototype } of [Leaflet, Squeezer, ViewStack]) {
    keepModelOwner(prototype, "getPages", "pages", keepPagesOwner);
}

for (const { prototype } of [ApplicationWindow, Window]) {
    keepModelOwner(prototype, "getDialogs", "dialogs", keepFollowed);
}

keepModelOwner(NavigationView.prototype, "getNavigationStack", "navigation-stack", keepFollowed);
keepModelOwner(SidebarSection.prototype, "getItems", "items", keepFollowed);
keepModelOwner(TabView.prototype, "getPages", "pages", keepFollowed);
keepModelOwner(ToggleGroup.prototype, "getToggles", "toggles", keepFollowed);
