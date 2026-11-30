import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetDemoAccounts } from '../../lib/demo/accounts'
import { resetDemoImports } from '../../lib/demo/imports'
import { demoSource } from '../../lib/demo/source'
import type { BatchAccount, BatchImport, ImportPreview, LogAccount, LogMatch, LogMatches } from '../../lib/data/model'
import { openApp, stubApi } from '../../test-utils'

/*
 * The Round Turn Monitor's all-accounts file (docs/design/rtm-all-accounts-import-plan.md): several real NinjaTrader
 * accounts, each matched to a Roundturn account, previewed and imported at once. The sample journal reads Tradovate
 * files only, so the server's answers are given by hand.
 */

afterEach(() => {
  vi.restoreAllMocks()
  resetDemoAccounts()
  resetDemoImports()
  try {
    sessionStorage.clear()
  } catch {
    // no storage: nothing to clear
  }
})

const LUCID = 'LFE0000000000001'
const TDT = 'TDTEQI00000001'
const file = () =>
  new File(['date_local,account\n'], 'RoundTurnExport_2026-11-30_all-accounts.csv', { type: 'text/csv' })

const logAccount = (name: string, practice = false): LogAccount => ({
  name,
  round_turns: 5,
  practice,
  here: 0,
  elsewhere: null,
})

/** The ordinary preview's answer: it lists the file's accounts, which is what turns the all-accounts import on. */
function preview(accounts: LogAccount[]): ImportPreview {
  return {
    platform: 'round_turn_monitor',
    recognised: true,
    suggested_platform: null,
    file_name: 'RoundTurnExport_2026-11-30_all-accounts.csv',
    file_count: 1,
    file_bytes: 2048,
    fatal: accounts.filter((a) => !a.practice).length > 1 ? 'This log has round turns from 3 accounts.' : null,
    rows_parsed: 0,
    rows_added: 0,
    duplicates: 0,
    duplicates_in_file: 0,
    duplicates_other_accounts: {},
    matches_other_accounts: {},
    skipped_by_status: {},
    one_page: false,
    open_positions: [],
    file_commission: null,
    commissions: [],
    time_zone: 'America/Los_Angeles',
    log_accounts: accounts,
    log_account: null,
    file_gross: null,
    file_fees: null,
    file_net: null,
    first_day: null,
    last_day: null,
    errors: [],
    warnings: [],
    trades_built: 0,
    trades_changed: 0,
    trades_removed: 0,
    rows: [],
    rows_shown_limit: 100,
  }
}

const match = (name: string, changes: Partial<LogMatch> = {}): LogMatch => ({
  name,
  round_turns: 5,
  practice: false,
  first_day: '2026-11-30',
  last_day: '2026-11-30',
  net: '120.50',
  account_id: null,
  how: null,
  ...changes,
})

const MATCHES: LogMatches = {
  file_name: 'RoundTurnExport_2026-11-30_all-accounts.csv',
  file_count: 1,
  fatal: null,
  time_zone: 'America/Los_Angeles',
  accounts: [
    match(LUCID, { round_turns: 18, net: '1367.00', account_id: 3, how: 'linked' }),
    match(TDT),
    match('Sim101', { practice: true }),
  ],
}

const batchAccount = (name: string, id: number, accountName: string, importId: number | null): BatchAccount => ({
  log_account: name,
  account: { id, name: accountName, firm: 'Apex', account_type: 'funded' },
  import_id: importId,
  rows_parsed: name === LUCID ? 18 : 5,
  rows_added: name === LUCID ? 18 : 5,
  duplicates: 0,
  duplicates_in_file: 0,
  errors: [],
  warnings: [],
  trades_built: name === LUCID ? 18 : 5,
  trades_changed: 0,
  trades_removed: 0,
  file_commission: null,
  commissions: [],
})

const batch = (dryRun: boolean): BatchImport => ({
  dry_run: dryRun,
  file_name: MATCHES.file_name,
  time_zone: 'America/Los_Angeles',
  accounts: [
    batchAccount(LUCID, 3, 'Lucid 100K', dryRun ? null : 51),
    batchAccount(TDT, 2, 'Apex 150K', dryRun ? null : 52),
  ],
})

