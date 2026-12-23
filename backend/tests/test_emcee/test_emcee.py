"""The emcee page API (`routers/emcee.py`, `modules/emcee/`)."""
from __future__ import annotations

import json
import uuid

import pytest
from fakeredis import aioredis as fake_aioredis
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.core import field_state
from backend.core.brand import REDIS_PREFIX
from backend.core.security import generate_prompter_token
from backend.core.settings import settings
from backend.models.agenda import AgendaItem
from backend.models.capture import CaptureMoment, CaptureRecording
from backend.models.integration import IntegrationInstance
from backend.models.team import TeamProfile
from backend.models.timer import EmceeMessage, TimerInstance
from backend.modules.emcee import stats

pytestmark = pytest.mark.asyncio


class FakeScraper:
    """Stands in for TM REST and VEX Events."""

    def __init__(self) -> None:
        self.vex: dict | None = None
        self.vex_calls: list[str] = []

    async def vex_events_team(self, team):
        self.vex_calls.append(team)
        if self.vex is None:
            return None
        return dict(self.vex.get(team, {}))

    async def vex_events_matches(self, team):
        if self.vex is None:
            return None
        return [{"elim": False, "score": 40, "against": 20}, {"elim": True, "score": 10, "against": 30}]

    async def tm_list(self, tm_id, path, envelope):
        if "rankings" in path and envelope == "rankings":
            return [{"rank": 2, "numMatches": 1, "wp": 2, "ap": 1, "sp": 9, "alliance": {"teams": [{"number": "111A"}]}}]
        return [{"number": "111A", "rank": 3, "totalScore": 50, "driverHighScore": 30, "progHighScore": 20}]


def _match(n, red, blue, score=None, state="UNPLAYED"):
    return {
        "finalScore": score,
        "matchInfo": {
            "timeScheduled": 1000 + n,
            "state": "SCORED" if score else state,
            "alliances": [{"teams": [{"number": t} for t in red]}, {"teams": [{"number": t} for t in blue]}],
            "matchTuple": {"division": 1, "session": 0, "round": "QUAL", "instance": 1, "match": n},
        },
    }


@pytest.fixture
async def env(monkeypatch):
    from backend.core.db import get_db
    from backend.core.dependencies import CurrentPrincipal, get_current_principal
    from backend.core.redis import get_redis
    from backend.main import create_app

    engine = create_async_engine(settings.POSTGRES_DSN, future=True)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    redis = fake_aioredis.FakeRedis(decode_responses=True)
    fake = FakeScraper()
    monkeypatch.setattr(stats, "get_scraper", lambda: fake)

    suffix = uuid.uuid4().hex[:8]
    tm_a, tm_b = f"vex_tm.a_{suffix}", f"vex_tm.b_{suffix}"
    timer_id = f"timer.emcee_{suffix}"
    async with factory() as s:
        saved_tm = list((await s.execute(select(IntegrationInstance).where(IntegrationInstance.domain == "vex_tm"))).scalars())
        for row in saved_tm:
            await s.delete(row)
        for entity, field_set in ((tm_a, 1), (tm_b, 2)):
            s.add(IntegrationInstance(entity_id=entity, domain="vex_tm", display_name=entity, config={"field_set_id": field_set}))
        timer = TimerInstance(entity_id=timer_id, display_name="Emcee", field_set_id=1)
        s.add(timer)
        await s.commit()
        await s.refresh(timer)

    schedule = {"divisions": [{"id": 1, "matches": [
        _match(1, ["111A", "222B"], ["333C", "444D"], [30, 10]),
        _match(2, ["111A", "333C"], ["222B", "444D"]),
        _match(3, ["222B", "333C"], ["111A", "444D"]),
    ]}]}
    await redis.set(REDIS_PREFIX + f"tm:{tm_a}:schedule", json.dumps(schedule))

    app = create_app()

    async def _db():
        async with factory() as session:
            yield session

    state = {"principal": None}
    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_redis] = lambda: redis
    app.dependency_overrides[get_current_principal] = lambda: state["principal"]

    token = generate_prompter_token(timer.entity_id, timer.token_nonce)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield {
            "client": client, "factory": factory, "redis": redis, "scraper": fake, "timer": timer_id,
            "tm_a": tm_a, "tm_b": tm_b, "suffix": suffix, "q": {"token": token},
            "base": f"/api/v1/public/emcee/{timer_id}",
            "login": lambda *perms: state.update(principal=CurrentPrincipal(subject="t", permissions=set(perms))),
            "logout": lambda: state.update(principal=None),
        }

    async with factory() as s:
        await s.execute(delete(EmceeMessage).where(EmceeMessage.timer_entity_id == timer_id))
        await s.execute(delete(TimerInstance).where(TimerInstance.entity_id == timer_id))
        await s.execute(delete(IntegrationInstance).where(IntegrationInstance.entity_id.in_([tm_a, tm_b])))
        for row in saved_tm:
            s.add(IntegrationInstance(entity_id=row.entity_id, domain=row.domain, display_name=row.display_name,
                                      config=row.config, enabled=row.enabled))
        await s.execute(delete(TeamProfile).where(TeamProfile.team_number.in_(["111A"])))
        await s.execute(delete(CaptureRecording).where(CaptureRecording.match_type == f"T{suffix}"))
        await s.commit()
    await engine.dispose()


