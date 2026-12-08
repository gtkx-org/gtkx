#include <glib-object.h>

typedef struct
{
  gint refs;
} GtkxNamesToken;

typedef void (*GtkxNamesVisitor) (gpointer token, gpointer user_data);
typedef gpointer (*GtkxNamesSource) (gpointer user_data);

typedef struct
{
  GObject parent_instance;
} GtkxNamesEmitter;

typedef struct
{
  GObjectClass parent_class;
} GtkxNamesEmitterClass;

static GtkxNamesToken *lent_token;
static GtkxNamesToken *lent_ticket;
static guint freed;
static guint handed_signal;

G_DEFINE_TYPE (GtkxNamesEmitter, gtkx_names_emitter, G_TYPE_OBJECT)

static void
gtkx_names_emitter_class_init (GtkxNamesEmitterClass *klass)
{
  handed_signal = g_signal_new ("handed", G_TYPE_FROM_CLASS (klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                G_TYPE_NONE, 1, G_TYPE_POINTER);
}

static void
gtkx_names_emitter_init (GtkxNamesEmitter *self)
{
  (void) self;
}

static GtkxNamesToken *
token_new (void)
{
  GtkxNamesToken *token = g_new0 (GtkxNamesToken, 1);

  token->refs = 1;

  return token;
}

gpointer
gtkx_names_token_lend (void)
{
  if (lent_token == NULL)
    lent_token = token_new ();

  return lent_token;
}

gpointer
gtkx_names_ticket_lend (void)
{
  if (lent_ticket == NULL)
    lent_ticket = token_new ();

  return lent_ticket;
}

gpointer
gtkx_names_token_new (void)
{
  return token_new ();
}

gpointer
gtkx_names_ticket_new (void)
{
  return token_new ();
}

gint
gtkx_names_ref (gpointer token)
{
  return ++((GtkxNamesToken *) token)->refs;
}

gint
gtkx_names_refs (gpointer token)
{
  return ((GtkxNamesToken *) token)->refs;
}

void
gtkx_names_token_free (gpointer token)
{
  g_free (token);
  freed++;
}

void
gtkx_names_ticket_free (gpointer ticket)
{
  gtkx_names_token_free (ticket);
}

guint
gtkx_names_freed (void)
{
  return freed;
}

void
gtkx_names_visit (GtkxNamesVisitor visitor, gpointer user_data)
{
  visitor (gtkx_names_token_lend (), user_data);
}

gint
gtkx_names_source_refs (GtkxNamesSource source, gpointer user_data)
{
  gpointer token = source (user_data);

  return token == NULL ? -1 : gtkx_names_refs (token);
}

GtkxNamesEmitter *
gtkx_names_emitter_new (void)
{
  return g_object_new (gtkx_names_emitter_get_type (), NULL);
}

void
gtkx_names_emitter_hand (GtkxNamesEmitter *self)
{
  g_signal_emit (self, handed_signal, 0, gtkx_names_token_lend ());
}
