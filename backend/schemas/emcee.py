"""Schemas for the emcee page (`routers/emcee.py`)."""
from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.schemas.capture import MAX_MARK_SECONDS

REPLAY_ID_PATTERN = r"^[A-Za-z0-9._-]{1,100}$"


class EmceeMessageCreate(BaseModel):
    text: str = Field(..., max_length=500)
    urgent: bool = False

    @field_validator("text")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("A message needs some text")
        return v


class EmceeMessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    timer_entity_id: str
    text: str
    urgent: bool
    created_by: str | None = None
    created_at: datetime
    acknowledged_at: datetime | None = None


class EmceeReplayPlay(BaseModel):
    kind: Literal["moment", "recording"]
    id: UUID
    rate: float = Field(default=0.5, ge=0.05, le=4)
    replay_id: str = Field(default="main", pattern=REPLAY_ID_PATTERN)


class EmceeReplayControl(BaseModel):
    action: Literal["pause", "resume", "rate", "stop", "restart"]
    value: float | None = None
    replay_id: str = Field(default="main", pattern=REPLAY_ID_PATTERN)


class EmceeReplayMark(BaseModel):
    length_s: float = Field(..., gt=0, le=MAX_MARK_SECONDS)
    #: Mark even when the live recording belongs to another field set.
    all_fields: bool = False