def _assigned(n, field_id=1):
    return {
        "type": "fieldMatchAssigned",
        "payload": {"fieldID": field_id, "divisionId": 1, "matchNum": n, "round": "QUAL",
                    "match": {"division": 1, "session": 0, "round": "QUAL", "instance": 1, "match": n}},
    }


async def _assign(env, tm, n, field_id=1, ts=1.0):
    await field_state.record(env["redis"], {**_assigned(n, field_id), "entity_id": tm, "timestamp": ts})


@pytest.mark.parametrize("path", ["matches", "teams", "teams/111A", "agenda", "messages", "replay"])
async def test_every_read_needs_the_page_token(env, path):
    assert (await env["client"].get(f"{env['base']}/{path}")).status_code == 403
    assert (await env["client"].get(f"{env['base']}/{path}", params={"token": "no"})).status_code == 403


async def test_current_and_next_match_follow_the_field_set(env):
    c = env["client"]
    out = (await c.get(f"{env['base']}/matches", params=env["q"])).json()
    assert out["current"] is None and out["next"]["label"] == "Q2" and len(out["schedule"]) == 3

    await _assign(env, env["tm_a"], 2, field_id=3)  # any field of the set counts
    await _assign(env, env["tm_b"], 3, field_id=1, ts=9.0)  # another field set, same fieldID
    out = (await c.get(f"{env['base']}/matches", params=env["q"])).json()
    assert out["current"]["label"] == "Q2" and out["next"]["label"] == "Q3"
    assert out["schedule"][0]["score"] == [30, 10]


async def test_team_stats_from_tm_and_the_stored_profile(env):
    async with env["factory"]() as s:
        await s.execute(delete(TeamProfile).where(TeamProfile.team_number == "111A"))
        s.add(TeamProfile(team_number="111A", robot_name="Bolt", cached_stats={
            "team_name": "Gears",
            "previous_rankings": [
                {"rank": 1, "wins": 4, "losses": 1, "ties": 0, "ap": 20, "average_points": 40, "high_score": 60, "event": {"name": "One"}},
                {"rank": 5, "wins": 1, "losses": 4, "ties": 0, "ap": 0, "average_points": 20, "high_score": 35, "event": {"name": "Two"}},
            ],
            "awards": [{"title": "Design Award", "event": {"name": "One"}}],
            "skills_rank": 7,
        }))
        await s.commit()
    out = (await env["client"].get(f"{env['base']}/teams/111a", params=env["q"])).json()
    assert out["team_name"] == "Gears" and out["robot_name"] == "Bolt"
    assert out["event"]["wins"] == 1 and out["event"]["avg_score"] == 30 and out["event"]["rank"] == 2
    assert out["event"]["skills"]["total"] == 50
    season = out["season"]
    assert (season["wins"], season["losses"], season["win_pct"]) == (5, 5, 50)
    assert season["avg_qual_rank"] == 3 and season["avg_score"] == 30 and season["high_score"] == 60
    assert season["awards"][0]["title"] == "Design Award"
    assert env["scraper"].vex_calls == []  # stored data is enough
    assert out["event"]["auto_win_pct"] == 8.3 and out["event"]["total_points"] == 30
    assert season["auto_win_pct"] == 16.7 and season["avg_high_score"] == 47.5
    assert "match_record" not in season  # no token, so no season matches

    env["scraper"].vex = {"111A": {"awards": [{"title": "Fresh"}]}}
    out = (await env["client"].get(f"{env['base']}/teams/111A", params={**env["q"], "refresh": "true"})).json()
    assert env["scraper"].vex_calls == ["111A"] and out["season"]["awards"][0]["title"] == "Fresh"
    assert out["season"]["match_record"] == {"wins": 1, "losses": 1, "ties": 0}
    assert out["season"]["avg_margin"] == 0 and out["season"]["recent"][0]["result"] == "L"
    await env["client"].get(f"{env['base']}/teams/111A", params={**env["q"], "refresh": "true"})
    assert env["scraper"].vex_calls == ["111A"]  # one refresh a minute


