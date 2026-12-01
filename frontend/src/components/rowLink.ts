import type { MouseEvent } from 'react'

/** Lets a click anywhere on a table row open the row's own link (the first <a> in it). A click on a link, button or
 * field inside the row keeps its own meaning, and so does a drag that selects text. Ctrl, Cmd or the middle button open
 * the link in a new tab, as they would on the link itself. Keyboard users still reach the row through that link. */
export function rowLinkProps() {
  const open = (event: MouseEvent<HTMLTableRowElement>, newTab: boolean) => {
    const target = event.target as HTMLElement
    if (target.closest('a, button, input, select, textarea, label, [role="button"]')) return
    if (window.getSelection()?.toString()) return
    const link = event.currentTarget.querySelector('a')
    if (!link) return
    if (newTab) window.open(link.href, '_blank', 'noopener')
    else link.click()
  }
  return {
    onClick: (event: MouseEvent<HTMLTableRowElement>) => {
      if (event.button !== 0) return
      open(event, event.ctrlKey || event.metaKey || event.shiftKey)
    },
    onAuxClick: (event: MouseEvent<HTMLTableRowElement>) => {
      if (event.button === 1) open(event, true)
    },
  }
}
