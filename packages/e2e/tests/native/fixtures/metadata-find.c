#include <glib.h>

static gchar *type_name;

const gchar *
wp_metadata_find (const gchar *key, const gchar **type)
{
  if (g_strcmp0 (key, "default.audio.sink") != 0)
    return NULL;

  if (type_name == NULL)
    type_name = g_strdup ("Spa:String:JSON");

  if (type != NULL)
    *type = type_name;

  return "{\"name\":\"studio-monitors\"}";
}
