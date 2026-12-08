#include <glib.h>

gpointer
polkit_agent_listener_register (const gchar *object_path, GError **error)
{
  g_return_val_if_fail (error == NULL || *error == NULL, NULL);

  return g_strdup (object_path);
}

gpointer
polkit_agent_listener_register_with_options (const gchar *object_path, GError **error)
{
  return polkit_agent_listener_register (object_path, error);
}

void
polkit_agent_listener_unregister (gpointer registration_handle)
{
  g_free (registration_handle);
}
