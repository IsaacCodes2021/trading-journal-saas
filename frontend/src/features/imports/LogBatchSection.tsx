import Decimal from 'decimal.js'
import { useMemo, useState } from 'react'
import { Button, Card, Pnl, Spinner } from '../../components/ui/primitives'
import type { AccountRef, BatchImport, BatchLink, CommissionCheck, LogMatch, LogMatchHow } from '../../lib/data/model'
import {
  useAccounts,
  useCommitLogBatch,
  useCopyGroups,
  useMatchLogAccounts,
  usePreviewLogBatch,
} from '../../lib/data/queries'
import { formatDay, pluralize } from '../../lib/format'
import { AddAccountDialog } from '../accounts/AccountDialogs'
import { CommissionNote, Note } from './PreviewSection'

/** Where a NinjaTrader account goes: a Roundturn account's id, left out, or not chosen yet. */
type Choice = number | 'skip' | null

const NEW_ACCOUNT = 'new'
const SKIP = 'skip'
const SHOWN_ERRORS = 5

const HOW: Record<LogMatchHow, string> = {
  linked: 'Linked before',
  found: 'Holds its trades',
  name: 'Same name',
}

const th = 'border-b border-line px-3 py-2 text-left text-xs font-medium whitespace-nowrap text-muted'
const td = 'border-b border-line-soft px-3 py-2 align-middle'

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong. Nothing was imported.'
}

function days(match: LogMatch): string {
  if (!match.first_day) return ''
  if (!match.last_day || match.last_day === match.first_day) return formatDay(match.first_day)
  return `${formatDay(match.first_day)} to ${formatDay(match.last_day)}`
}

/** The choices the page starts with: the server's suggestion, practice accounts (Sim101) left out, the rest open. */
function startingChoices(matches: readonly LogMatch[], known: ReadonlySet<number>): Record<string, Choice> {
  return Object.fromEntries(
    matches.map((m) => [
      m.name,
      m.practice ? SKIP : m.account_id !== null && known.has(m.account_id) ? m.account_id : null,
    ]),
  )
}

/** "Imported 23 round turns from 2 NinjaTrader accounts, making 23 trades." */
export function batchImportedText(batch: BatchImport): string {
  const rows = batch.accounts.reduce((sum, a) => sum + a.rows_added, 0)
  const trades = batch.accounts.reduce((sum, a) => sum + a.trades_built, 0)
  return (
    `Imported ${pluralize(rows, 'round turn')} from ${pluralize(batch.accounts.length, 'NinjaTrader account')}, ` +
    `making ${pluralize(trades, 'trade')}.`
  )
}

/**
 * The Round Turn Monitor's all-accounts file (its log, or the add-on's "all accounts" Export), which holds several
 * NinjaTrader accounts: each one goes into a Roundturn account the trader picks, all in one import
 * (docs/design/rtm-all-accounts-import-plan.md).
 *
 * The server suggests an account for each: a link saved by an earlier import, else the account that already holds its
 * round turns, else an account with the same name. Practice accounts (Sim101) start left out. "Create a new account"
 * opens the usual Add account pop-up with the NinjaTrader name filled in. Then a preview per account, and one import
 * per account (each can be undone on its own in the history); the choices are kept for the next file.
 */
