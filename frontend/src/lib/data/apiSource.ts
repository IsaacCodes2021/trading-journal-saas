import { ApiError, api, unwrap, type ProblemBody } from '../api/client'
import type { components } from '../api/schema'
import type { Filters } from '../filters'
import { gridRange, monthRange } from '../calendar'
import { pluralize } from '../format'
import { DAY_TRADES_LIMIT, type BatchLink, type DataSource, type ScreenshotRef, type TradesQuery } from './model'

/*
 * The data source that talks to the real API. Everything is connected.
 *
 * Responses are the API's generated types passed straight through: the shapes in `model.ts` were written first and
 * the API returns them as they are (money as decimal strings, times as ISO 8601 UTC). A refusal reaches the page as an
 * `ApiError` whose message is the server's own sentence, which every form already shows.
 */

type FirmName = components['schemas']['AccountDetailsIn']['firm']

/** A file upload is multipart, not JSON: the browser writes the boundary itself, so no content type is set here. */
/** An import upload: the account, where the files come from, and the files (TradeSea: one per page of its list). For
 * the Round Turn Monitor's log, which holds every NinjaTrader account, the one to read when the trader chose it. */
function uploadForm(accountId: number, files: File[], platform: string, logAccount?: string | null): FormData {
  const form = new FormData()
  form.append('account_id', String(accountId))
  form.append('platform', platform)
  if (logAccount) form.append('log_account', logAccount)
  for (const file of files) form.append('file', file)
  return form
}

/** An all-accounts upload of the Round Turn Monitor's files: the files, and (for the preview and the import) which
 * NinjaTrader account goes into which Roundturn account, as JSON. */
function batchForm(files: File[], links?: readonly BatchLink[]): FormData {
  const form = new FormData()
  if (links) form.append('links', JSON.stringify(links))
  for (const file of files) form.append('file', file)
  return form
}

/** A screenshot upload is the file and nothing else: the trade is in the address. */
function screenshotForm(file: File): FormData {
  const form = new FormData()
  form.append('file', file)
  return form
}

/**
 * What a refused screenshot says. With several files the file is named (the server's sentence does not know which of
 * them it is about), and when some were kept before it the person is told so, because the page shows them either way.
 */
function refusedScreenshot(error: unknown, file: File, of: number, kept: number): unknown {
  if (!(error instanceof ApiError)) return error
  const named = of > 1 && file.name ? `${file.name}: ${error.message}` : error.message
  const message = kept > 0 ? `${named} ${pluralize(kept, 'image')} added before it.` : named
  return new ApiError(error.status, { detail: message }, error.requestId)
}

function filterQuery(filters: Filters) {
  return {
    preset: filters.preset,
    account_type: filters.account_type,
    firms: filters.firms,
    symbol_roots: filters.symbol_roots,
    direction: filters.direction,
    show_archived: filters.show_archived,
    account_ids: filters.account_ids,
    copy_group_ids: filters.copy_group_ids,
  }
}

/** The log's filters, search and order, in the API's words (the same for the list and for a trade's neighbors). */
function listQuery(query: TradesQuery) {
  return { ...filterQuery(query), q: query.q?.trim() || undefined, sort: query.sort }
}

