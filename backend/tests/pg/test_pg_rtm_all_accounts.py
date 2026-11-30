"""The Round Turn Monitor's all-accounts file on a real Postgres: matching each NinjaTrader account to a Roundturn
account, importing them all at once, the saved links (migration 0027), and the limit of 50 active accounts
(docs/design/rtm-all-accounts-import-plan.md).

The file is made up from the real log fixture: its Lucid account (18 round turns, +$1,367.00 net in the add-on's own
figures), its Sim101 practice account (5), and Sim101's rows again under a second firm account number.
"""

from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from pg_helpers import api_client as api
from pg_helpers import make_account

from tradejournal.pg import account_links, importer
from tradejournal.pg import accounts as pg_accounts
from tradejournal.pg import settings as pg_settings

D = Decimal
FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"
LUCID = "LFE0000000000001"
TDT = "TDTEQI00000001"


def all_accounts_file() -> tuple[str, bytes]:
    header, *rows = (FIXTURES / "rtm_log_2026-11-18.csv").read_bytes().decode().splitlines()
    copied = [row.replace(",Sim101,", f",{TDT},", 1) for row in rows if row.split(",")[1] == "Sim101"]
    return ("RoundTurnExport_2026-11-18_all-accounts.csv", "\r\n".join([header, *rows, *copied, ""]).encode())


FILE = all_accounts_file()


@pytest.fixture
def pacific(conn):
    pg_settings.set_csv_timezone(conn, "America/Los_Angeles")


def matches(conn):
    _, found, _ = importer.match_log_accounts(conn, [FILE])
    return {m.name: m for m in found}


# ---- matching --------------------------------------------------------------------------------------------------------


def test_every_account_in_the_file_is_listed_with_its_days_and_net_and_practice_last(conn, pacific):
    _, found, tz_name = importer.match_log_accounts(conn, [FILE])
    assert tz_name == "America/Los_Angeles"
    assert [(m.name, m.round_turns, m.practice, m.account_id, m.how) for m in found] == [
        (LUCID, 18, False, None, None),
        (TDT, 5, False, None, None),
        ("Sim101", 5, True, None, None),
    ]
    lucid = found[0]
    assert lucid.net == D("1367.00")  # the add-on's own net, after its $28.00 of commission
    assert lucid.first_day == date(2026, 11, 17) and lucid.last_day is not None and lucid.last_day >= lucid.first_day
    assert found[1].net == found[2].net  # the same round turns under another name


def test_an_account_named_like_the_ninjatrader_account_is_suggested_ignoring_case_and_spaces(conn, pacific):
    named = make_account(conn, "tdteqi 00000001")
    found = matches(conn)
    assert (found[TDT].account_id, found[TDT].how) == (named.id, importer.MATCH_NAME)
    assert found[LUCID].account_id is None


def test_an_active_account_wins_a_name_shared_with_an_archived_one(conn, pacific):
    old = make_account(conn, TDT)
    pg_accounts.archive_account(conn, old.id, outcome="failed", ended_on=date(2026, 11, 1))
    pg_accounts.update_account(
        conn, old.id, name="TDTEQI00000001 (old)", firm=old.firm, account_type=old.account_type,
        account_size=old.account_size, starting_balance=old.starting_balance, purchase_date=old.purchase_date,
        phase=old.phase,
    )  # fmt: skip
    archived_same = make_account(conn, "Tdteqi00000001 ")
    pg_accounts.archive_account(conn, archived_same.id, outcome="failed", ended_on=date(2026, 11, 1))
    active = make_account(conn, "TDTEQI 00000001")
    assert matches(conn)[TDT].account_id == active.id


def test_the_account_holding_the_round_turns_is_found_and_a_saved_link_wins_over_it(conn, pacific):
    lucid = make_account(conn, "Lucid 12", firm="Lucid")
    importer.import_files(conn, lucid.id, [FILE], platform="round_turn_monitor", log_account=LUCID)
    assert (matches(conn)[LUCID].account_id, matches(conn)[LUCID].how) == (lucid.id, importer.MATCH_FOUND)
    other = make_account(conn, "Lucid 13", firm="Lucid")
    account_links.save(conn, {LUCID: other.id})
    assert (matches(conn)[LUCID].account_id, matches(conn)[LUCID].how) == (other.id, importer.MATCH_LINKED)