export function LogBatchSection({
  files,
  onCancel,
  onSingle,
  onImported,
}: {
  files: File[]
  onCancel: () => void
  /** Back to importing one NinjaTrader account into the account picked above. */
  onSingle: () => void
  onImported: (batch: BatchImport) => void
}) {
  const active = useAccounts()
  const everyAccount = useAccounts({ includeArchived: true })
  const groups = useCopyGroups()
  const match = useMatchLogAccounts(files)
  const preview = usePreviewLogBatch()
  const commit = useCommitLogBatch()
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [creatingFor, setCreatingFor] = useState<string | null>(null)
  const [created, setCreated] = useState<AccountRef[]>([]) // added from here, before the account list is read again

  const byId = useMemo(() => {
    const map = new Map<number, AccountRef>()
    for (const account of [...(everyAccount.data ?? []), ...created]) map.set(account.id, account)
    return map
  }, [everyAccount.data, created])
  const activeIds = useMemo(
    () => new Set([...(active.data ?? []).map((a) => a.id), ...created.map((a) => a.id)]),
    [active.data, created],
  )

  const matches = match.data?.accounts ?? null
  const ready = matches !== null && everyAccount.data !== undefined
  // Set once per reading of the file, not again when the account list is read again (after adding one here).
  const [startedFor, setStartedFor] = useState<readonly LogMatch[] | null>(null)
  if (matches && everyAccount.data && startedFor !== matches) {
    setStartedFor(matches)
    setChoices(startingChoices(matches, new Set(everyAccount.data.map((a) => a.id))))
  }

  const choose = (name: string, choice: Choice) => {
    setChoices((current) => ({ ...current, [name]: choice }))
    preview.reset()
    commit.reset()
  }

  const links: BatchLink[] = (matches ?? []).flatMap((m) => {
    const choice = choices[m.name]
    return typeof choice === 'number' ? [{ log_account: m.name, account_id: choice }] : []
  })
  const open = (matches ?? []).filter((m) => (choices[m.name] ?? null) === null)

  // Things to say before the trader goes on.
  const warnings: string[] = []
  const sharing = new Map<number, string[]>()
  for (const link of links) sharing.set(link.account_id, [...(sharing.get(link.account_id) ?? []), link.log_account])
  for (const [id, names] of sharing) {
    if (names.length > 1) {
      const listed = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
      warnings.push(
        `${listed} ${names.length === 2 ? 'both' : 'all'} go into ${byId.get(id)?.name ?? 'the same account'}. ` +
          'Their trades will be mixed in one account.',
      )
    }
  }
  for (const id of sharing.keys()) {
    const name = byId.get(id)?.name ?? 'An account'
    if (!activeIds.has(id)) warnings.push(`${name} is archived. Its trades are imported, and it stays archived.`)
    for (const group of groups.data ?? []) {
      const follower = group.members.find((m) => m.account.id === id && m.role === 'follower' && m.active)
      if (follower) {
        warnings.push(
          `${name} follows ${group.leader.name} in the copy-trading group ${group.name}, so it already counts the ` +
            `leader's trades. Importing its own round turns as well counts them twice.`,
        )
      }
    }
  }

  const doPreview = () => preview.mutate({ files, links })
  const doCommit = () => commit.mutate({ files, links }, { onSuccess: onImported })

  if (match.isPending || (match.isSuccess && !ready)) return <Spinner label="Reading the accounts in the file" />
  if (match.isError) {
    return (
      <Card className="p-5" role="alert">
        <p className="m-0 font-semibold text-neg">{messageOf(match.error)}</p>
        <Button className="mt-3" onClick={onCancel}>
          Choose another file
        </Button>
      </Card>
    )
  }
  if (!matches) return null
  if (match.data?.fatal) {
    return (
      <Card className="p-5" role="alert">
        <p className="m-0 font-semibold text-neg">{match.data.fatal}</p>
        <Button className="mt-3" onClick={onCancel}>
          Choose another file
        </Button>
      </Card>
    )
  }

  const activeAccounts = active.data ?? []
  const shown = preview.data
  // A contract whose file rate differs from the account's fee setting: once per Roundturn account, even when several
  // NinjaTrader accounts go into it.
  const feeNotes = new Map<string, { accountId: number; accountName: string; check: CommissionCheck }>()
  for (const a of shown?.accounts ?? []) {
    for (const check of a.commissions) {
      const key = `${a.account.id}-${check.root}`
      if (!new Decimal(check.file_rate).equals(check.schedule_rate) && !feeNotes.has(key)) {
        feeNotes.set(key, { accountId: a.account.id, accountName: a.account.name, check })
      }
    }
  }
  return (
    <>
      <Card className="flex flex-col gap-3 p-5" role="region" aria-label="NinjaTrader accounts">
        <div>
          <h2 className="m-0 text-base font-semibold">
            {pluralize(matches.length, 'NinjaTrader account')} in this file
          </h2>
          <p className="m-0 mt-1 text-[13px] text-muted">
            Choose the Roundturn account each one goes into, or skip it. Your choices are remembered, so the next file
            matches on its own.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={th}>NinjaTrader account</th>
                <th className={`${th} text-right`}>Round turns</th>
                <th className={th}>Days</th>
                <th className={`${th} text-right`}>Net P&amp;L</th>
                <th className={th}>Goes into</th>
                <th className={th}>Match</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => {
                const choice = choices[m.name] ?? null
                const id = `log-batch-${m.name}`
                const chosenArchived = typeof choice === 'number' && !activeIds.has(choice) ? byId.get(choice) : null
                const suggested = typeof choice === 'number' && choice === m.account_id && m.how ? HOW[m.how] : null
                return (
                  <tr key={m.name}>
                    <td className={`${td} font-medium break-all`}>
                      {m.name}
                      {m.practice ? <span className="ml-1.5 text-xs font-normal text-muted">practice</span> : null}
                    </td>
                    <td className={`${td} num text-right`}>{m.round_turns}</td>
                    <td className={`${td} whitespace-nowrap`}>{days(m)}</td>
                    <td className={`${td} text-right`}>
                      <Pnl value={m.net} />
                    </td>
                    <td className={td}>
                      <label htmlFor={id} className="sr-only">
                        Roundturn account for {m.name}
                      </label>
                      <select
                        id={id}
                        value={choice === null ? '' : String(choice)}
                        onChange={(event) => {
                          const value = event.target.value
                          if (value === NEW_ACCOUNT) setCreatingFor(m.name)
                          else choose(m.name, value === SKIP ? SKIP : Number(value))
                        }}
                        className="h-9 w-full min-w-[200px] rounded-lg border border-line bg-raised px-2.5 font-[inherit] text-ink"
                      >
                        {choice === null ? (
                          <option value="" disabled>
                            Choose an account
                          </option>
                        ) : null}
                        <option value={SKIP}>Skip this account</option>
                        {activeAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                        {created
                          .filter((a) => !activeAccounts.some((b) => b.id === a.id))
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        {chosenArchived ? (
                          <option value={chosenArchived.id}>{chosenArchived.name} (archived)</option>
                        ) : null}
                        <option value={NEW_ACCOUNT}>Create a new account…</option>
                      </select>
                    </td>
                    <td className={`${td} whitespace-nowrap text-muted`}>
                      {choice === SKIP ? 'Skipped' : choice === null ? 'New' : (suggested ?? 'Chosen')}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {warnings.length > 0 ? (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
            {warnings.map((text) => (
              <Note key={text} tone="warn">
                <span>{text}</span>
              </Note>
            ))}
          </ul>
        ) : null}
        {open.length > 0 ? (
          <p className="m-0 text-[13px] text-muted" role="status">
            Choose an account, or skip, for {open.map((m) => m.name).join(', ')}.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={open.length > 0 || links.length === 0 || preview.isPending}
            onClick={doPreview}
          >
            Preview {pluralize(links.length, 'account')}
          </Button>
          <Button onClick={onSingle}>Import one account only</Button>
          <Button onClick={onCancel}>Choose another file</Button>
        </div>
      </Card>

      {preview.isPending ? <Spinner label="Working out the import" /> : null}
      {preview.isError ? (
        <Card className="p-5" role="alert">
          <p className="m-0 font-semibold text-neg">{messageOf(preview.error)}</p>
        </Card>
      ) : null}
      {shown ? (
        <Card className="flex flex-col gap-3 p-5" role="region" aria-label="Preview of the import">
          <h2 className="m-0 text-base font-semibold">What the import does</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>NinjaTrader account</th>
                  <th className={th}>Into</th>
                  <th className={`${th} text-right`}>New round turns</th>
                  <th className={`${th} text-right`}>Already imported</th>
                  <th className={`${th} text-right`}>Trades</th>
                  <th className={`${th} text-right`}>Problems</th>
                </tr>
              </thead>
              <tbody>
                {shown.accounts.map((a) => (
                  <tr key={a.log_account}>
                    <td className={`${td} break-all`}>{a.log_account}</td>
                    <td className={td}>{a.account.name}</td>
                    <td className={`${td} num text-right`}>{a.rows_added}</td>
                    <td className={`${td} num text-right`}>{a.duplicates}</td>
                    <td className={`${td} num text-right`}>{a.trades_built}</td>
                    <td className={`${td} num text-right ${a.errors.length > 0 ? 'text-warn' : ''}`}>
                      {a.errors.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.accounts.some((a) => a.errors.length > 0 || a.warnings.length > 0) ? (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
              {shown.accounts.flatMap((a) =>
                [...a.errors.slice(0, SHOWN_ERRORS), ...a.warnings.slice(0, SHOWN_ERRORS)].map((issue) => (
                  <Note key={`${a.log_account}-${issue.line}-${issue.message}`} tone="warn">
                    <span>
                      {a.log_account}
                      {issue.line > 0 ? `, line ${issue.line}` : ''}: {issue.message}
                    </span>
                  </Note>
                )),
              )}
            </ul>
          ) : null}
          {feeNotes.size > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
              {[...feeNotes].map(([key, note]) => (
                <CommissionNote
                  key={key}
                  check={note.check}
                  log
                  file={false}
                  accountId={note.accountId}
                  accountName={note.accountName}
                  onSet={doPreview}
                />
              ))}
            </ul>
          ) : null}
          {commit.isError ? (
            <p role="alert" className="m-0 font-semibold text-neg">
              {messageOf(commit.error)}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={commit.isPending || shown.accounts.every((a) => a.rows_added === 0)}
              onClick={doCommit}
            >
              {commit.isPending ? 'Importing…' : `Import ${pluralize(shown.accounts.length, 'account')}`}
            </Button>
            <Button onClick={onCancel} disabled={commit.isPending}>
              Cancel
            </Button>
          </div>
          {shown.accounts.every((a) => a.rows_added === 0) ? (
            <p className="m-0 text-[13px] text-muted" role="status">
              Every round turn in this file is already imported.
            </p>
          ) : null}
        </Card>
      ) : null}

      {creatingFor !== null ? (
        <AddAccountDialog
          start={{ name: creatingFor }}
          onClose={() => setCreatingFor(null)}
          onCreated={(account) => {
            const ref: AccountRef = {
              id: account.id,
              name: account.name,
              firm: account.firm,
              account_type: account.account_type,
            }
            setCreated((current) => [...current, ref])
            choose(creatingFor, account.id)
            setCreatingFor(null)
          }}
        />
      ) : null}
    </>
  )
}
