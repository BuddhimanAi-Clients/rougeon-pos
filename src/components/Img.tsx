import { useEffect, useRef, useState } from 'react'
import type { ImgHTMLAttributes } from 'react'
import { copies, type Size } from '../lib/photo-copies'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & { src: string; size: Size }

/**
 * A photo at the size this spot needs: thumb for list rows, small for tiles up
 * to about 300px, card and full let the browser pick by `sizes`. If the smaller
 * copy does not exist yet, the original upload is shown.
 */
export function Img({ src, size, sizes, onError, alt = '', ...props }: Props) {
  const element = useRef<HTMLImageElement>(null)
  const [missing, setMissing] = useState<string | null>(null)
  const copy = missing === src ? null : copies(src, size)
  const usingCopy = Boolean(copy)
  // A copy can fail before React is listening (server-rendered pages).
  useEffect(() => {
    const image = element.current
    if (usingCopy && image?.complete && image.currentSrc && image.naturalWidth === 0) setMissing(src)
  }, [src, usingCopy])
  return (
    <img
      ref={element}
      {...props}
      alt={alt}
      sizes={copy?.srcSet ? sizes : undefined}
      srcSet={copy?.srcSet}
      src={copy?.src ?? src}
      onError={(event) => { if (copy) setMissing(src); onError?.(event) }}
    />
  )
}
