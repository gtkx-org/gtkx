import { keepInstances, resolveFunction, resolveType } from "@gtkx/runtime/internal";

/* TODO: A directory list of GTK 4.22 stays part of its file queries until they finish. Empty a list that nothing
 * references any more, which stops it from following its folder, and keep it. Remove once GTKX requires a GTK release
 * that ends these queries with their list.
 * https://github.com/gtkx-org/gtkx/issues/4042
 */
keepInstances(
    resolveType("libgtk-4.so.1", "gtk_directory_list_get_type"),
    resolveFunction("libgtk-4.so.1", "gtk_directory_list_set_file"),
);
