import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Filters } from '../filters'
import type {
  AccountDetail,
  AccountDetailsInput,
  AccountRulesInput,
  BatchLink,
  ArchiveInput,
  DataSource,
  ImportPlatform,
  MembershipChangeInput,
  NewCopyGroupInput,
  NewLedgerEntry,
  PayoutInput,
  Platform,
  ReportBy,
  RuleSetInput,
  SharePeriod,
  TagCatalog,
  TagEdit,
  TradeDetail,
  TradesQuery,
} from './model'
import { useDataSource } from './source'

/** One query hook per read, keyed by everything that changes the answer, so a filter change refetches and a repeat is cached. */

export function useDashboard(filters: Filters) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['dashboard', source.label, filters],
    queryFn: ({ signal }) => source.dashboard(filters, signal),
    placeholderData: keepPreviousData, // keep the old numbers on screen while a new range loads, instead of blanking
  })
}

export function useTrades(query: TradesQuery) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['trades', source.label, query],
    queryFn: ({ signal }) => source.trades(query, signal),
    placeholderData: keepPreviousData,
  })
}

/** One month of the calendar. The old month stays on screen while the next one loads, so paging does not flash. */
export function useCalendar(month: string, filters: Filters) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['calendar', source.label, month, filters],
    queryFn: ({ signal }) => source.calendar(month, filters, signal),
    placeholderData: keepPreviousData,
  })
}

/** The filtered trades broken down by contract, weekday, hour, hold time, tag or account. */
export function useReport(by: ReportBy, filters: Filters) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['report', source.label, by, filters],
    queryFn: ({ signal }) => source.report(by, filters, signal),
    placeholderData: keepPreviousData,
  })
}

/** One trading day's statistics and trades. */
export function useDay(day: string, filters: Filters) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['day', source.label, day, filters],
    queryFn: ({ signal }) => source.day(day, filters, signal),
    placeholderData: keepPreviousData,
  })
}

/** The numbers on a day's or a week's share card. Read when the pop-up opens, so it shows what is there now. */
export function usePeriodCard(period: SharePeriod, filters: Filters) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['period-card', source.label, period, filters],
    queryFn: ({ signal }) => source.periodCard(period, filters, signal),
    staleTime: 0,
  })
}

/** The note for a trading day: the editor's HTML, "" when nothing is written. */
export function useDayNote(day: string, { enabled = true }: { enabled?: boolean } = {}) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['day-note', source.label, day],
    queryFn: ({ signal }) => source.dayNote(day, signal),
    enabled,
  })
}

/** Like the trade's notes: the saved text goes straight into the cache (the editor already shows it); only the calendar's
 * marker for "this day has a note" is read again. */
export function useSaveDayNote(day: string) {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (html: string) => source.saveDayNote(day, html),
    onSuccess: (_result, html) => {
      queryClient.setQueryData<string>(['day-note', source.label, day], html)
      return queryClient.invalidateQueries({ queryKey: ['calendar'] })
    },
  })
}

export function useFilterOptions() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['filter-options', source.label],
    queryFn: ({ signal }) => source.filterOptions(signal),
    staleTime: 5 * 60_000,
  })
}

/** One trade. `null` data means there is no such trade for this user. */
export function useTrade(id: number) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['trade', source.label, id],
    queryFn: ({ signal }) => source.trade(id, signal),
  })
}

export function useNeighbors(id: number, query: TradesQuery) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['neighbors', source.label, id, query],
    queryFn: ({ signal }) => source.neighbors(id, query, signal),
    placeholderData: keepPreviousData, // the arrows keep their place while the next trade's neighbours load
  })
}

export function useTagCatalog() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['tag-catalog', source.label],
    queryFn: ({ signal }) => source.tagCatalog(signal),
    staleTime: 5 * 60_000,
  })
}

/*
 * The journal writes. Each one refreshes what it changed: this trade's page, and the trade log (its tag, note and
 * image columns). Notes are the exception: the editor already shows what was typed, so the saved text goes straight
 * into the cache and nothing refetches under the person's cursor.
 */

export function useSaveNotes(id: number) {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (html: string) => source.saveNotes(id, html),
    onSuccess: (_result, html) => {
      queryClient.setQueryData<TradeDetail | null>(['trade', source.label, id], (old) =>
        old ? { ...old, notes_html: html } : old,
      )
      return queryClient.invalidateQueries({ queryKey: ['trades'] })
    },
  })
}

/** A change to the journal, after which what the pages show is read again. `refreshAfterFailure`: for a change made of
 * several steps, some of which may have been kept before one was refused. */