async function dropFile(accounts = [logAccount(LUCID), logAccount(TDT), logAccount('Sim101', true)]) {
  vi.spyOn(demoSource, 'previewImport').mockResolvedValue(preview(accounts))
  const matchSpy = vi.spyOn(demoSource, 'matchLogAccounts').mockResolvedValue(MATCHES)
  const previewSpy = vi.spyOn(demoSource, 'previewLogBatch').mockResolvedValue(batch(true))
  const commitSpy = vi.spyOn(demoSource, 'commitLogBatch').mockResolvedValue(batch(false))
  stubApi()
  openApp('/import')
  await screen.findByRole('heading', { name: 'Import trades' })
  const user = userEvent.setup({ applyAccept: false })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Choose files' })).toBeEnabled())
  const zone = screen.getByText('Drop your export here').parentElement as HTMLElement
  const dropped = file()
  const dataTransfer = { files: [dropped], types: ['Files'] }
  zone.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }))
  return { user, matchSpy, previewSpy, commitSpy }
}

describe('a file of several NinjaTrader accounts', () => {
  it('suggests an account for each, needs a choice for the rest, previews and imports them all', async () => {
    const { user, matchSpy, previewSpy, commitSpy } = await dropFile()
    const table = await screen.findByRole('region', { name: 'NinjaTrader accounts' })
    expect(matchSpy).toHaveBeenCalledTimes(1)
    expect(within(table).getByText('3 NinjaTrader accounts in this file')).toBeInTheDocument()
    expect(within(table).getByLabelText(`Roundturn account for ${LUCID}`)).toHaveValue('3')
    expect(within(table).getByText('Linked before')).toBeInTheDocument()
    expect(within(table).getByLabelText('Roundturn account for Sim101')).toHaveValue('skip')
    expect(within(table).getByLabelText(`Roundturn account for ${TDT}`)).toHaveValue('')
    const go = within(table).getByRole('button', { name: 'Preview 1 account' })
    expect(go).toBeDisabled() // TDTEQI... has no account yet
    expect(within(table).getByRole('status')).toHaveTextContent(`Choose an account, or skip, for ${TDT}.`)

    await user.selectOptions(within(table).getByLabelText(`Roundturn account for ${TDT}`), 'Apex 150K')
    await user.click(within(table).getByRole('button', { name: 'Preview 2 accounts' }))
    const links = [
      { log_account: LUCID, account_id: 3 },
      { log_account: TDT, account_id: 2 },
    ]
    expect(previewSpy).toHaveBeenCalledWith([expect.any(File)], links)
    const shown = await screen.findByRole('region', { name: 'Preview of the import' })
    expect(within(shown).getByText('Lucid 100K')).toBeInTheDocument()

    await user.click(within(shown).getByRole('button', { name: 'Import 2 accounts' }))
    expect(commitSpy).toHaveBeenCalledWith([expect.any(File)], links)
    expect(
      await screen.findByText('Imported 23 round turns from 2 NinjaTrader accounts, making 23 trades.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'NinjaTrader accounts' })).not.toBeInTheDocument()
  })

  it('warns when two NinjaTrader accounts go into one Roundturn account', async () => {
    const { user } = await dropFile()
    const table = await screen.findByRole('region', { name: 'NinjaTrader accounts' })
    await user.selectOptions(within(table).getByLabelText(`Roundturn account for ${TDT}`), 'Lucid 100K')
    expect(
      within(table).getByText(
        `${LUCID} and ${TDT} both go into Lucid 100K. Their trades will be mixed in one account.`,
      ),
    ).toBeInTheDocument()
  })

  it('opens the Add account pop-up with the NinjaTrader name filled in', async () => {
    const { user } = await dropFile()
    const table = await screen.findByRole('region', { name: 'NinjaTrader accounts' })
    await user.selectOptions(within(table).getByLabelText(`Roundturn account for ${TDT}`), 'Create a new account…')
    const dialog = await screen.findByRole('dialog', { name: 'Add account' })
    expect(within(dialog).getByLabelText('Account name')).toHaveValue(TDT)
  })

  it('can go back to importing one account into the account picked above', async () => {
    const { user } = await dropFile()
    const table = await screen.findByRole('region', { name: 'NinjaTrader accounts' })
    await user.click(within(table).getByRole('button', { name: 'Import one account only' }))
    expect(screen.queryByRole('region', { name: 'NinjaTrader accounts' })).not.toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'NinjaTrader account' })).toBeInTheDocument()
  })

  it('keeps the one-account import for one real account and Sim101', async () => {
    const { matchSpy } = await dropFile([logAccount(LUCID), logAccount('Sim101', true)])
    await waitFor(() => expect(demoSource.previewImport).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'NinjaTrader accounts' })).not.toBeInTheDocument()
    expect(matchSpy).not.toHaveBeenCalled()
  })
})