# ---- importing them all ----------------------------------------------------------------------------------------------


def test_a_batch_imports_each_account_into_its_own_with_one_import_each_and_keeps_the_links(conn, pacific):
    lucid = make_account(conn, "Lucid 12", firm="Lucid")
    tradeify = make_account(conn, "Tradeify 1", firm="Other")
    batch = importer.import_log_batch(conn, [FILE], {TDT: tradeify.id, LUCID: lucid.id})
    assert batch.fatal is None
    assert [(name, account_id, r.rows_added) for name, account_id, r in batch.reports] == [
        (LUCID, lucid.id, 18),  # the file's order, not the choice's
        (TDT, tradeify.id, 5),
    ]
    imports = conn.execute("SELECT account_id, rows_added FROM imports ORDER BY id").fetchall()
    assert [(r["account_id"], r["rows_added"]) for r in imports] == [(lucid.id, 18), (tradeify.id, 5)]
    assert account_links.links(conn) == {LUCID: lucid.id, TDT: tradeify.id}
    again = importer.import_log_batch(conn, [FILE], {LUCID: lucid.id, TDT: tradeify.id})
    assert [r.rows_added for _, _, r in again.reports] == [0, 0]  # the same file twice adds nothing
    assert [r.duplicates for _, _, r in again.reports] == [18, 5]


def test_a_batch_preview_saves_nothing(conn, pacific):
    lucid = make_account(conn, "Lucid 12", firm="Lucid")
    batch = importer.import_log_batch(conn, [FILE], {LUCID: lucid.id}, dry_run=True)
    assert [(r.rows_added, r.import_id) for _, _, r in batch.reports] == [(18, None)]
    for table in ("imports", "executions", "trades", "account_links"):
        assert conn.execute(f"SELECT count(*) AS n FROM {table}").fetchone()["n"] == 0  # noqa: S608 (fixed names)


def test_pointing_a_name_at_another_account_replaces_its_link_and_leaves_the_others(conn, pacific):
    first, second = make_account(conn, "One"), make_account(conn, "Two")
    account_links.save(conn, {LUCID: first.id, TDT: first.id})
    account_links.save(conn, {LUCID: second.id})
    assert account_links.links(conn) == {LUCID: second.id, TDT: first.id}


def test_a_batch_refuses_an_account_the_file_does_not_have_or_no_choice_at_all(conn, pacific):
    lucid = make_account(conn, "Lucid 12")
    with pytest.raises(ValueError, match="no round turns from the account LFE9"):
        importer.import_log_batch(conn, [FILE], {LUCID: lucid.id, "LFE9": lucid.id})
    with pytest.raises(ValueError, match="choose at least one"):
        importer.import_log_batch(conn, [FILE], {})


# ---- the API ---------------------------------------------------------------------------------------------------------


def post(client, path, files=(FILE,), links=None):
    data = {} if links is None else {"links": json.dumps(links)}
    return client.post(path, data=data, files=[("file", (name, body, "text/csv")) for name, body in files])


@pytest.fixture
def ids(db, alice):
    with db.tenant_session(alice) as conn:
        pg_settings.set_csv_timezone(conn, "America/Los_Angeles")
        return make_account(conn, "Lucid 12", firm="Lucid").id, make_account(conn, "Tradeify 1").id


