#include <glib.h>

gboolean
gtkx_binding_get_data (guint length, GByteArray *data, GError **error)
{
  guint index;

  if (data == NULL)
    return TRUE;

  for (index = 0; index < length; index++)
    {
      guint8 byte = index % 251;

      g_byte_array_append (data, &byte, 1);
    }

  if (length > 1024)
    {
      g_set_error_literal (error, g_quark_from_static_string ("gtkx-binding-error"), 0,
                           "The binding data is not available");
      return FALSE;
    }

  return TRUE;
}

gboolean
g_tls_connection_get_channel_binding_data (guint length, GByteArray *data, GError **error)
{
  return gtkx_binding_get_data (length, data, error);
}
