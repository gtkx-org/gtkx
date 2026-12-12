#include <glib.h>

/* A part that holds a pointer, so GTKX reads it where it lies rather than copying it. */
typedef struct {
    gint value;
    gpointer data;
} GtkxViewPart;

/* A table that embeds one part, points to another, which it does not declare const, and points
 * to an array of counts. */
typedef struct {
    gint kind;
    GtkxViewPart part;
    GtkxViewPart *link;
    gint *counts;
    gint n_counts;
} GtkxViewTable;

static GtkxViewPart linked = { 3, NULL };

static gint counts[] = { 5, 6 };

static GtkxViewTable table = { 1, { 2, NULL }, &linked, counts, G_N_ELEMENTS (counts) };

static gint released;

const GtkxViewTable *gtkx_view_table_get(void)
{
    return &table;
}

gint gtkx_view_kind(void)
{
    return table.kind;
}

gint gtkx_view_part_value(void)
{
    return table.part.value;
}

gint gtkx_view_linked_value(void)
{
    return linked.value;
}

gint gtkx_view_count(gint index)
{
    return counts[index];
}

static gint filled_counts[2];

/* Points a table the caller allocates to an array of counts. */
void gtkx_view_table_fill(GtkxViewTable *filled)
{
    filled->counts = filled_counts;
    filled->n_counts = G_N_ELEMENTS (filled_counts);
}

gint gtkx_view_filled_count(gint index)
{
    return filled_counts[index];
}

/* Takes a part without const and changes it. */
void gtkx_view_part_bump(GtkxViewPart *part)
{
    part->value++;
}

/* Takes a NULL-terminated array of parts without const and changes each. */
void gtkx_view_parts_bump(GtkxViewPart **parts)
{
    for (; *parts != NULL; parts++)
        (*parts)->value++;
}

/* Takes a part as const and only reads it. */
gint gtkx_view_part_read(const GtkxViewPart *part)
{
    return part->value;
}

/* Ends a part, as an unmap ends a mapping. */
void gtkx_view_part_release(GtkxViewPart *part)
{
    part->value = 0;
    released++;
}

gint gtkx_view_released(void)
{
    return released;
}
