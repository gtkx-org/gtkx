#include <glib-object.h>

typedef struct _PolkitSubject PolkitSubject;
typedef struct _PolkitSubjectInterface PolkitSubjectInterface;

struct _PolkitSubjectInterface
{
  GTypeInterface parent_iface;
  gboolean (*exists_sync) (PolkitSubject *subject, GError **error);
};

GType polkit_subject_get_type (void);
gboolean polkit_subject_exists_sync (PolkitSubject *subject, GError **error);

G_DEFINE_INTERFACE (PolkitSubject, polkit_subject, G_TYPE_OBJECT)

static void
polkit_subject_default_init (PolkitSubjectInterface *iface)
{
  (void) iface;
}

gboolean
polkit_subject_exists_sync (PolkitSubject *subject, GError **error)
{
  PolkitSubjectInterface *iface = g_type_interface_peek (((GTypeInstance *) subject)->g_class, polkit_subject_get_type ());

  return iface->exists_sync (subject, error);
}
