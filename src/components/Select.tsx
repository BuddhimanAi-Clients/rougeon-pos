import { Children, Fragment, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'

/**
 * A dropdown in the store's own style, used instead of the browser's <select> (which opens the phone's
 * built-in picker). It takes <option> and <optgroup> children and calls onChange with
 * { target: { value, name } }, so it drops in where a <select> was. On a phone it opens as a bottom
 * sheet; elsewhere as a list under the button. A hidden native <select> carries name, required and the
 * value for forms.
 */
type Option = { value: string; label: ReactNode; text: string; disabled: boolean; group: string | null }
export type SelectChange = { target: { value: string; name: string }; currentTarget: { value: string; name: string } }
type Props = {
  value?: string | number
  defaultValue?: string | number
  onChange?: (event: SelectChange) => void
  children?: ReactNode
  name?: string
  id?: string
  className?: string
  disabled?: boolean
  required?: boolean
  style?: CSSProperties
  title?: string
  autoFocus?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
}

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

function readOptions(children: ReactNode, group: string | null = null, into: Option[] = []) {
  Children.forEach(children, (child) => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean; label?: string }>(child)) return
    if (child.type === Fragment) readOptions(child.props.children, group, into)
    else if (child.type === 'optgroup') readOptions(child.props.children, child.props.label ?? null, into)
    else if (child.type === 'option') {
      const text = textOf(child.props.children)
      into.push({ value: child.props.value === undefined ? text : String(child.props.value), label: child.props.children, text, disabled: Boolean(child.props.disabled), group })
    }
  })
  return into
}

const SHEET_QUERY = '(max-width: 640px), (pointer: coarse) and (max-width: 900px)'