def test_the_api_matches_previews_and_imports_then_matches_by_the_saved_links(db, alice, ids):
    lucid, tradeify = ids
    client = api(db, alice)
    found = post(client, "/api/v1/imports/round-turn-monitor/accounts")
    assert found.status_code == 200, found.text
    body = found.json()
    assert body["fatal"] is None and body["time_zone"] == "America/Los_Angeles"
    assert [(a["name"], a["round_turns"], a["practice"], a["account_id"]) for a in body["accounts"]] == [
        (LUCID, 18, False, None),
        (TDT, 5, False, None),
        ("Sim101", 5, True, None),
    ]
    assert body["accounts"][0]["net"] == "1367.00" and body["accounts"][0]["first_day"] == "2026-11-17"

    links = [{"log_account": LUCID, "account_id": lucid}, {"log_account": TDT, "account_id": tradeify}]
    preview = post(client, "/api/v1/imports/round-turn-monitor/batch-preview", links=links)
    assert preview.status_code == 200, preview.text
    assert preview.json()["dry_run"] is True
    assert [
        (a["log_account"], a["account"]["id"], a["rows_added"], a["import_id"]) for a in preview.json()["accounts"]
    ] == [
        (LUCID, lucid, 18, None),
        (TDT, tradeify, 5, None),
    ]
    assert preview.json()["accounts"][0]["commissions"][0]["file_total"] == "28.00"
    assert client.get("/api/v1/imports").json() == []

    done = post(client, "/api/v1/imports/round-turn-monitor/batch", links=links)
    assert done.status_code == 201, done.text
    assert all(a["import_id"] for a in done.json()["accounts"])
    assert sorted(r["account"]["id"] for r in client.get("/api/v1/imports").json()) == sorted([lucid, tradeify])

    again = post(client, "/api/v1/imports/round-turn-monitor/accounts").json()["accounts"]
    assert [(a["account_id"], a["how"]) for a in again] == [(lucid, "linked"), (tradeify, "linked"), (None, None)]


def test_the_api_refuses_bad_choices_in_words(db, alice, ids):
    lucid, _ = ids
    client = api(db, alice)
    path = "/api/v1/imports/round-turn-monitor/batch"
    twice = [{"log_account": LUCID, "account_id": lucid}, {"log_account": LUCID, "account_id": lucid}]
    assert post(client, path, links=twice).json()["detail"] == (
        "Each NinjaTrader account can go into one Roundturn account only."
    )
    response = client.post(path, data={"links": "not json"}, files=[("file", FILE + ("text/csv",))])
    assert response.status_code == 422 and "could not be read" in response.json()["detail"]
    missing = post(client, path, links=[{"log_account": "LFE9", "account_id": lucid}])
    assert (
        missing.status_code == 422 and missing.json()["detail"] == "This file has no round turns from the account LFE9."
    )
    from helpers import SAMPLE, fixture_bytes

    tradovate = post(client, path, files=[("performance.csv", fixture_bytes(SAMPLE))], links=[])
    assert tradovate.status_code == 422 and "Tradovate" in tradovate.json()["detail"]
    assert client.get("/api/v1/imports").json() == []


def test_someone_elses_account_is_not_found_and_nothing_is_imported(db, alice, bob, ids):
    lucid, _ = ids
    with db.tenant_session(bob) as conn:
        bobs = make_account(conn, "Bob's").id
    client = api(db, alice)
    links = [{"log_account": LUCID, "account_id": lucid}, {"log_account": TDT, "account_id": bobs}]
    assert post(client, "/api/v1/imports/round-turn-monitor/batch", links=links).status_code == 404
    assert client.get("/api/v1/imports").json() == []
    with db.tenant_session(alice) as conn:
        assert account_links.links(conn) == {}
    with db.tenant_session(bob) as conn:
        assert account_links.links(conn) == {}  # and Bob's links are his own: none were made


# ---- the limit of 50 active accounts ---------------------------------------------------------------------------------


def test_a_51st_active_account_is_refused_and_archiving_one_makes_room(conn):
    made = [make_account(conn, f"Account {n}") for n in range(pg_accounts.MAX_ACTIVE_ACCOUNTS)]
    with pytest.raises(ValueError, match="50 active accounts"):
        make_account(conn, "One too many")
    pg_accounts.archive_account(conn, made[0].id, outcome="failed", ended_on=date(2026, 11, 1))
    make_account(conn, "Now there is room")
    with pytest.raises(ValueError, match="50 active accounts"):
        pg_accounts.restore_account(conn, made[0].id)  # restoring it would make 51
    pg_accounts.restore_account(conn, made[1].id)  # an active account restored is no change


def test_the_api_says_why_a_51st_account_is_refused(db, alice):
    with db.tenant_session(alice) as conn:
        for n in range(pg_accounts.MAX_ACTIVE_ACCOUNTS):
            make_account(conn, f"Account {n}")
    response = api(db, alice).post(
        "/api/v1/accounts",
        json={
            "name": "One too many",
            "firm": "Apex",
            "account_type": "evaluation",
            "account_size": "50000",
            "starting_balance": "50000",
            "purchase_date": "2026-11-01",
            "phase": None,
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"].startswith("You already have 50 active accounts, the most allowed.")
