#include <glib.h>

typedef const struct _GtkxTagsLanguage *GtkxTagsLanguage;

struct _GtkxTagsLanguage
{
  gchar *name;
};

static struct _GtkxTagsLanguage *german;

static GtkxTagsLanguage
intern_german (void)
{
  if (german == NULL)
    {
      german = g_new (struct _GtkxTagsLanguage, 1);
      german->name = g_strdup ("de");
    }

  return german;
}

void
gtkx_tags_to_script_and_language (guint32 script_tag, guint32 language_tag, guint32 *script,
                                  GtkxTagsLanguage *language)
{
  if (script != NULL)
    *script = script_tag;

  if (language != NULL)
    *language = language_tag == 0 ? NULL : intern_german ();
}

const gchar *
gtkx_tags_language_to_string (GtkxTagsLanguage language)
{
  return language->name;
}