export function Select({ value, defaultValue, onChange, children, name = '', id, className, disabled, required, style, title, autoFocus, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy }: Props) {
  const options = useMemo(() => readOptions(children), [children])
  const [inner, setInner] = useState(() => (defaultValue !== undefined ? String(defaultValue) : options[0]?.value ?? ''))
  const current = value !== undefined ? String(value) : inner
  const selectedIndex = options.findIndex((option) => option.value === current)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [sheet, setSheet] = useState(false)
  const [place, setPlace] = useState<CSSProperties>({})
  const [heading, setHeading] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const listId = useId()

  const close = useCallback((refocus = true) => { setOpen(false); if (refocus) button.current?.focus({ preventScroll: true }) }, [])
  const choose = (index: number) => {
    const option = options[index]
    if (!option || option.disabled) return
    if (option.value !== current) {
      if (value === undefined) setInner(option.value)
      const target = { value: option.value, name }
      onChange?.({ target, currentTarget: target })
    }
    close()
  }
  const step = (from: number, direction: 1 | -1) => {
    for (let index = from + direction; index >= 0 && index < options.length; index += direction) if (!options[index]!.disabled) return index
    return from
  }
  const firstEnabled = () => options.findIndex((option) => !option.disabled)
  const lastEnabled = () => { for (let index = options.length - 1; index >= 0; index -= 1) if (!options[index]!.disabled) return index; return -1 }
  const openList = () => {
    if (disabled || !options.length) return
    setSheet(window.matchMedia(SHEET_QUERY).matches)
    // The sheet's title: the field's label (the text of a wrapping <label>, or <label for>), else aria-label.
    const element = button.current
    const label = element?.closest('label') ?? (id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null)
    const labelText = label ? [...label.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE || (node instanceof HTMLElement && !node.contains(element ?? null) && node.tagName !== 'SELECT')).map((node) => node.textContent ?? '').join(' ').replace(/\s+/g, ' ').trim() : ''
    setHeading(ariaLabel ?? (labelText || 'Choose an option'))
    setActive(selectedIndex >= 0 && !options[selectedIndex]!.disabled ? selectedIndex : firstEnabled())
    setOpen(true)
  }

  // Place the list under the button, or above it when there is more room there.
  useLayoutEffect(() => {
    if (!open || sheet || !button.current) return
    const rect = button.current.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom - 12
    const above = rect.top - 12
    const up = below < 220 && above > below
    const width = Math.max(rect.width, 180)
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8)
    setPlace({ left, minWidth: width, maxWidth: Math.max(width, Math.min(420, window.innerWidth - 16)), maxHeight: Math.min(360, up ? above : below), ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) })
  }, [open, sheet])

  useEffect(() => {
    if (!open) return
    list.current?.focus({ preventScroll: true })
    const onDown = (event: PointerEvent) => { if (!list.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) close(false) }
    const onScroll = (event: Event) => { if (!sheet && !list.current?.contains(event.target as Node)) close(false) }
    const onResize = () => close(false)
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    // The page behind a bottom sheet must not scroll.
    const root = document.documentElement
    const previous = root.style.overflow
    if (sheet) root.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      if (sheet) root.style.overflow = previous
    }
  }, [open, sheet, close])

  useEffect(() => {
    if (open && active >= 0) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const typeAhead = (key: string) => {
    const now = Date.now()
    typed.current = { text: (now - typed.current.at > 600 ? '' : typed.current.text) + key.toLowerCase(), at: now }
    const start = active >= 0 ? active : 0
    const order = [...options.keys()].map((offset) => (start + (typed.current.text.length === 1 ? 1 : 0) + offset) % options.length)
    return order.find((index) => !options[index]!.disabled && options[index]!.text.toLowerCase().startsWith(typed.current.text)) ?? -1
  }

  const onButtonKey = (event: ReactKeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key) || (event.altKey && event.key === 'ArrowDown')) { event.preventDefault(); openList() }
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const index = typeAhead(event.key)
      if (index >= 0) choose(index)
    }
  }
  const onListKey = (event: ReactKeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => setActive((index) => step(index, 1)),
      ArrowUp: () => setActive((index) => step(index, -1)),
      Home: () => setActive(firstEnabled()),
      End: () => setActive(lastEnabled()),
      PageDown: () => setActive((index) => { let next = index; for (let count = 0; count < 8; count += 1) next = step(next, 1); return next }),
      PageUp: () => setActive((index) => { let next = index; for (let count = 0; count < 8; count += 1) next = step(next, -1); return next }),
      Enter: () => choose(active),
      ' ': () => choose(active),
      Escape: () => close(),
    }
    if (keys[event.key]) { event.preventDefault(); event.stopPropagation(); keys[event.key]!() }
    else if (event.key === 'Tab') close(false)
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) { const index = typeAhead(event.key); if (index >= 0) setActive(index) }
  }

  let lastGroup: string | null = null
  const items: ReactNode[] = []
  options.forEach((option, index) => {
    if (option.group && option.group !== lastGroup) items.push(<li key={`group-${index}`} className="ui-select-group" role="presentation">{option.group}</li>)
    lastGroup = option.group
    items.push(<li key={`${option.value}-${index}`} id={`${listId}-${index}`} data-index={index} role="option" aria-selected={index === selectedIndex} aria-disabled={option.disabled || undefined}
      className={`ui-select-option${index === active ? ' active' : ''}${index === selectedIndex ? ' selected' : ''}`}
      onPointerMove={() => { if (!option.disabled && active !== index) setActive(index) }}
      onClick={() => choose(index)}>
      <span>{option.label}</span>{index === selectedIndex && <Check aria-hidden="true" />}
    </li>)
  })

  return <>
    <button ref={button} type="button" id={id} title={title} style={style} disabled={disabled} autoFocus={autoFocus}
      className={`ui-select${className ? ` ${className}` : ''}${open ? ' open' : ''}`}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}
      onClick={() => (open ? close() : openList())} onKeyDown={onButtonKey}>
      <span className={`ui-select-value${selected && selected.value !== '' ? '' : ' placeholder'}`}>{selected?.label ?? ''}</span>
      <ChevronDown aria-hidden="true" className="ui-select-chevron" />
    </button>
    {(name || required) && <select className="ui-select-native" tabIndex={-1} aria-hidden="true" name={name || undefined} required={required} value={current} disabled={disabled}
      onChange={() => undefined} onInvalid={() => button.current?.focus()}>
      {options.map((option, index) => <option key={`${option.value}-${index}`} value={option.value}>{option.text}</option>)}
    </select>}
    {open && createPortal(<>
      {sheet && <div className="ui-select-backdrop" onClick={() => close()} />}
      <ul ref={list} id={listId} role="listbox" tabIndex={-1} aria-label={heading || ariaLabel || 'Options'}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        className={sheet ? 'ui-select-list ui-select-sheet' : 'ui-select-list ui-select-menu'} style={sheet ? undefined : place} onKeyDown={onListKey}>
        {sheet && <li className="ui-select-sheet-head" role="presentation"><span>{heading}</span><button type="button" onClick={() => close()}>Done</button></li>}
        {items}
      </ul>
    </>, document.body)}
  </>
}
