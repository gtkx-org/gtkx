#include <glib.h>

static const gint marks[] = { 3, 5, 8 };

static GDate *date;

void
gtkx_const_outputs_get_marks (const gint **values, guint *n_values)
{
  *values = marks;
  *n_values = G_N_ELEMENTS (marks);
}

void
gtkx_const_outputs_get_name (const gchar **name)
{
  *name = "studio-monitors";
}

void
gtkx_const_outputs_get_date (const GDate **value)
{
  if (date == NULL)
    date = g_date_new_dmy (22, G_DATE_DECEMBER, 2026);

  *value = date;
}
