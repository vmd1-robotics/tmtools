"""The emcee page (`/prompter/{entity_id}`) and the messages sent to it.

`/api/v1/public/emcee/{entity_id}/...` needs the page's teleprompter token
(the same HMAC as `/ws/prompter`); anything that changes what is on air also
needs a signed-in principal with `prompter:control` or `capture:control`.
Staff write messages under `/api/v1/timers/{entity_id}/messages`.
"""
from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.core import field_state
from backend.core.audit import log_action
from backend.core.brand import REDIS_PREFIX
from backend.core.db import async_session_factory
from backend.core.dependencies import (
    CurrentPrincipal,
    get_current_principal,
    get_db,
    get_redis,
    require_permission,
)
from backend.core.exceptions import IntegrationError
from backend.core.security import validate_prompter_token
from backend.models.agenda import AgendaItem
from backend.models.capture import CaptureRecording
from backend.models.team import TeamProfile
from backend.models.timer import EmceeMessage, TimerInstance
from backend.modules.capture import hub, replay, service
from backend.modules.emcee import field, stats
from backend.routers.capture import playback_url_for
from backend.routers.timers import get_timer_or_404
from backend.schemas.agenda import AgendaRead
from backend.schemas.emcee import (
    REPLAY_ID_PATTERN,
    EmceeMessageCreate,
    EmceeMessageRead,
    EmceeReplayControl,
    EmceeReplayMark,
    EmceeReplayPlay,
)
from backend.schemas.events import EventBusMessage
from backend.schemas.notification import TEAM_NUMBER_RE

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1", tags=["emcee"])

MESSAGE_LIMIT = 50
RECORDING_LIMIT = 15

Db = Annotated[AsyncSession, Depends(get_db)]
Redis = Annotated[Any, Depends(get_redis)]


async def emcee_timer(entity_id: str, session: Db, token: str = "") -> TimerInstance:
    row = await get_timer_or_404(session, entity_id)
    if not validate_prompter_token(row.entity_id, row.token_nonce, token):
        raise HTTPException(status_code=403, detail="Invalid or expired teleprompter token")
    return row


Timer = Annotated[TimerInstance, Depends(emcee_timer)]
MaybePrincipal = Annotated[CurrentPrincipal | None, Depends(get_current_principal)]


def _may_replay(principal: CurrentPrincipal | None) -> bool:
    return principal is not None and (
        principal.has_permission("prompter:control") or principal.has_permission("capture:control")
    )


async def replay_operator(timer: Timer, principal: MaybePrincipal) -> CurrentPrincipal:
    if principal is None:
        raise HTTPException(status_code=401, detail="Sign in to control replays")
    if not _may_replay(principal):
        raise HTTPException(status_code=403, detail="Missing required permission: 'prompter:control'")
    return principal


Operator = Annotated[CurrentPrincipal, Depends(replay_operator)]


# ── Matches, teams, agenda ────────────────────────────────────────────


@router.get("/public/emcee/{entity_id}/matches")
async def emcee_matches(timer: Timer, session: Db, redis: Redis) -> dict[str, Any]:
    """The match on this field set, the next one and the schedule."""
    return await field.match_context(session, redis, timer)


async def _scheduled(session: AsyncSession, redis: Any, timer: TimerInstance) -> list:
    tm_ids, _ = await field.field_set_tm(session, timer.field_set_id)
    return await field.schedules(redis, tm_ids)


@router.get("/public/emcee/{entity_id}/teams")
async def emcee_teams(timer: Timer, session: Db, redis: Redis) -> list[dict[str, Any]]:
    """Every team at the event, for the lookup box."""
    names: dict[str, str | None] = {}
    for _, match in await _scheduled(session, redis, timer):
        for number in match.teams:
            names.setdefault(number, None)
    for profile in (await session.execute(select(TeamProfile))).scalars():
        names[profile.team_number] = (profile.cached_stats or {}).get("team_name")
    return [{"team_number": n, "team_name": names[n]} for n in sorted(names)]


@router.get("/public/emcee/{entity_id}/teams/{number}")
async def emcee_team(
    number: str, timer: Timer, session: Db, redis: Redis, refresh: bool = False
) -> dict[str, Any]:
    """`refresh` re-reads VEX Events (at most once a minute per team)."""
    number = number.strip().upper()
    if not TEAM_NUMBER_RE.match(number):
        raise HTTPException(status_code=422, detail="Invalid team number")
    profile = await session.get(TeamProfile, number)
    if refresh:
        refresh = bool(await redis.set(REDIS_PREFIX + f"emcee:refresh:{number}", "1", ex=60, nx=True))
    out = await stats.team_stats(redis, number, profile, await _scheduled(session, redis, timer), refresh)
    if out is None:
        raise HTTPException(status_code=404, detail=f"No data found for team {number}")
    return out


