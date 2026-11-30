"""Importing exports (Tradovate's Performance report, TradeSea's Orders pages, the Round Turn Monitor's log from
NinjaTrader, and Roundturn's own import file for any other platform): what the files would do, what an import did, and
what undoing one would remove."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import Field

from .base import ApiModel
from .journal import AccountRefOut, RowId
from .money import Money

PairStatus = Literal["new", "duplicate", "other_account"]
Platform = Literal["tradovate", "tradesea", "round_turn_monitor", "other"]


class ImportIssueOut(ApiModel):
    """A line of the file that could not be used, numbered the way a spreadsheet numbers it."""

    line: int
    message: str


class PreviewRowOut(ApiModel):
    """One fill pair as the file states it: times are written the way the file writes them, in the CSV timezone."""

    line: int
    status: PairStatus
    account: str | None  # for `other_account`: the account the pair is already stored under
    symbol: str
    bought_at: str
    sold_at: str
    qty: int
    buy_price: Money
    sell_price: Money
    pnl: Money


class OpenPositionOut(ApiModel):
    """Contracts still held after the last order of a contract: held overnight, or an order the export left out."""

    symbol: str
    direction: Literal["long", "short"]
    qty: int
    since: str  # when the oldest was opened, written like the rows' times


class CommissionCheckOut(ApiModel):
    """One contract's commission in the files, beside what the account's own fee setting charges for the same
    contracts. Roundturn uses the setting, so the two should match."""

    root: str  # "NQ"
    round_trips: Money  # contracts bought plus contracts sold, halved (a position still open leaves a half)
    file_total: Money
    file_rate: (
        Money  # the files' commission per contract, round trip (the log's usual rate, for the Round Turn Monitor)
    )
    schedule_rate: Money  # the account's setting for this contract (or its rate for any other contract)
    schedule_total: Money  # what the setting charges for the same round trips


class LogAccountOut(ApiModel):
    """One account in the Round Turn Monitor's log, which holds every account NinjaTrader tracks."""

    name: str  # as NinjaTrader names it: the firm's account number, or Sim101
    round_turns: int
    practice: bool  # NinjaTrader's practice account (Sim101, Playback101): only picked when the log has nothing else
    here: int  # round turns already in the account being imported into
    elsewhere: str | None  # another account that already holds some of its round turns


class ImportPreviewOut(ApiModel):
    """What importing the files would do, worked out without saving anything. Mirrors `FileImportReport`.

    For Tradovate, a row is a fill pair (a buy matched to a sell). For TradeSea, a row is a filled order; for the Round
    Turn Monitor and Roundturn's own import file (`other`), a round turn. The table shows the fill pairs either makes."""

    platform: Platform
    recognised: bool = False  # the platform was told from the files' header row (`platform=auto`)
    suggested_platform: Platform | None = None  # refused because the files look like this other platform's
    file_name: str  # the files' names, joined
    file_count: int = 1
    file_bytes: int
    fatal: str | None  # the whole import was refused (wrong kind of export, empty): a reason in words
    rows_parsed: int
    rows_added: int
    duplicates: int  # already stored in this account
    duplicates_in_file: int  # repeated within the file (TradeSea: on more than one page)
    duplicates_other_accounts: dict[str, int]  # stored under another account, by account name (left alone)
    matches_other_accounts: dict[str, int] = {}  # TradeSea: the same orders in another account (copy trading), stored
    skipped_by_status: dict[str, int] = {}  # TradeSea: orders that did not fill, by status ("cancelled": 4)
    one_page: bool = False  # TradeSea: every file is exactly one page of 10 orders, so a page may be missing
    open_positions: list[OpenPositionOut] = []  # TradeSea: contracts still held after the last order
    file_commission: Money | None = None  # TradeSea: the files' own commission total
    commissions: list[CommissionCheckOut] = []  # TradeSea: the same, by contract, beside the account's fee setting
    time_zone: str = ""  # the zone the times were read in: the file's own ("PST") or the CSV time zone setting
    # The Round Turn Monitor: the log's accounts, and the one read. With no account read, `fatal` asks for a choice.
    log_accounts: list[LogAccountOut] = []
    log_account: str | None = None
    # Roundturn's own import file (`other`): the file's own totals over the round turns that can be imported (new or
    # already stored; refused rows left out), for the trader to check against their platform's statement, and the
    # dates they span as the file wrote them.
    file_gross: Money | None = None
    file_fees: Money | None = None
    file_net: Money | None = None
    first_day: date | None = None
    last_day: date | None = None
    errors: list[ImportIssueOut]
    warnings: list[ImportIssueOut]
    trades_built: int  # trades the new rows would create or extend
    trades_changed: int = 0  # trades already stored that would change (extended, or merged into another)
    trades_removed: int = 0  # TradeSea: trades already stored that would be left with no fill pair, and deleted
    rows: list[PreviewRowOut]  # the first rows, for the table
    rows_shown_limit: int


class ImportRecordOut(ApiModel):
    id: RowId
    platform: Platform
    imported_at: datetime
    file_name: str
    account: AccountRefOut
    rows_added: int
    trades_built: int
    undone_at: datetime | None


class UndoPreviewOut(ApiModel):
    """What undoing an import removes (or, after the undo, removed). Mirrors `UndoReport`."""

    import_id: RowId
    rows_removed: int
    rows_kept: int  # still contained in another import
    trades_removed: int
    trades_with_journal_removed: int  # removed trades that had notes, tags or screenshots
    trades_changed: int


# ---- the Round Turn Monitor's all-accounts file (docs/design/rtm-all-accounts-import-plan.md) ------------------------

MatchHow = Literal["linked", "found", "name"]


class LogMatchOut(ApiModel):
    """One NinjaTrader account in the file, and the Roundturn account it most likely goes into."""

    name: str  # as NinjaTrader names it: the firm's account number, or Sim101
    round_turns: int
    practice: bool  # NinjaTrader's practice account (Sim101, Playback101): the page leaves it out unless chosen
    first_day: date | None  # the trading days of its round turns
    last_day: date | None
    net: Money  # the file's own net result: gross less the file's commission
    account_id: RowId | None  # the suggestion; None: no match yet
    # Why: a link saved by an earlier import, the account that already holds its round turns, or the same name.
    how: MatchHow | None


class LogMatchesOut(ApiModel):
    """Every NinjaTrader account in a Round Turn Monitor file, each with a suggested Roundturn account. Nothing saved."""

    file_name: str
    file_count: int
    fatal: str | None  # the whole file was refused: a reason in words
    time_zone: str  # the CSV time zone setting the times were read in
    accounts: list[LogMatchOut]


class BatchLinkIn(ApiModel):
    """One NinjaTrader account of the file and the Roundturn account it goes into."""

    log_account: str = Field(min_length=1, max_length=200)
    account_id: RowId


class BatchAccountOut(ApiModel):
    """What importing one NinjaTrader account into its Roundturn account would do (preview) or did (import)."""

    log_account: str
    account: AccountRefOut
    import_id: RowId | None  # None for a preview
    rows_parsed: int
    rows_added: int
    duplicates: int  # already stored in this account
    duplicates_in_file: int
    errors: list[ImportIssueOut]
    warnings: list[ImportIssueOut]
    trades_built: int
    trades_changed: int
    trades_removed: int
    file_commission: Money | None
    commissions: list[CommissionCheckOut]  # the file's commission by contract, beside the account's fee setting


class BatchImportOut(ApiModel):
    """An all-accounts import: one entry per NinjaTrader account chosen, in the file's order."""

    dry_run: bool
    file_name: str
    time_zone: str
    accounts: list[BatchAccountOut]
