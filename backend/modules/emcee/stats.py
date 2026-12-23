"""Team statistics for the emcee page.

Event figures come from Tournament Manager (schedule cache, rankings, skills),
season figures from the VEX Events API (stored on the team profile by the
scraper, or looked up on demand for teams without it). Nothing is estimated:
a figure with no source is `None`.
"""
from __future__ import annotations

import asyncio
import json
import logging
import statistics
from typing import Any

from backend.core.brand import REDIS_PREFIX
from backend.models.team import TeamProfile
from backend.modules.notifications.logic import ScheduledMatch
from backend.modules.scraper.scraper import Scraper, _team_numbers_in

logger = logging.getLogger(__name__)

TM_CACHE_TTL_S = 60
VEX_CACHE_TTL_S = 30 * 60
VEX_EMPTY_CACHE_TTL_S = 5 * 60
VEX_TIMEOUT_S = 40
RECENT_MATCHES = 5

_scraper: Scraper | None = None


def get_scraper() -> Scraper:
    """One per process, so on-demand lookups share a VEX Events rate limiter."""
    global _scraper
    if _scraper is None:
        _scraper = Scraper()
    return _scraper


async def _tm_cached(redis: Any, tm_id: str, path: str, envelope: str) -> list[dict[str, Any]]:
    key = REDIS_PREFIX + f"emcee:tm:{tm_id}:{path}"
    raw = await redis.get(key)
    if raw:
        return json.loads(raw)
    try:
        rows = await get_scraper().tm_list(tm_id, path, envelope)
    except Exception:
        logger.warning("Could not read %s from %s", path, tm_id, exc_info=True)
        rows = []
    await redis.set(key, json.dumps(rows), ex=TM_CACHE_TTL_S)
    return rows


def results_for(team: str, matches: list[ScheduledMatch]) -> list[dict[str, Any]]:
    """This team's scored matches, oldest first."""
    out = []
    for m in matches:
        if not m.scored or m.final_score is None or team not in m.teams:
            continue
        red = team in m.red
        score, against = m.final_score if red else (m.final_score[1], m.final_score[0])
        out.append(
            {
                "label": m.label,
                "round": m.round,
                "alliance": "red" if red else "blue",
                "score": score,
                "against": against,
                "result": "W" if score > against else "L" if score < against else "T",
            }
        )
    return out