@router.get("/public/emcee/{entity_id}/agenda", response_model=list[AgendaRead])
async def emcee_agenda(timer: Timer, session: Db) -> list[AgendaItem]:
    stmt = select(AgendaItem).order_by(AgendaItem.scope, AgendaItem.position, AgendaItem.start_time)
    return list((await session.execute(stmt)).scalars())


# ── Match controls ────────────────────────────────────────────────────


@router.get("/public/emcee/{entity_id}/controls")
async def emcee_controls(timer: Timer, session: Db, redis: Redis, principal: MaybePrincipal) -> dict[str, Any]:
    """Which TM instance the card drives, and whether this viewer may. The
    commands themselves go to `/api/v1/integrations/{id}/service/{service}`,
    which needs `tm:control`; the page token alone never runs a match."""
    tm_ids, _ = await field.field_set_tm(session, timer.field_set_id)
    tm_id = tm_ids[0] if tm_ids else None
    audience = (await field_state.snapshot(redis))["audience"].get(tm_id) if tm_id else None
    return {
        "tm_entity_id": tm_id,
        "audience": audience["display"] if audience else None,
        "signed_in": principal is not None,
        "can_control": principal is not None and principal.has_permission("tm:control"),
    }


# ── Messages ──────────────────────────────────────────────────────────


async def _messages(session: AsyncSession, entity_id: str) -> list[EmceeMessage]:
    stmt = (
        select(EmceeMessage)
        .where(EmceeMessage.timer_entity_id == entity_id)
        .order_by(EmceeMessage.created_at.desc())
        .limit(MESSAGE_LIMIT)
    )
    return list((await session.execute(stmt)).scalars())


async def _announce(redis: Any, entity_id: str, action: str, message_id: uuid.UUID) -> None:
    """Open emcee pages re-read their messages; best-effort (they also poll)."""
    event = EventBusMessage(
        entity_id=entity_id,
        entity_tags=[],
        type="emcee_message",
        timestamp=time.time(),
        payload={"id": str(message_id), "action": action},
    )
    try:
        await redis.publish(REDIS_PREFIX + "events", event.model_dump_json())
    except Exception:
        logger.warning("Could not announce message for %s", entity_id, exc_info=True)


@router.get("/public/emcee/{entity_id}/messages", response_model=list[EmceeMessageRead])
async def emcee_messages(timer: Timer, session: Db) -> list[EmceeMessage]:
    return await _messages(session, timer.entity_id)


@router.post("/public/emcee/{entity_id}/messages/{message_id}/ack", response_model=EmceeMessageRead)
async def acknowledge_message(message_id: uuid.UUID, timer: Timer, session: Db, redis: Redis) -> EmceeMessage:
    row = await session.get(EmceeMessage, message_id)
    if row is None or row.timer_entity_id != timer.entity_id:
        raise HTTPException(status_code=404, detail="Message not found")
    if row.acknowledged_at is None:
        row.acknowledged_at = datetime.now(timezone.utc).replace(tzinfo=None)
        await session.commit()
        await _announce(redis, timer.entity_id, "acknowledged", row.id)
    return row


@router.get(
    "/timers/{entity_id}/messages",
    response_model=list[EmceeMessageRead],
    dependencies=[Depends(require_permission("prompter:view"))],
)
async def list_messages(entity_id: str, session: Db) -> list[EmceeMessage]:
    await get_timer_or_404(session, entity_id)
    return await _messages(session, entity_id)


