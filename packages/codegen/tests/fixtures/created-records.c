#include <glib-object.h>

typedef struct
{
    const gchar *label;
    const gchar *uuid;
    gboolean force;
    guint8 reserve[32];
} BDFSMkfsOptions;

typedef struct
{
    gulong type;
    gconstpointer parameter;
    gulong n_parameter;
} GckMechanism;

static BDFSMkfsOptions *bd_fs_mkfs_options_copy(BDFSMkfsOptions *options)
{
    return g_memdup2(options, sizeof(BDFSMkfsOptions));
}

GType bd_fs_mkfs_options_get_type(void);
G_DEFINE_BOXED_TYPE(BDFSMkfsOptions, bd_fs_mkfs_options, bd_fs_mkfs_options_copy, g_free)

gchar *created_format(const BDFSMkfsOptions *options)
{
    return g_strjoin(" ", options->label, options->force ? "forced" : "kept", options->uuid, NULL);
}

gboolean created_sign(const GckMechanism *mechanism, gulong type)
{
    return mechanism->type == type && mechanism->parameter == NULL && mechanism->n_parameter == 0;
}
