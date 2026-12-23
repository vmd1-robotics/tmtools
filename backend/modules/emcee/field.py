"""Which TM instance a timer's field set is, and what is on it now and next.

Read from the Redis schedule cache and field state that the leader's `vex_tm`
integrations maintain, so any node can answer.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core import field_state
from backend.core.brand import REDIS_PREFIX
from backend.models.integration import IntegrationInstance
from backend.models.timer import TimerInstance
from backend.modules.notifications.logic import ScheduledMatch, match_label, parse_schedule

logger = logging.getLogger(__name__)


async def field_set_tm(session: AsyncSession, field_set_id: int) -> tuple[list[str], int]:
    """(entity ids of the `vex_tm` instances serving `field_set_id`, number of
    `vex_tm` instances). With a single instance it serves every timer."""
    rows = list(
        (await session.execute(select(IntegrationInstance).where(IntegrationInstance.domain == "vex_tm"))).scalars()
    )
    if len(rows) == 1:
        return [rows[0].entity_id], 1
    mine = [r.entity_id for r in rows if str((r.config or {}).get("field_set_id")) == str(field_set_id)]
    return sorted(mine), len(rows)


async def schedules(redis: Any, tm_ids: list[str]) -> list[tuple[str, ScheduledMatch]]:
    """Every cached match of these TM instances, division by division, in playing order."""
    out: list[tuple[str, ScheduledMatch]] = []
    for tm_id in tm_ids:
        raw = await redis.get(REDIS_PREFIX + f"tm:{tm_id}:schedule")
        if not raw:
            continue
        try:
            for matches in parse_schedule(json.loads(raw)).values():
                out.extend((tm_id, m) for m in matches)
        except Exception:
            logger.warning("Ignoring unparseable cached schedule of %s", tm_id, exc_info=True)
    return out


async def latest_assignment(
    session: AsyncSession, redis: Any, timer: TimerInstance, tm_ids: list[str]
) -> dict[str, Any] | None:
    """The match most recently put on a field of this timer's field set. When
    the set has a timer per field, each follows only its own field."""
    others = (
        await session.execute(
            select(TimerInstance.field_id).where(
                TimerInstance.field_set_id == timer.field_set_id,
                TimerInstance.enabled.is_(True),
                TimerInstance.field_id != timer.field_id,
            )
        )
    ).first()
    rows: list[dict[str, Any]] = []
    for tm_id in tm_ids:
        for field_id, row in (await field_state.assignments(redis, tm_id)).items():
            if others is None or field_id == str(timer.field_id):
                rows.append({**row, "tm": tm_id})
    return max(rows, key=lambda r: r.get("timestamp") or 0, default=None)


def _match_dict(m: ScheduledMatch) -> dict[str, Any]:
    return {
        "key": m.key,
        "label": m.label,
        "round": m.round,
        "number": m.match_num,
        "division": str(m.division),
        "red": list(m.red),
        "blue": list(m.blue),
        "score": list(m.final_score) if m.scored and m.final_score else None,
        "played": m.scored,
        "time_scheduled": m.time_scheduled,
    }


def _from_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """An assignment TM's schedule cache doesn't (yet) list."""
    round_ = str(payload.get("round") or "QUAL")
    number = payload.get("matchNum")
    return {
        "key": field_state.assigned_match_key(payload) or f"{round_}:{number}",
        "label": match_label(round_, (payload.get("match") or {}).get("instance", 1), number),
        "round": round_,
        "number": number,
        "division": str(payload.get("divisionId") or ""),
        "red": [str(t) for t in payload.get("redTeams") or []],
        "blue": [str(t) for t in payload.get("blueTeams") or []],
        "score": None,
        "played": False,
        "time_scheduled": None,
    }


async def match_context(session: AsyncSession, redis: Any, timer: TimerInstance) -> dict[str, Any]:
    """`{"current", "next", "schedule"}` for the timer's field set. `next` is
    the next unplayed match in TM's order, which may go to another field set."""
    tm_ids, _ = await field_set_tm(session, timer.field_set_id)
    scheduled = await schedules(redis, tm_ids)
    assignment = await latest_assignment(session, redis, timer, tm_ids)
    current = None
    index = -1
    if assignment:
        payload = assignment.get("payload") or {}
        key = field_state.assigned_match_key(payload)
        for i, (tm_id, m) in enumerate(scheduled):
            if tm_id != assignment["tm"]:
                continue
            same_label = (
                key is None
                and m.round == str(payload.get("round"))
                and str(m.match_num) == str(payload.get("matchNum"))
                and str(m.division) == str(payload.get("divisionId", m.division))
            )
            if m.key == key or same_label:
                current, index = _match_dict(m), i
                break
        if current is None and payload.get("matchNum") is not None:
            current = _from_payload(payload)
    if index >= 0:
        division = scheduled[index][1].division
        upcoming = (
            m for tm, m in scheduled[index + 1 :] if tm == scheduled[index][0] and m.division == division
        )
    else:
        upcoming = (m for _, m in scheduled)
    following = next((m for m in upcoming if not m.scored), None)
    return {
        "current": current,
        "next": _match_dict(following) if following else None,
        "schedule": [_match_dict(m) for _, m in scheduled],
    }
