# Round Turn Monitor: importing an all-accounts file

Written 2026-11-30. Status: built on branch `app/rtm-all-accounts-import` (2026-11-30), not merged. The owner's decisions are in section 2.

## 1. What exists today

- The Round Turn Monitor add-on (for NinjaTrader 8) writes `RoundTurnLog.csv`. Its Export button writes the same 22
  columns for one account or for all accounts (`RoundTurnExport_<date>_all-accounts.csv`). The importer already
  recognises both by their columns (`backend/tradejournal/platforms/round_turn_monitor.py`).
- One import goes into the one Roundturn account picked on the Import page. Only one NinjaTrader account from the file is
  taken (`LogAccountPicker.tsx`). The other accounts' rows are left behind.
- Nothing stores which NinjaTrader account belongs to which Roundturn account. The importer infers it from where that
  account's round turns were imported before (`log_accounts` and `default_log_account` in `pg/importer.py`).
- The "Add account" pop-up (`AddAccountDialog` in `features/accounts/AccountDialogs.tsx`) is already opened from the
  Import page.

## 2. Owner decisions (2026-11-30)

| # | Question | Decision |
|---|---|---|
| A1 | Save the links between NinjaTrader accounts and Roundturn accounts? | **Yes.** Once linked, a Roundturn account can have any name and still match on the next file. |
| A2 | How is a new account created from the match table? | **The existing "Add account" pop-up** (name, firm, stage, size, starting balance, purchase date, fees), with the name pre-filled from the NinjaTrader account. No page change. |
| A3 | A file with only one NinjaTrader account? | **The current single-account flow**, unchanged. Practice accounts (Sim101) do not count, so the usual log of one firm account plus Sim101 keeps the single-account flow. |
| A4 | Account limit? | **50 active (not archived) accounts per user.** Applies everywhere accounts are created, not only here. |

## 3. Flow

1. **Drop or choose the file.** It is recognised by its columns. If it holds more than one NinjaTrader account (an
   all-accounts Export, or the full log), the page shows the match table. One account: the current flow (A3).
2. **Match table.** One row per NinjaTrader account: name, round turns, dates, net P&L (profit and loss), the Roundturn
   account it goes into, and a status (Linked, Found, Suggested, New, Skip). The app's suggestion, first match wins:
   1. A saved link (A1). Status **Linked**.
   2. The Roundturn account that already holds this account's round turns. Status **Found**.
   3. A Roundturn account whose name equals the NinjaTrader account name (ignoring case and spaces). Status **Suggested**.
   4. Nothing: status **New**.

   Each row's dropdown has the active accounts, **Create a new account…** (opens the pop-up, A2) and **Skip**. Practice
   accounts (Sim101, Playback101, Backtest) start on Skip.
3. **Checks before going on.**
   - Each NinjaTrader account goes into one Roundturn account only.
   - Two NinjaTrader accounts into one Roundturn account: allowed after a warning.
   - An archived account linked earlier is shown as archived. The trader links it anyway or picks an active one.
   - A Roundturn account that follows a leader in a copy-trading group gets a warning, because its trades already come
     from the leader.
   - Creating accounts past the limit (A4) is refused in words, with the count.
4. **Preview.** Per account: round turns to add, already there, errors, the fee check. Totals for the file. An account
   with errors does not block the others.
5. **Import.** One import record per NinjaTrader account, so each can be undone on its own as today. The links used are
   saved (A1); a skip is not saved, so a skipped account shows as New on the next file. A shared batch id (for a later
   "undo this whole file") is left for later: it needs a column on `imports`.

New accounts are created by the pop-up when the trader saves it (as everywhere else), so they get the standard starting
fees and exist even if the import is then cancelled.

## 4. Build pieces

1. **Migration 0027** (production change: needs the owner's yes before it is applied).
   - `account_links`: user, platform (`round_turn_monitor`), external account name, Roundturn account id, created and
     updated times. Unique per user, platform and external name. Row-level security like the other user tables.
2. **Account limit (A4):** `create_account` refuses a 51st active account with a clear message. Unarchiving past the
   limit is refused too. The front end shows the message.
3. **Backend endpoints:**
   - `POST /imports/batch-preview`: reads the file once, returns each NinjaTrader account with its suggested Roundturn
     account and status, then a preview per chosen pair.
   - `POST /imports/batch`: takes the pairs, imports each through the existing per-account import in one transaction,
     saves the links.
   - Links: list, change and remove (for a later settings screen; the match table changes them by importing).
4. **Front end:** the match table, the pop-up with the name pre-filled, the batch preview, the result summary; demo mode
   (`lib/demo/imports.ts`) gets the same flow.
5. **Tests:** a made-up all-accounts fixture (no real account numbers), backend unit and Postgres tests, front-end tests,
   then the full backend suite before pushing.

## 5. Open points

- Remember skips too (so Sim101 or a closed account stays skipped)? Not built.
- A screen to see or remove saved links. Not built.

- The help page and `roundturn.app/docs/import/` text for the all-accounts file.
