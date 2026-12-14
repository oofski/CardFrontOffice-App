import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Input } from '@cfo/ui'
import './typeahead.css'

/**
 * A search box with a list under it: type, arrow up and down, Enter picks.
 * Shared by the contact and product pickers. The list is fetched by `search`
 * (debounced); `extra` is a last row such as "Add “Pat” as a new customer".
 */
export interface TypeaheadProps<T> {
  id?: string
  queryKey: readonly unknown[]
  search: (q: string) => Promise<T[]>
  itemKey: (item: T) => string
  renderItem: (item: T) => ReactNode
  onPick: (item: T) => void
  placeholder?: string
  autoFocus?: boolean
  disabled?: boolean
  /** Fewest characters before searching (0 lists the first matches on focus). */
  minChars?: number
  extra?: (q: string) => { label: ReactNode; onPick: () => void } | null
  /** Enter with exactly this item picks it straight away (a scanned barcode). */
  exact?: (q: string, items: T[]) => T | null
  emptyText?: string
  'aria-label'?: string
}

export function Typeahead<T>(props: TypeaheadProps<T>) {
  const autoId = useId()
  const id = props.id ?? autoId
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  const min = props.minChars ?? 1

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 150)
    return () => clearTimeout(t)
  }, [text])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const enabled = open && q.length >= min
  const results = useQuery({ queryKey: [...props.queryKey, q], queryFn: () => props.search(q), enabled, staleTime: 10_000 })
  const items = enabled ? (results.data ?? []) : []
  const extra = open && text.trim().length >= Math.max(1, min) && props.extra ? props.extra(text.trim()) : null
  const count = items.length + (extra ? 1 : 0)

  useEffect(() => {
    setActive(0)
  }, [q])

  const pick = (i: number): void => {
    if (i < items.length) {
      props.onPick(items[i]!)
      setText('')
      setOpen(false)
    } else if (extra) {
      extra.onPick()
      setOpen(false)
    }
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => (count ? (a + 1) % count : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (count ? (a - 1 + count) % count : 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const now = text.trim()
      if (props.exact && now && now !== q) {
        // Typed (or scanned) faster than the debounce: search now and take an exact hit.
        void props.search(now).then((found) => {
          const hit = props.exact!(now, found)
          if (hit) {
            props.onPick(hit)
            setText('')
            setOpen(false)
          } else {
            setQ(now)
            setOpen(true)
          }
        })
        return
      }
      const hit = props.exact ? props.exact(now, items) : null
      if (hit) {
        props.onPick(hit)
        setText('')
        setOpen(false)
      } else if (count) pick(active)
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  const listId = `${id}-list`
  return (
    <div className="typeahead" ref={boxRef}>
      <Input
        id={id}
        role="combobox"
        aria-expanded={open && count > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={props['aria-label']}
        autoComplete="off"
        placeholder={props.placeholder}
        autoFocus={props.autoFocus}
        disabled={props.disabled}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
      />
      {open && (q.length >= min || extra) ? (
        <ul className="typeahead-list" id={listId} role="listbox">
          {enabled && results.isLoading ? <li className="typeahead-note">Searching…</li> : null}
          {items.map((item, i) => (
            <li
              key={props.itemKey(item)}
              role="option"
              aria-selected={i === active}
              className={`typeahead-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(i)
              }}
              onMouseEnter={() => setActive(i)}
            >
              {props.renderItem(item)}
            </li>
          ))}
          {enabled && !results.isLoading && !items.length && !extra ? <li className="typeahead-note">{props.emptyText ?? 'Nothing matches.'}</li> : null}
          {extra ? (
            <li
              role="option"
              aria-selected={active === items.length}
              className={`typeahead-item typeahead-extra${active === items.length ? ' active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(items.length)
              }}
              onMouseEnter={() => setActive(items.length)}
            >
              {extra.label}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}
