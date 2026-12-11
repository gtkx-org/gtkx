#include <glib.h>

/* A part that holds a pointer, so GTKX reads it where it lies rather than copying it. */
typedef struct {
    gint value;
    gpointer data;
} GtkxViewPart;

/* A table that embeds one part and points to another, which it does not declare const. */
typedef struct {
    gint kind;
    GtkxViewPart part;
    GtkxViewPart *link;
} GtkxViewTable;

static GtkxViewPart linked = { 3, NULL };

static const GtkxViewTable table = { 1, { 2, NULL }, &linked };

const GtkxViewTable *gtkx_view_table_get(void)
{
    return &table;
}

gint gtkx_view_linked_value(void)
{
    return linked.value;
}