async def test_lookup_of_a_team_outside_the_event(env):
    c, scraper = env["client"], env["scraper"]
    resp = await c.get(f"{env['base']}/teams/999Z", params=env["q"])
    assert resp.json()["problem"] == "no_token"  # say why there is nothing to show
    scraper.vex = {}
    assert (await c.get(f"{env['base']}/teams/999Y", params=env["q"])).status_code == 404
    scraper.vex = {"999Z": {"team_name": "Visitors", "awards": [{"title": "Judges"}], "previous_rankings": []}}
    out = (await c.get(f"{env['base']}/teams/999Z", params=env["q"])).json()
    assert out["in_event"] is False and out["event"] is None and out["team_name"] == "Visitors"
    calls = len(scraper.vex_calls)
    await c.get(f"{env['base']}/teams/999Z", params=env["q"])
    assert len(scraper.vex_calls) == calls  # cached
    assert (await c.get(f"{env['base']}/teams/not-a-team!", params=env["q"])).status_code == 422
    # A team in the schedule still shows event figures without a VEX Events token.
    scraper.vex = None
    out = (await c.get(f"{env['base']}/teams/444D", params=env["q"])).json()
    assert out["in_event"] and out["season"] is None and out["problem"] == "no_token"


async def test_agenda_and_team_list(env):
    async with env["factory"]() as s:
        item = AgendaItem(scope="day", start_time="09:00", title=f"Opening {env['suffix']}", position=0)
        s.add(item)
        await s.commit()
    try:
        rows = (await env["client"].get(f"{env['base']}/agenda", params=env["q"])).json()
        assert any(r["title"] == item.title for r in rows)
        teams = (await env["client"].get(f"{env['base']}/teams", params=env["q"])).json()
        assert {"111A", "444D"} <= {t["team_number"] for t in teams}
    finally:
        async with env["factory"]() as s:
            await s.execute(delete(AgendaItem).where(AgendaItem.id == item.id))
            await s.commit()


async def test_messages_are_sent_read_acknowledged_and_deleted(env):
    c, staff = env["client"], f"/api/v1/timers/{env['timer']}/messages"
    assert (await c.post(staff, json={"text": "hi"})).status_code == 401
    env["login"]("prompter:view")
    assert (await c.post(staff, json={"text": "hi"})).status_code == 403
    env["login"]("prompter:view", "prompter:edit")
    assert (await c.post(staff, json={"text": "   "})).status_code == 422
    assert (await c.post("/api/v1/timers/timer.nope/messages", json={"text": "hi"})).status_code == 404
    pubsub = env["redis"].pubsub()
    await pubsub.subscribe(REDIS_PREFIX + "events")
    sent = (await c.post(staff, json={"text": " Stall for two minutes ", "urgent": True})).json()
    assert sent["text"] == "Stall for two minutes" and sent["urgent"]
    events = [await pubsub.get_message(ignore_subscribe_messages=True, timeout=1) for _ in range(3)]
    assert any(e and json.loads(e["data"])["type"] == "emcee_message" for e in events)
    env["logout"]()

    rows = (await c.get(f"{env['base']}/messages", params=env["q"])).json()
    assert [r["id"] for r in rows] == [sent["id"]] and rows[0]["acknowledged_at"] is None
    acked = (await c.post(f"{env['base']}/messages/{sent['id']}/ack", params=env["q"])).json()
    assert acked["acknowledged_at"]
    assert (await c.post(f"{env['base']}/messages/{uuid.uuid4()}/ack", params=env["q"])).status_code == 404

    env["login"]("prompter:edit")
    assert (await c.delete(f"{staff}/{sent['id']}")).status_code == 204
    env["login"]("prompter:view")
    assert (await c.get(staff)).json() == []


async def _recording(env, n, key):
    async with env["factory"]() as s:
        row = CaptureRecording(match_key=key, match_type=f"T{env['suffix']}", match_number=str(n), status="READY",
                               object_key=f"x/{n}.mp4", teams=["111A"])
        row.moments.append(CaptureMoment(number=1, length_s=5, status="READY", object_key=f"x/{n}-1.mp4"))
        s.add(row)
        await s.commit()
        return str(row.id), str(row.moments[0].id)


