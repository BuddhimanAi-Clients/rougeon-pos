export type Size = 'thumb' | 'small' | 'card' | 'full'

// The backend stores WebP copies (160, 640 and 1400px wide) beside every uploaded photo.
const UPLOADED = /^(https?:\/\/[^?#]+\/(?:products|categories|site)\/[^?#]+\/[0-9a-f-]{36})\.(?:png|jpe?g|webp)$/i

export function copies(src: string, size: Size) {
  const base = UPLOADED.exec(src)?.[1]
  if (!base) return null
  const at = (width: number) => `${base}.w${width}.webp`
  if (size === 'thumb') return { src: at(160) }
  if (size === 'small') return { src: at(640) }
  return { src: at(size === 'card' ? 640 : 1400), srcSet: `${at(640)} 640w, ${at(1400)} 1400w` }
}