def record_of(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Qualification record and scoring (eliminations don't count towards it)."""
    quals = [r for r in results if r["round"] == "QUAL"]
    wins = sum(r["result"] == "W" for r in quals)
    scores = [r["score"] for r in quals]
    return {
        "played": len(quals),
        "wins": wins,
        "losses": sum(r["result"] == "L" for r in quals),
        "ties": sum(r["result"] == "T" for r in quals),
        "win_pct": round(100 * wins / len(quals)) if quals else None,
        "avg_score": round(statistics.fmean(scores), 1) if scores else None,
        "high_score": max(scores) if scores else None,
    }


def _number(value: Any) -> int | float | None:
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def match_summary(matches: list[dict[str, Any]]) -> dict[str, Any]:
    """Season match record and scoring from VEX Events matches."""

    def record(rows: list[dict[str, Any]]) -> dict[str, int]:
        return {
            "wins": sum(m["score"] > m["against"] for m in rows),
            "losses": sum(m["score"] < m["against"] for m in rows),
            "ties": sum(m["score"] == m["against"] for m in rows),
        }

    scored = round(statistics.fmean(m["score"] for m in matches), 1)
    conceded = round(statistics.fmean(m["against"] for m in matches), 1)
    last = matches[-RECENT_MATCHES:]
    return {
        "match_record": record(matches),
        "elim_record": record([m for m in matches if m["elim"]]),
        "avg_scored": scored,
        "avg_conceded": conceded,
        "avg_margin": round(scored - conceded, 1),
        "recent": [
            {"score": m["score"], "result": "W" if m["score"] > m["against"] else "L" if m["score"] < m["against"] else "T"}
            for m in reversed(last)
        ],
    }


def season_summary(data: dict[str, Any]) -> dict[str, Any] | None:
    """Season totals from VEX Events ranking rows, awards and skills."""
    rows = [r for r in data.get("previous_rankings") or [] if isinstance(r, dict)]
    awards = [a for a in data.get("awards") or [] if isinstance(a, dict)]
    skills = data.get("season_skills") or {}
    if not rows and not awards and data.get("skills_rank") is None and not skills:
        return None

    def total(key: str) -> int:
        return sum(int(_number(r.get(key)) or 0) for r in rows)

    wins, losses, ties = total("wins"), total("losses"), total("ties")
    played = wins + losses + ties
    ranks = [r["rank"] for r in rows if _number(r.get("rank")) is not None]
    highs = [r["high_score"] for r in rows if _number(r.get("high_score")) is not None]
    averages = [
        (r["average_points"], r.get("wins", 0) + r.get("losses", 0) + r.get("ties", 0))
        for r in rows
        if _number(r.get("average_points")) is not None
    ]
    weight = sum(n for _, n in averages)
    return {
        "events": len(rows),
        "wins": wins,
        "losses": losses,
        "ties": ties,
        "win_pct": round(100 * wins / played) if played else None,
        "avg_qual_rank": round(statistics.fmean(ranks), 1) if ranks else None,
        "avg_score": round(sum(a * n for a, n in averages) / weight, 1) if weight else None,
        "high_score": max(highs) if highs else None,
        "ap": total("ap") or None,
        # 12 autonomous points for winning the autonomous period, 6 for a tie.
        "auto_win_pct": round(100 * total("ap") / (12 * played), 1) if played and total("ap") else None,
        "avg_high_score": round(statistics.fmean(highs), 1) if highs else None,
        "skills_rank": data.get("skills_rank"),
        "skills_driver": skills.get("driver"),
        "skills_programming": skills.get("programming"),
        "results": [
            {
                "event": (r.get("event") or {}).get("name"),
                "rank": r.get("rank"),
                "finals_rank": r.get("finals_rank"),
                "wins": r.get("wins"),
                "losses": r.get("losses"),
                "ties": r.get("ties"),
            }
            for r in reversed(rows)
        ],
        "awards": [
            {"title": str(a.get("title") or a.get("name") or "Award"), "event": (a.get("event") or {}).get("name")}
            for a in reversed(awards)
        ],
    }


async def _vex_events(redis: Any, team: str, refresh: bool = False) -> tuple[dict[str, Any] | None, str | None]:
    """(data, problem): problem is `no_token` or `unavailable`."""
    key = REDIS_PREFIX + f"emcee:vex:{team}"
    raw = None if refresh else await redis.get(key)
    if raw:
        return json.loads(raw), None
    try:
        data = await asyncio.wait_for(get_scraper().vex_events_team(team), VEX_TIMEOUT_S)
    except Exception:
        logger.warning("VEX Events lookup failed for %s", team, exc_info=True)
        return None, "unavailable"
    if data is None:
        return None, "no_token"
    if data.pop("re_incomplete", False):
        # Show what arrived but don't cache a gap.
        return data or None, "unavailable"
    await redis.set(key, json.dumps(data), ex=VEX_CACHE_TTL_S if data else VEX_EMPTY_CACHE_TTL_S)
    return data, None


async def _vex_matches(redis: Any, team: str, refresh: bool) -> list[dict[str, Any]]:
    key = REDIS_PREFIX + f"emcee:vexm:{team}"
    raw = None if refresh else await redis.get(key)
    if raw:
        return json.loads(raw)
    try:
        rows = await asyncio.wait_for(get_scraper().vex_events_matches(team), VEX_TIMEOUT_S)
    except Exception:
        logger.warning("VEX Events match lookup failed for %s", team, exc_info=True)
        return []
    if rows is not None:
        await redis.set(key, json.dumps(rows), ex=VEX_CACHE_TTL_S if rows else VEX_EMPTY_CACHE_TTL_S)
    return rows or []


async def _season(redis: Any, team: str, vex: dict[str, Any], refresh: bool) -> dict[str, Any] | None:
    summary = season_summary(vex)
    if summary is None:
        return None
    matches = await _vex_matches(redis, team, refresh)
    return {**summary, **(match_summary(matches) if matches else {})}


async def team_stats(
    redis: Any,
    team: str,
    profile: TeamProfile | None,
    scheduled: list[tuple[str, ScheduledMatch]],
    refresh: bool = False,
) -> dict[str, Any] | None:
    """Everything known about `team`, or None when nothing is."""
    cached = (profile.cached_stats if profile else None) or {}
    mine = [(tm, m) for tm, m in scheduled if team in m.teams]
    in_event = profile is not None or bool(mine)

    event = None
    results = results_for(team, [m for _, m in mine])
    if in_event:
        quals = [r for r in results if r["round"] == "QUAL"]
        event = {
            **record_of(results),
            "total_points": sum(r["score"] for r in quals) if quals else None,
            "rank": None, "wp": None, "ap": None, "sp": None, "awps": None, "auto_win_pct": None, "skills": None,
        }
        divisions = {(tm, str(m.division)) for tm, m in mine}
        for tm_id, division in sorted(divisions):
            rows = await _tm_cached(redis, tm_id, f"/api/rankings/{division}/QUAL", "rankings")
            row = next((r for r in rows if team in _team_numbers_in(r)), None)
            # TM ranks everyone 0-0 before they have played.
            if row and row.get("numMatches") != 0:
                event.update({k: row.get(k) for k in ("rank", "wp", "ap", "sp")})
                wp, ap, played = row.get("wp"), row.get("ap"), row.get("numMatches") or event["played"]
                if wp:  # 2 per win, 1 per tie, 1 per autonomous win point (not used by VIQRC)
                    awps = wp - 2 * (row.get("wins") or 0) - (row.get("ties") or 0)
                    event["awps"] = awps if awps >= 0 else None
                if ap and played:
                    event["auto_win_pct"] = round(100 * ap / (12 * played), 1)
        for tm_id in sorted({tm for tm, _ in mine}):
            rows = await _tm_cached(redis, tm_id, "/api/skills", "skillsRankings")
            row = next((r for r in rows if team in _team_numbers_in(r)), None)
            if row:
                event["skills"] = {
                    "rank": row.get("rank"),
                    "total": row.get("totalScore"),
                    "driver": row.get("driverHighScore"),
                    "programming": row.get("progHighScore"),
                }

    # The profile's copy is enough when the scraper got VEX Events data for it.
    stored = bool(cached.get("previous_rankings") or cached.get("awards") or cached.get("skills_rank"))
    vex: dict[str, Any] | None = cached if stored else None
    problem = None
    if refresh:
        fresh, problem = await _vex_events(redis, team, refresh=True)
        vex = fresh or vex
    elif not stored:
        # A refresh made earlier is still in Redis; this reads it or looks the team up.
        vex, problem = await _vex_events(redis, team)
    vex = vex or {}

    if not in_event and not vex:
        return None if problem is None else {"team_number": team, "in_event": False, "problem": problem,
                                             "team_name": None, "organisation": None, "location": None,
                                             "robot_name": None, "pit_location": None, "event": None,
                                             "recent": [], "season": None}
    return {
        "team_number": team,
        "team_name": cached.get("team_name") or vex.get("team_name"),
        "organisation": cached.get("organisation") or vex.get("organisation"),
        "location": cached.get("location") or vex.get("location"),
        "robot_name": (profile.robot_name if profile else None) or vex.get("robot_name"),
        "pit_location": profile.pit_location if profile else None,
        "in_event": in_event,
        "event": event,
        "recent": list(reversed(results[-RECENT_MATCHES:])),
        "season": await _season(redis, team, vex, refresh),
        "problem": problem,
    }
