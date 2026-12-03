"""Adaptador USB serial (espejo local de la migración 10 de Supabase).

Revisión ADITIVA: sólo agrega una fila al catálogo `tbl_tipo_adaptador` (id 6 = `serial_usb`). No modifica
ninguna tabla ni dato de las revisiones anteriores.
"""

from __future__ import annotations

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "INSERT OR IGNORE INTO tbl_tipo_adaptador (id_tipo_adaptador, cod_tipo_adaptador, "
        "desc_tipo_adaptador) VALUES (6, 'serial_usb', "
        "'USB serial (sólo lectura: el firmware transmite, no recibe órdenes)')"
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM tbl_tipo_adaptador WHERE id_tipo_adaptador = 6 AND NOT EXISTS "
        "(SELECT 1 FROM tbl_dispositivo WHERE id_tipo_adaptador = 6)"
    )
