"""Account links: which Roundturn account an outside account name goes into (migration 0027).

A Round Turn Monitor file can hold several NinjaTrader accounts ("LFE0000000000001"). The first all-accounts import asks the
trader which Roundturn account each one goes into, and the answer is kept here, so the next file matches on its own,
whatever the trader named the Roundturn account (docs/design/rtm-all-accounts-import-plan.md, decision A1).

Every function takes a connection from ``Database.tenant_session``, so row-level security limits it to one user's rows.
"""

from __future__ import annotations

from collections.abc import Mapping

import psycopg

ROUND_TURN_MONITOR = "round_turn_monitor"
PLATFORMS = (ROUND_TURN_MONITOR,)


def links(conn: psycopg.Connection, platform: str = ROUND_TURN_MONITOR) -> dict[str, int]:
    """Every saved link of a platform: outside account name -> Roundturn account id."""
    return {
        row["external_name"]: row["account_id"]
        for row in conn.execute(
            "SELECT external_name, account_id FROM account_links WHERE platform = %s ORDER BY external_name",
            (platform,),
        )
    }


def save(conn: psycopg.Connection, chosen: Mapping[str, int], platform: str = ROUND_TURN_MONITOR) -> None:
    """Keep these links, replacing any earlier link of the same names. Links of other names are left alone."""
    if platform not in PLATFORMS:
        raise ValueError(f"unknown platform {platform!r}")
    if not chosen:
        return
    names = list(chosen)
    conn.execute(
        """INSERT INTO account_links (platform, external_name, account_id)
           SELECT %s, name, account_id FROM unnest(%s::text[], %s::bigint[]) AS chosen (name, account_id)
           ON CONFLICT (user_id, platform, external_name)
           DO UPDATE SET account_id = EXCLUDED.account_id, updated_at = now()
           WHERE account_links.account_id IS DISTINCT FROM EXCLUDED.account_id""",
        (platform, names, [chosen[name] for name in names]),
    )
