"""one timer per field set: drop timer_instances.field_id

Where a field set has several timers, one is kept (enabled first, then the oldest) and the others are deleted with
their cues and emcee messages. Their emcee links stop working.

Revision ID: a2b3c4d5e6f8
Revises: f1a2b3c4d5e7
Create Date: 2026-12-23 00:00:00.000000
"""
from __future__ import annotations

import logging
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a2b3c4d5e6f8"
down_revision: Union[str, None] = "f1a2b3c4d5e7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

logger = logging.getLogger("alembic.runtime.migration")

_EXTRA = """
SELECT entity_id FROM (
    SELECT entity_id, row_number() OVER (PARTITION BY field_set_id ORDER BY enabled DESC, created_at, entity_id) AS n
    FROM timer_instances
) ranked WHERE n > 1
"""


def upgrade() -> None:
    bind = op.get_bind()
    extra = [row[0] for row in bind.execute(sa.text(_EXTRA))]
    for entity_id in extra:
        logger.warning("Deleting timer %s: its field set already has a timer", entity_id)
        for table, column in (("prompter_cues", "timer_entity_id"), ("emcee_messages", "timer_entity_id"), ("timer_instances", "entity_id")):
            bind.execute(sa.text(f"DELETE FROM {table} WHERE {column} = :entity_id"), {"entity_id": entity_id})
    op.drop_column("timer_instances", "field_id")
    op.create_unique_constraint("uq_timer_instances_field_set_id", "timer_instances", ["field_set_id"])


def downgrade() -> None:
    op.drop_constraint("uq_timer_instances_field_set_id", "timer_instances", type_="unique")
    op.add_column("timer_instances", sa.Column("field_id", sa.Integer(), server_default="1", nullable=False))
