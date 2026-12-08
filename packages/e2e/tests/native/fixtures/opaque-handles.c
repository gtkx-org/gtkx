#include <glib.h>

typedef struct
{
  gint refs;
} GtkxToken;

static GtkxToken *lent;
static guint freed;

gpointer
gtkx_token_new (void)
{
  GtkxToken *token = g_new0 (GtkxToken, 1);

  token->refs = 1;

  return token;
}

gpointer
gtkx_token_lend (void)
{
  if (lent == NULL)
    lent = gtkx_token_new ();

  return lent;
}

gpointer
gtkx_token_ref (gpointer token)
{
  ((GtkxToken *) token)->refs++;

  return token;
}

void
gtkx_token_unref (gpointer token)
{
  GtkxToken *self = token;

  if (--self->refs > 0)
    return;

  if (self == lent)
    lent = NULL;

  g_free (self);
  freed++;
}

gint
gtkx_token_refs (gpointer token)
{
  return ((GtkxToken *) token)->refs;
}

guint
gtkx_token_freed (void)
{
  return freed;
}
