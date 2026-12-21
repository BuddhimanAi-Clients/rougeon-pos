import { useId, useMemo, useState } from 'react'
import { Check, MapPin, Search } from 'lucide-react'
import { indexBranches, searchAreas, type AreaMatch } from '../lib/area-search'
import { areaLabel, useDeliveryBranches } from '../lib/delivery'

const MAX_RESULTS = 30

/**
 * The same delivery areas customers choose from on the website: type a town or
 * neighbourhood and pick a match, so the courier always knows the place.
 */
export function DeliveryAreaSelect({ value, onChange, id }: { value: string; onChange: (branch: string) => void; id?: string }) {
  const listId = useId()
  const branches = useDeliveryBranches()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const index = useMemo(() => indexBranches(branches.data ?? []), [branches.data])
  const results = useMemo<AreaMatch[]>(() => query.trim()
    ? searchAreas(index, query, MAX_RESULTS)
    : (branches.data ?? []).slice(0, MAX_RESULTS).map((branch) => ({ branch, via: null, score: 0 })), [branches.data, index, query])

  function choose(name: string) {
    onChange(name)
    setQuery('')
    setOpen(false)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((current) => Math.min(current + 1, results.length - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((current) => Math.max(current - 1, 0)) }
    else if (event.key === 'Enter') { event.preventDefault(); const match = open ? results[active] : undefined; if (match) choose(match.branch.name) }
    else if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false) }
  }

  return <div className={`area-select${value && !query ? ' picked' : ''}`}>
    <div className="area-select-input">
      {value && !query ? <MapPin aria-hidden="true" /> : <Search aria-hidden="true" />}
      <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off"
        disabled={branches.isPending} value={query}
        placeholder={value ? areaLabel(value) : branches.isPending ? 'Loading areas…' : 'Type a town or area'}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setQuery('') }} onKeyDown={onKeyDown} />
    </div>
    {branches.isError && <small className="area-select-note" role="alert">The delivery areas did not load. <button type="button" onClick={() => branches.refetch()}>Try again</button></small>}
    {open && branches.data && <ul className="area-select-list" id={listId} role="listbox">
      {results.length === 0 && <li className="empty">No match for “{query.trim()}”. Try another spelling, the district or the nearest town.</li>}
      {results.map(({ branch, via }, position) => <li key={branch.name} role="option" aria-selected={branch.name === value} className={position === active ? 'active' : ''}
        // Runs before the input loses focus, which closes the list.
        onMouseDown={(event) => { event.preventDefault(); choose(branch.name) }} onMouseEnter={() => setActive(position)}>
        <span><strong>{areaLabel(branch.name)}</strong>{branch.district && <em>{branch.district}</em>}<small>{via ? `Includes ${areaLabel(via)}` : areaLabel(branch.areas)}</small></span>
        {branch.name === value && <Check aria-hidden="true" />}
      </li>)}
    </ul>}
  </div>
}