function useJournalWrite<Variables, Result>(
  write: (variables: Variables) => Promise<Result>,
  { refreshAfterFailure = false }: { refreshAfterFailure?: boolean } = {},
) {
  const queryClient = useQueryClient()
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['trade'] }),
      queryClient.invalidateQueries({ queryKey: ['trades'] }),
      queryClient.invalidateQueries({ queryKey: ['tag-catalog'] }),
    ])
  return useMutation({
    mutationFn: write,
    onSuccess: refresh,
    ...(refreshAfterFailure ? { onError: refresh } : {}),
  })
}

export function useSetTradeTag(id: number) {
  const source = useDataSource()
  return useJournalWrite(({ tagId, on }: { tagId: number; on: boolean }) => source.setTradeTag(id, tagId, on))
}

/** Makes the tag if the group has none of that name, then puts it on the trade. */
export function useAddTag(id: number) {
  const source = useDataSource()
  return useJournalWrite(async ({ groupId, name }: { groupId: number; name: string }) => {
    const tag = await source.createTag(groupId, name)
    await source.setTradeTag(id, tag.id, true)
    return tag
  })
}

/**
 * The tags screen's changes. Each answers with the whole catalog as it is afterwards, which replaces the cached one at
 * once; the trade log and a trade's page show tags too, so those refetch.
 */
function useCatalogWrite<Variables>(write: (source: DataSource, variables: Variables) => Promise<TagCatalog>) {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (variables: Variables) => write(source, variables),
    onSuccess: (catalog) => {
      queryClient.setQueryData(['tag-catalog', source.label], catalog)
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trade'] }),
        queryClient.invalidateQueries({ queryKey: ['trades'] }),
      ])
    },
  })
}

export const useCreateGroup = () => useCatalogWrite((source, name: string) => source.createGroup(name))
export const useRenameGroup = () =>
  useCatalogWrite((source, v: { id: number; name: string }) => source.renameGroup(v.id, v.name))
export const useDeleteGroup = () => useCatalogWrite((source, id: number) => source.deleteGroup(id))
export const useEditTag = () =>
  useCatalogWrite((source, v: { id: number; edit: TagEdit }) => source.editTag(v.id, v.edit))
export const useMergeTag = () =>
  useCatalogWrite((source, v: { id: number; intoId: number }) => source.mergeTag(v.id, v.intoId))
export const useDeleteTag = () => useCatalogWrite((source, id: number) => source.deleteTag(id))

/** A new tag in a category (the tag's own page makes one and tags the trade; here it only joins the catalog). */
export function useCreateTag() {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ groupId, name }: { groupId: number; name: string }) => source.createTag(groupId, name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tag-catalog'] }),
  })
}

export function useAddScreenshots(id: number) {
  const source = useDataSource()
  // A drop of several images is sent one at a time: a refusal part-way leaves the earlier ones kept, so show them.
  return useJournalWrite((files: readonly File[]) => source.addScreenshots(id, files), { refreshAfterFailure: true })
}

export function useDeleteScreenshot(id: number) {
  const source = useDataSource()
  return useJournalWrite((screenshotId: number) => source.deleteScreenshot(id, screenshotId))
}

/** The accounts a person can import into: the active ones. With `includeArchived`, every account. */
export function useAccounts({ includeArchived = false }: { includeArchived?: boolean } = {}) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['accounts', source.label, includeArchived],
    queryFn: ({ signal }) => source.accounts(signal, { includeArchived }),
    staleTime: 5 * 60_000,
  })
}

export function useImports() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['imports', source.label],
    queryFn: ({ signal }) => source.imports(signal),
  })
}

/** Works out what a file would do, without saving anything. Each call replaces the last one's result. */
export function usePreviewImport() {
  const source = useDataSource()
  return useMutation({
    mutationFn: ({
      accountId,
      files,
      platform,
      logAccount,
    }: {
      accountId: number
      files: File[]
      platform: ImportPlatform
      logAccount?: string | null
    }) => source.previewImport(accountId, files, platform, logAccount),
  })
}

/** Saves the file's new pairs. Refreshes the history, and everything that reads trades. */
export function useCommitImport() {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      accountId,
      files,
      platform,
      logAccount,
    }: {
      accountId: number
      files: File[]
      platform: Platform
      logAccount?: string | null
    }) => source.commitImport(accountId, files, platform, logAccount),
    onSuccess: () =>
      Promise.all(
        ['imports', 'trades', 'trade', 'dashboard', 'filter-options', 'account-overviews', 'accounts-overview'].map(
          (key) => queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  })
}