export const apiSource: DataSource = {
  label: null,

  dashboard: (filters, signal) =>
    unwrap(api.GET('/api/v1/dashboard', { params: { query: filterQuery(filters) }, signal })),

  trades: (query, signal) =>
    unwrap(
      api.GET('/api/v1/trades', {
        params: { query: { ...listQuery(query), limit: query.per_page, offset: (query.page - 1) * query.per_page } },
        signal,
      }),
    ),

  filterOptions: (signal) => unwrap(api.GET('/api/v1/filter-options', { signal })),

  // The month is the date range, so the server is given explicit days (they take the place of the filters' preset).
  // The weeks shown run past the month's ends, so their days are asked for too, for the week totals only.
  async calendar(month, filters, signal) {
    const { start, end } = monthRange(month)
    const grid = gridRange(month)
    const [dashboard, whole, notes] = await Promise.all([
      unwrap(api.GET('/api/v1/dashboard', { params: { query: { ...filterQuery(filters), start, end } }, signal })),
      unwrap(api.GET('/api/v1/dashboard', { params: { query: { ...filterQuery(filters), ...grid } }, signal })),
      unwrap(api.GET('/api/v1/day-notes', { params: { query: grid }, signal })),
    ])
    const edges = whole.daily.filter((d) => d.day < start || d.day > end)
    return { daily: dashboard.daily, summary: dashboard.summary, edges, noted: notes.days }
  },

  async day(day, filters, signal) {
    const [dashboard, trades] = await Promise.all([
      unwrap(
        api.GET('/api/v1/dashboard', { params: { query: { ...filterQuery(filters), start: day, end: day } }, signal }),
      ),
      unwrap(
        api.GET('/api/v1/trades', {
          params: {
            query: { ...filterQuery(filters), start: day, end: day, sort: 'date', limit: DAY_TRADES_LIMIT, offset: 0 },
          },
          signal,
        }),
      ),
    ])
    return {
      summary: dashboard.summary,
      equity_by_trade: dashboard.equity_by_trade,
      trades: trades.items,
      total: trades.total,
    }
  },

  // The day or week is the date range: the server puts it in place of the filters' preset.
  periodCard: (period, filters, signal) =>
    period.kind === 'day'
      ? unwrap(
          api.GET('/api/v1/share/day/{day}', {
            params: { path: { day: period.start }, query: filterQuery(filters) },
            signal,
          }),
        )
      : unwrap(
          api.GET('/api/v1/share/week/{start}', {
            params: { path: { start: period.start }, query: filterQuery(filters) },
            signal,
          }),
        ),

  report: (by, filters, signal) =>
    unwrap(api.GET('/api/v1/reports', { params: { query: { ...filterQuery(filters), by } }, signal })),

  async dayNote(day, signal) {
    return (await unwrap(api.GET('/api/v1/day-notes/{day}', { params: { path: { day } }, signal }))).notes_html
  },

  async saveDayNote(day, html) {
    await unwrap(api.PUT('/api/v1/day-notes/{day}', { params: { path: { day } }, body: { html } }))
  },

  async trade(id, signal) {
    const { data, error, response } = await api.GET('/api/v1/trades/{trade_id}', {
      params: { path: { trade_id: id } },
      signal,
    })
    if (response.status === 404) return null // nobody else's trade and a missing one look the same, as on the server
    if (data === undefined) throw new ApiError(response.status, error as ProblemBody | undefined)
    return data
  },

  neighbors: (id, query, signal) =>
    unwrap(
      api.GET('/api/v1/trades/{trade_id}/neighbors', {
        params: { path: { trade_id: id }, query: listQuery(query) },
        signal,
      }),
    ),

  tagCatalog: (signal) => unwrap(api.GET('/api/v1/tags', { signal })),

  // The server lists archived accounts too unless told not to; an archived account is finished, so by default leave it out.
  accounts: (signal, options) =>
    unwrap(
      api.GET('/api/v1/accounts', {
        params: { query: { include_archived: options?.includeArchived ?? false } },
        signal,
      }),
    ),

  async saveNotes(id, html) {
    await unwrap(api.PUT('/api/v1/trades/{trade_id}/notes', { params: { path: { trade_id: id } }, body: { html } }))
  },

  async setTradeTag(id, tagId, on) {
    const params = { params: { path: { trade_id: id, tag_id: tagId } } }
    await unwrap(
      on
        ? api.PUT('/api/v1/trades/{trade_id}/tags/{tag_id}', params)
        : api.DELETE('/api/v1/trades/{trade_id}/tags/{tag_id}', params),
    )
  },

  createTag: (groupId, name) => unwrap(api.POST('/api/v1/tags', { body: { group_id: groupId, name } })),

  createGroup: (name) => unwrap(api.POST('/api/v1/tag-groups', { body: { name } })),
  renameGroup: (id, name) =>
    unwrap(api.PUT('/api/v1/tag-groups/{group_id}', { params: { path: { group_id: id } }, body: { name } })),
  deleteGroup: (id) => unwrap(api.DELETE('/api/v1/tag-groups/{group_id}', { params: { path: { group_id: id } } })),
  editTag: (id, edit) => unwrap(api.PUT('/api/v1/tags/{tag_id}', { params: { path: { tag_id: id } }, body: edit })),
  mergeTag: (id, intoId) =>
    unwrap(api.POST('/api/v1/tags/{tag_id}/merge', { params: { path: { tag_id: id } }, body: { into_id: intoId } })),
  deleteTag: (id) => unwrap(api.DELETE('/api/v1/tags/{tag_id}', { params: { path: { tag_id: id } } })),

  // One image per request, one after another: the server checks each and answers for it, and a long drop stays under
  // the upload size limit. It stops at the first refusal; the ones before it were kept.
  async addScreenshots(id, files) {
    const added: ScreenshotRef[] = []
    for (const file of files) {
      try {
        added.push(
          await unwrap(
            api.POST('/api/v1/trades/{trade_id}/screenshots', {
              params: { path: { trade_id: id } },
              body: { file: file as unknown as string },
              bodySerializer: () => screenshotForm(file),
            }),
          ),
        )
      } catch (error) {
        throw refusedScreenshot(error, file, files.length, added.length)
      }
    }
    return added
  },
  async deleteScreenshot(id, screenshotId) {
    await unwrap(
      api.DELETE('/api/v1/trades/{trade_id}/screenshots/{screenshot_id}', {
        params: { path: { trade_id: id, screenshot_id: screenshotId } },
      }),
    )
  },
  previewImport: (accountId, files, platform, logAccount) =>
    unwrap(
      api.POST('/api/v1/imports/preview', {
        body: { account_id: accountId, platform, log_account: logAccount ?? null, file: files as unknown as string[] },
        bodySerializer: () => uploadForm(accountId, files, platform, logAccount),
      }),
    ),
  commitImport: (accountId, files, platform, logAccount) =>
    unwrap(
      api.POST('/api/v1/imports', {
        body: { account_id: accountId, platform, log_account: logAccount ?? null, file: files as unknown as string[] },
        bodySerializer: () => uploadForm(accountId, files, platform, logAccount),
      }),
    ),
  matchLogAccounts: (files) =>
    unwrap(
      api.POST('/api/v1/imports/round-turn-monitor/accounts', {
        body: { file: files as unknown as string[] },
        bodySerializer: () => batchForm(files),
      }),
    ),
  previewLogBatch: (files, links) =>
    unwrap(
      api.POST('/api/v1/imports/round-turn-monitor/batch-preview', {
        body: { file: files as unknown as string[], links: JSON.stringify(links) },
        bodySerializer: () => batchForm(files, links),
      }),
    ),
  commitLogBatch: (files, links) =>
    unwrap(
      api.POST('/api/v1/imports/round-turn-monitor/batch', {
        body: { file: files as unknown as string[], links: JSON.stringify(links) },
        bodySerializer: () => batchForm(files, links),
      }),
    ),
  imports: (signal) => unwrap(api.GET('/api/v1/imports', { signal })),
  undoPreview: (importId) =>
    unwrap(api.POST('/api/v1/imports/{import_id}/undo-preview', { params: { path: { import_id: importId } } })),
  async undoImport(importId) {
    await unwrap(api.POST('/api/v1/imports/{import_id}/undo', { params: { path: { import_id: importId } } }))
  },
  accountOverviews: (signal) => unwrap(api.GET('/api/v1/account-overviews', { signal })),
  businessTotals: (signal) => unwrap(api.GET('/api/v1/business-totals', { signal })),

  // The firm is a closed list on the server; the form offers the same list, and anything else comes back as a refusal.
  // A new account needs its purchase date: the form asks for it, and the server refuses one without it.
  createAccount: (input) =>
    unwrap(
      api.POST('/api/v1/accounts', {
        body: { ...input, firm: input.firm as FirmName, purchase_date: input.purchase_date as string },
      }),
    ),
  updateAccount: (id, input) =>
    unwrap(
      api.PUT('/api/v1/accounts/{account_id}', {
        params: { path: { account_id: id } },
        body: { ...input, firm: input.firm as FirmName },
      }),
    ),
  updateRules: (id, input) =>
    unwrap(api.PUT('/api/v1/accounts/{account_id}/rules', { params: { path: { account_id: id } }, body: input })),
  archiveAccount: (id, input) =>
    unwrap(api.POST('/api/v1/accounts/{account_id}/archive', { params: { path: { account_id: id } }, body: input })),
  restoreAccount: (id) =>
    unwrap(api.POST('/api/v1/accounts/{account_id}/restore', { params: { path: { account_id: id } } })),

  fees: (id, signal) =>
    unwrap(api.GET('/api/v1/accounts/{account_id}/fees', { params: { path: { account_id: id } }, signal })),
  async setFee(id, symbolRoot, rate) {
    await unwrap(
      api.PUT('/api/v1/accounts/{account_id}/fees/{symbol_root}', {
        params: { path: { account_id: id, symbol_root: symbolRoot } },
        body: { rate },
      }),
    )
  },
  async removeFee(id, symbolRoot) {
    await unwrap(
      api.DELETE('/api/v1/accounts/{account_id}/fees/{symbol_root}', {
        params: { path: { account_id: id, symbol_root: symbolRoot } },
      }),
    )
  },

  ledger: (id, signal) =>
    unwrap(api.GET('/api/v1/accounts/{account_id}/ledger', { params: { path: { account_id: id } }, signal })),
  addLedgerEntry: (id, entry) =>
    unwrap(api.POST('/api/v1/accounts/{account_id}/ledger', { params: { path: { account_id: id } }, body: entry })),
  async deleteLedgerEntry(id, entryId) {
    await unwrap(
      api.DELETE('/api/v1/accounts/{account_id}/ledger/{entry_id}', {
        params: { path: { account_id: id, entry_id: entryId } },
      }),
    )
  },

  accountsOverview: (signal) => unwrap(api.GET('/api/v1/accounts/overview', { signal })),
  dismissPassPrompt: (id) =>
    unwrap(api.POST('/api/v1/accounts/{account_id}/pass-prompt/dismiss', { params: { path: { account_id: id } } })),
  ruleFields: (signal) => unwrap(api.GET('/api/v1/rule-fields', { signal })),
  async ruleTemplates(purchasedOn, signal) {
    const query = purchasedOn ? { purchased_on: purchasedOn } : {}
    return (await unwrap(api.GET('/api/v1/rule-templates', { params: { query }, signal }))).templates
  },
  ruleTemplate: (templateId, signal) =>
    unwrap(api.GET('/api/v1/rule-templates/{template_id}', { params: { path: { template_id: templateId } }, signal })),
  ruleSet: (id, signal) =>
    unwrap(api.GET('/api/v1/accounts/{account_id}/rule-set', { params: { path: { account_id: id } }, signal })),
  saveRuleSet: (id, input) =>
    unwrap(api.PUT('/api/v1/accounts/{account_id}/rule-set', { params: { path: { account_id: id } }, body: input })),
  payouts: (id, signal) =>
    unwrap(api.GET('/api/v1/accounts/{account_id}/payouts', { params: { path: { account_id: id } }, signal })),
  addPayout: (id, input) =>
    unwrap(api.POST('/api/v1/accounts/{account_id}/payouts', { params: { path: { account_id: id } }, body: input })),

  copyGroups: (signal) => unwrap(api.GET('/api/v1/copy-groups', { signal })),
  createCopyGroup: (input) => unwrap(api.POST('/api/v1/copy-groups', { body: input })),
  renameCopyGroup: (id, name) =>
    unwrap(api.PUT('/api/v1/copy-groups/{copy_group_id}', { params: { path: { copy_group_id: id } }, body: { name } })),
  async deleteCopyGroup(id) {
    await unwrap(api.DELETE('/api/v1/copy-groups/{copy_group_id}', { params: { path: { copy_group_id: id } } }))
  },
  addCopyFollower: (id, change) =>
    unwrap(
      api.POST('/api/v1/copy-groups/{copy_group_id}/followers', {
        params: { path: { copy_group_id: id } },
        body: change,
      }),
    ),
  removeCopyFollower: (id, change) =>
    unwrap(
      api.POST('/api/v1/copy-groups/{copy_group_id}/followers/remove', {
        params: { path: { copy_group_id: id } },
        body: change,
      }),
    ),
}