async def test_replay_is_scoped_to_the_field_set_and_needs_a_sign_in(env, monkeypatch):
    from backend.modules.media import s3

    async def _url(key, expires_in=0):
        return f"https://store.invalid/{key}"

    monkeypatch.setattr(s3, "generate_presigned_url", _url)
    c, q = env["client"], env["q"]
    mine_key = f"1:0:QUAL:1:{env['suffix']}"
    await field_state.record(env["redis"], {
        "type": "fieldMatchAssigned", "entity_id": env["tm_a"], "timestamp": 1,
        "payload": {"fieldID": 1, "match": {"division": 1, "session": 0, "round": "QUAL", "instance": 1, "match": env["suffix"]}},
    })
    rec, moment = await _recording(env, 1, mine_key)
    other, _ = await _recording(env, 2, f"1:0:QUAL:1:other{env['suffix']}")

    out = (await c.get(f"{env['base']}/replay", params=q)).json()
    assert [r["id"] for r in out["recordings"]] == [rec] and out["scoped"] and not out["can_control"]
    everything = (await c.get(f"{env['base']}/replay", params={**q, "all_fields": "true"})).json()
    assert {rec, other} <= {r["id"] for r in everything["recordings"]}

    play = {"kind": "moment", "id": moment, "rate": 0.5}
    assert (await c.post(f"{env['base']}/replay/play", params=q, json=play)).status_code == 401
    env["login"]("prompter:view")
    assert (await c.post(f"{env['base']}/replay/play", params=q, json=play)).status_code == 403
    env["login"]("prompter:control")
    assert (await c.post(f"{env['base']}/replay/play", json=play)).status_code == 403  # token still needed
    assert (await c.post(f"{env['base']}/replay/control", params=q, json={"action": "pause"})).status_code == 409
    assert (await c.post(f"{env['base']}/replay/play", params=q, json=play)).status_code == 200
    assert (await c.post(f"{env['base']}/replay/control", params=q, json={"action": "pause"})).status_code == 200
    out = (await c.get(f"{env['base']}/replay", params=q)).json()
    assert out["player"]["playing"] and out["player"]["paused"] and "url" not in out["player"]
    assert out["can_control"] and not out["can_switch_video"]
    env["login"]("prompter:control", "video:control", "integrations:read")
    assert (await c.get(f"{env['base']}/replay", params=q)).json()["can_switch_video"]
    # No capture agent connected.
    assert (await c.post(f"{env['base']}/replay/mark", params=q, json={"length_s": 5})).status_code == 503


async def test_mark_refuses_another_field_sets_recording(env):
    async with env["factory"]() as s:
        s.add(CaptureRecording(match_key=f"9:9:{env['suffix']}", match_type=f"T{env['suffix']}", match_number="9",
                               status="RECORDING", teams=[]))
        await s.commit()
    env["login"]("prompter:control")
    resp = await env["client"].post(f"{env['base']}/replay/mark", params=env["q"], json={"length_s": 5})
    assert resp.status_code == 409 and "another field set" in resp.json()["detail"]


async def test_cue_changes_and_messages_reach_the_open_page(monkeypatch):
    from backend.routers import ws
    from backend.routers.ws import ConnectionManager

    # The module-wide engine may belong to an earlier test's event loop.
    engine = create_async_engine(settings.POSTGRES_DSN, future=True)
    monkeypatch.setattr(ws, "async_session_factory", async_sessionmaker(bind=engine))

    manager = ConnectionManager(fake_aioredis.FakeRedis(decode_responses=True))
    got: list[dict] = []

    class Socket:
        async def accept(self):
            pass

        async def send_json(self, message):
            got.append(message)

    await manager.connect("timer.x", Socket())
    await manager._dispatch({"type": "emcee_message", "entity_id": "timer.x", "payload": {"action": "sent"}})
    await manager._dispatch({"type": "emcee_cues", "entity_id": "timer.x", "payload": {}})
    assert [m["type"] for m in got] == ["emcee_message", "cues"]
    assert got[1]["payload"] == {"active": None, "next": None}
    await engine.dispose()


async def test_match_controls_name_the_field_sets_tm_and_need_tm_control(env):
    c, q, url = env["client"], env["q"], f"{env['base']}/controls"
    assert (await c.get(url)).status_code == 403  # token needed
    out = (await c.get(url, params=q)).json()
    assert out == {"tm_entity_id": env["tm_a"], "audience": None, "signed_in": False, "can_control": False}

    await field_state.record(env["redis"], {
        "type": "audienceDisplayChanged", "entity_id": env["tm_a"], "timestamp": 1,
        "payload": {"display": "IN_MATCH"},
    })
    env["login"]("prompter:control")
    out = (await c.get(url, params=q)).json()
    assert out["audience"] == "IN_MATCH" and out["signed_in"] and not out["can_control"]
    env["login"]("tm:control")
    assert (await c.get(url, params=q)).json()["can_control"]


def test_a_single_viqrc_score_is_kept_and_read_as_one_score():
    from backend.modules.notifications.logic import parse_division, score_text

    [match] = parse_division(1, [_match(1, ["111A"], ["222B"], [85])])
    assert match.final_score == (85, 85) and match.teamwork
    assert score_text(match)[1] == "Score 85  |  111A, 222B"


async def test_the_page_is_told_the_program(env):
    out = (await env["client"].get(f"{env['base']}/matches", params=env["q"])).json()
    assert out["program"] == "V5RC"