/** A Round Turn Monitor file of several NinjaTrader accounts: each one with the Roundturn account it likely goes into.
 * A query, not a mutation, so one reading of the files is one request (the server lets one import run at a time), and
 * never kept once the page is done with it: the suggestions change as soon as an import saves its links. */
export function useMatchLogAccounts(files: readonly File[]) {
  const source = useDataSource()
  const key = files.map((file) => `${file.name}|${file.size}|${file.lastModified}`)
  return useQuery({
    queryKey: ['log-matches', source.label, key],
    queryFn: () => source.matchLogAccounts([...files]),
    enabled: files.length > 0,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  })
}

/** What importing the chosen NinjaTrader accounts would do. Nothing is saved. */
export function usePreviewLogBatch() {
  const source = useDataSource()
  return useMutation({
    mutationFn: ({ files, links }: { files: File[]; links: BatchLink[] }) => source.previewLogBatch(files, links),
  })
}

/** Imports the chosen NinjaTrader accounts, one import each, and keeps the choices for the next file. */
export function useCommitLogBatch() {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ files, links }: { files: File[]; links: BatchLink[] }) => source.commitLogBatch(files, links),
    onSuccess: () =>
      Promise.all(
        ['imports', 'trades', 'trade', 'dashboard', 'filter-options', 'account-overviews', 'accounts-overview'].map(
          (key) => queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  })
}

export function useUndoPreview(importId: number | null) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['undo-preview', source.label, importId],
    queryFn: () => source.undoPreview(importId as number),
    enabled: importId !== null,
    gcTime: 0, // always ask again: what an undo would remove depends on what has happened since
  })
}

export function useUndoImport() {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (importId: number) => source.undoImport(importId),
    onSuccess: () =>
      Promise.all(
        ['imports', 'trades', 'trade', 'dashboard', 'filter-options', 'account-overviews', 'accounts-overview'].map(
          (key) => queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  })
}

// ---- prop accounts -----------------------------------------------------------------------------------------------

export function useAccountOverviews() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['account-overviews', source.label],
    queryFn: ({ signal }) => source.accountOverviews(signal),
  })
}

export function useBusinessTotals() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['business-totals', source.label],
    queryFn: ({ signal }) => source.businessTotals(signal),
  })
}

export function useFees(accountId: number) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['fees', source.label, accountId],
    queryFn: ({ signal }) => source.fees(accountId, signal),
  })
}

export function useLedger(accountId: number) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['ledger', source.label, accountId],
    queryFn: ({ signal }) => source.ledger(accountId, signal),
  })
}

/*
 * Account writes refresh what they touch: the list and the business totals, and (because the accounts are what the
 * import page, the filters and the trade log name) the account choices and everything built from trades. A fee change
 * moves net results, so it refreshes those too.
 */
const ACCOUNT_KEYS = [
  'account-overviews',
  'accounts-overview',
  'business-totals',
  'accounts',
  'trades',
  'trade',
  'dashboard',
  'filter-options',
]

function useAccountWrite<Variables, Result>(
  write: (variables: Variables) => Promise<Result>,
  extraKeys: string[] = [],
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: write,
    onSuccess: () =>
      Promise.all([...ACCOUNT_KEYS, ...extraKeys].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

/**
 * A new account and, when `cost` is given, what it cost: an entry in its prop spend on the purchase date (the
 * evaluation fee, or the activation fee for a funded account). Two writes, so the account is kept if only the cost
 * fails; `costSaved` says so, for the form to tell the person to add it in Prop spend.
 */
export function useCreateAccount() {
  const source = useDataSource()
  return useAccountWrite(
    async ({
      cost = null,
      ...input
    }: AccountDetailsInput & { cost?: string | null }): Promise<{ account: AccountDetail; costSaved: boolean }> => {
      const account = await source.createAccount(input)
      if (cost === null) return { account, costSaved: true }
      try {
        await source.addLedgerEntry(account.id, {
          kind: account.account_type === 'funded' ? 'activation_fee' : 'evaluation_fee',
          amount: cost,
          entry_date: input.purchase_date ?? new Date().toISOString().slice(0, 10),
          note: '',
        })
        return { account, costSaved: true }
      } catch {
        return { account, costSaved: false }
      }
    },
    ['ledger'],
  )
}

export function useUpdateAccount(id: number) {
  const source = useDataSource()
  return useAccountWrite((input: AccountDetailsInput) => source.updateAccount(id, input))
}

export function useUpdateRules(id: number) {
  const source = useDataSource()
  return useAccountWrite((input: AccountRulesInput) => source.updateRules(id, input))
}

export function useArchiveAccount(id: number) {
  const source = useDataSource()
  return useAccountWrite((input: ArchiveInput) => source.archiveAccount(id, input))
}

export function useRestoreAccount(id: number) {
  const source = useDataSource()
  return useAccountWrite(() => source.restoreAccount(id))
}

export function useSetFee(id: number) {
  const source = useDataSource()
  return useAccountWrite(({ root, rate }: { root: string; rate: string }) => source.setFee(id, root, rate), ['fees'])
}

export function useRemoveFee(id: number) {
  const source = useDataSource()
  return useAccountWrite((root: string) => source.removeFee(id, root), ['fees'])
}

export function useAddLedgerEntry(id: number) {
  const source = useDataSource()
  return useAccountWrite((entry: NewLedgerEntry) => source.addLedgerEntry(id, entry), ['ledger', 'payouts'])
}

export function useDeleteLedgerEntry(id: number) {
  const source = useDataSource()
  return useAccountWrite((entryId: number) => source.deleteLedgerEntry(id, entryId), ['ledger', 'payouts'])
}

// ---- prop-firm rules, payouts and the Accounts tab ----------------------------------------------------------------------

export function useAccountsOverview() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['accounts-overview', source.label],
    queryFn: ({ signal }) => source.accountsOverview(signal),
  })
}

