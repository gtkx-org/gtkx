#include <glib.h>

static guint cleared_ids;

static void
count_cleared_id (gpointer id)
{
  (void) id;
  cleared_ids++;
}

gboolean
gtkx_paths_find (guint first, guint second, GArray **relations_path)
{
  GArray *path;

  if (first == second)
    return FALSE;

  if (relations_path == NULL)
    return TRUE;

  path = *relations_path;

  if (path != NULL && (g_array_get_element_size (path) != sizeof (gint) || path->len < 2))
    {
      g_array_free (path, TRUE);
      path = NULL;
    }

  if (path == NULL)
    {
      path = g_array_sized_new (FALSE, FALSE, sizeof (gint), 2);
      g_array_set_clear_func (path, count_cleared_id);
    }

  g_array_set_size (path, 2);
  g_array_index (path, gint, 0) = first;
  g_array_index (path, gint, 1) = second;
  *relations_path = path;

  return TRUE;
}

guint
gtkx_paths_cleared_ids (void)
{
  return cleared_ids;
}
