import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

const MIN_WIDTH = 262
const GAP = 10

type Props<T> = { items: T[]; heightOf: (item: T) => number; render: (item: T) => ReactNode }

/**
 * Cards in columns where each keeps its own height, so a product with many
 * colours leaves no blank space in the cards beside it. Every card goes to the
 * shortest column so far, which keeps the first products at the top.
 */
export function PackedCards<T>({ items, heightOf, render }: Props<T>) {
  const box = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(1)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const fit = () => setCount(Math.max(1, Math.floor((element.clientWidth + GAP) / (MIN_WIDTH + GAP))))
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const columns = Array.from({ length: count }, () => ({ height: 0, items: [] as T[] }))
  for (const item of items) {
    const shortest = columns.reduce((best, column) => column.height < best.height ? column : best)
    shortest.items.push(item)
    shortest.height += heightOf(item) + GAP
  }
  return <div className="product-pick-grid" ref={box}>{columns.map((column, index) => <div key={index}>{column.items.map(render)}</div>)}</div>
}