export function useDismissPassPrompt() {
  const source = useDataSource()
  return useAccountWrite((id: number) => source.dismissPassPrompt(id))
}

/** The rule fields never change while the app runs. */
export function useRuleFields() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['rule-fields', source.label],
    queryFn: ({ signal }) => source.ruleFields(signal),
    staleTime: Infinity,
  })
}

export function useRuleTemplates(purchasedOn: string | null) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['rule-templates', source.label, purchasedOn],
    queryFn: ({ signal }) => source.ruleTemplates(purchasedOn, signal),
    staleTime: 5 * 60_000,
  })
}

/** Fetches one template in full when it is picked (cached, so picking it again is instant). */
export function useFetchRuleTemplate() {
  const source = useDataSource()
  const queryClient = useQueryClient()
  return (templateId: number) =>
    queryClient.fetchQuery({
      queryKey: ['rule-template', source.label, templateId],
      queryFn: ({ signal }) => source.ruleTemplate(templateId, signal),
      staleTime: 5 * 60_000,
    })
}

export function useRuleSet(accountId: number, enabled = true) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['rule-set', source.label, accountId],
    queryFn: ({ signal }) => source.ruleSet(accountId, signal),
    enabled,
  })
}

export function useSaveRuleSet(id: number) {
  const source = useDataSource()
  return useAccountWrite((input: RuleSetInput) => source.saveRuleSet(id, input), ['rule-set', 'payouts'])
}

export function usePayouts(accountId: number) {
  const source = useDataSource()
  return useQuery({
    queryKey: ['payouts', source.label, accountId],
    queryFn: ({ signal }) => source.payouts(accountId, signal),
  })
}

export function useAddPayout(id: number) {
  const source = useDataSource()
  return useAccountWrite((input: PayoutInput) => source.addPayout(id, input), ['payouts', 'ledger'])
}

// ---- copy-trading groups ---------------------------------------------------------------------------------------

/** Every copy-trading group with each member's net (derived for followers). */
export function useCopyGroups() {
  const source = useDataSource()
  return useQuery({
    queryKey: ['copy-groups', source.label],
    queryFn: ({ signal }) => source.copyGroups(signal),
  })
}

/** A change to a group moves every follower's numbers, so everything that shows trades or totals is read again. */
function useCopyGroupWrite<Variables, Result>(write: (variables: Variables) => Promise<Result>) {
  return useAccountWrite(write, ['copy-groups', 'calendar', 'report', 'day'])
}

export function useCreateCopyGroup() {
  const source = useDataSource()
  return useCopyGroupWrite((input: NewCopyGroupInput) => source.createCopyGroup(input))
}

export function useRenameCopyGroup() {
  const source = useDataSource()
  return useCopyGroupWrite(({ id, name }: { id: number; name: string }) => source.renameCopyGroup(id, name))
}

export function useDeleteCopyGroup() {
  const source = useDataSource()
  return useCopyGroupWrite((id: number) => source.deleteCopyGroup(id))
}

export function useChangeCopyFollower() {
  const source = useDataSource()
  return useCopyGroupWrite(
    ({ id, kind, change }: { id: number; kind: 'add' | 'remove'; change: MembershipChangeInput }) =>
      kind === 'add' ? source.addCopyFollower(id, change) : source.removeCopyFollower(id, change),
  )
}
