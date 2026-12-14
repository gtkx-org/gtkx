#define G_LOG_DOMAIN "GtkxLogWriter"
#define G_LOG_USE_STRUCTURED 1

#include <glib.h>
#include <stdlib.h>

static char *exit_message;

void
gtkx_log_critical (const char *message)
{
  g_critical ("%s", message);
}

void
gtkx_log_warning (const char *message)
{
  g_warning ("%s", message);
}

gboolean
gtkx_log_refuse_null (const char *value)
{
  g_return_val_if_fail (value != NULL, FALSE);
  return TRUE;
}

static gpointer
log_warning_on_thread (gpointer message)
{
  g_warning ("%s", (const char *) message);
  return NULL;
}

void
gtkx_log_from_thread (const char *message)
{
  g_thread_join (g_thread_new ("gtkx-log-writer", log_warning_on_thread, (gpointer) message));
}

void
gtkx_log_reading (const guint8 *data, const char *message)
{
  (void) data;
  g_warning ("%s", message);
}

static void
log_exit_message (void)
{
  g_warning ("%s", exit_message);
  g_free (exit_message);
}

void
gtkx_log_at_exit (const char *message)
{
  exit_message = g_strdup (message);
  atexit (log_exit_message);
}