@router.post("/timers/{entity_id}/messages", response_model=EmceeMessageRead, status_code=201)
async def send_message(
    entity_id: str,
    body: EmceeMessageCreate,
    session: Db,
    redis: Redis,
    principal: Annotated[CurrentPrincipal, Depends(require_permission("prompter:edit"))],
) -> EmceeMessage:
    await get_timer_or_404(session, entity_id)
    row = EmceeMessage(
        timer_entity_id=entity_id, text=body.text, urgent=body.urgent, created_by=principal.subject[:100]
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    await log_action(session, principal.subject, "send", "emcee_message", entity_id, changes=body.model_dump())
    await _announce(redis, entity_id, "sent", row.id)
    return row


@router.delete("/timers/{entity_id}/messages/{message_id}", status_code=204, response_model=None)
async def delete_message(
    entity_id: str,
    message_id: uuid.UUID,
    session: Db,
    redis: Redis,
    principal: Annotated[CurrentPrincipal, Depends(require_permission("prompter:edit"))],
) -> None:
    row = await session.get(EmceeMessage, message_id)
    if row is None or row.timer_entity_id != entity_id:
        raise HTTPException(status_code=404, detail="Message not found")
    await session.delete(row)
    await session.commit()
    await log_action(session, principal.subject, "delete", "emcee_message", entity_id)
    await _announce(redis, entity_id, "deleted", message_id)


# ── Instant replay ────────────────────────────────────────────────────


async def _field_set_keys(session: AsyncSession, redis: Any, timer: TimerInstance) -> set[str] | None:
    """Match keys put on this field set, or None when there is only one field
    set (so every recording is its own)."""
    tm_ids, total = await field.field_set_tm(session, timer.field_set_id)
    if total <= 1:
        return None
    keys: set[str] = set()
    for tm_id in tm_ids:
        keys |= await field_state.assigned_keys(redis, tm_id)
    return keys


@router.get("/public/emcee/{entity_id}/replay")
async def emcee_replay(
    timer: Timer,
    session: Db,
    redis: Redis,
    principal: MaybePrincipal,
    replay_id: str = Query(default="main", pattern=REPLAY_ID_PATTERN),
    all_fields: bool = False,
) -> dict[str, Any]:
    keys = None if all_fields else await _field_set_keys(session, redis, timer)
    stmt = select(CaptureRecording).options(selectinload(CaptureRecording.moments))
    if keys is not None:
        stmt = stmt.where(CaptureRecording.match_key.in_(keys))
    rows = (await session.execute(stmt.order_by(CaptureRecording.started_at.desc()).limit(RECORDING_LIMIT))).scalars()
    recordings = [
        {
            "id": str(r.id),
            "match_type": r.match_type,
            "match_number": r.match_number,
            "teams": list(r.teams or []),
            "status": r.status,
            "moments": [
                {"id": str(m.id), "number": m.number, "length_s": m.length_s, "status": m.status} for m in r.moments
            ],
        }
        for r in rows
    ]
    player = await replay.get_state(redis, replay_id)
    return {
        "agent_connected": await hub.get_presence(redis) is not None,
        "recordings": recordings,
        "player": {k: v for k, v in player.items() if k != "url"},
        "scoped": keys is not None,
        "signed_in": principal is not None,
        "can_control": _may_replay(principal),
        "can_switch_video": principal is not None
        and principal.has_permission("video:control")
        and principal.has_permission("integrations:read"),
    }


@router.post("/public/emcee/{entity_id}/replay/play")
async def emcee_replay_play(
    body: EmceeReplayPlay, timer: Timer, principal: Operator, session: Db, redis: Redis
) -> dict[str, Any]:
    url, label = await playback_url_for(session, body.kind, body.id)
    await replay.play(redis, body.replay_id, url, label, body.rate, False)
    await log_action(
        session, principal.subject, "send_to_program", "replay", body.replay_id,
        changes={"kind": body.kind, "id": str(body.id), "emcee": timer.entity_id},
    )
    return {"ok": True, "label": label}


@router.post("/public/emcee/{entity_id}/replay/control")
async def emcee_replay_control(
    body: EmceeReplayControl, timer: Timer, principal: Operator, redis: Redis
) -> dict[str, Any]:
    try:
        await replay.control(redis, body.replay_id, body.action, body.value)
    except ValueError as exc:
        raise HTTPException(status_code=409 if "Nothing" in str(exc) else 422, detail=str(exc)) from exc
    return {"ok": True}


@router.post("/public/emcee/{entity_id}/replay/mark")
async def emcee_replay_mark(
    body: EmceeReplayMark, timer: Timer, principal: Operator, session: Db, redis: Redis
) -> dict[str, Any]:
    keys = None if body.all_fields else await _field_set_keys(session, redis, timer)
    if keys is not None:
        live = await service.active_recording(session)
        if live is not None and live.match_key not in keys:
            raise HTTPException(status_code=409, detail="The live recording belongs to another field set")
    try:
        return await service.mark_moment(redis, async_session_factory, body.length_s)
    except IntegrationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
