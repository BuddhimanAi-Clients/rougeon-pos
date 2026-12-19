import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'

/** Every file in public/ up to 1 MB (logo, icons, manifest...) is saved for offline use. */
const MAX_PUBLIC_FILE_BYTES = 1024 * 1024
function publicFiles(directory: string): string[] {
  const walk = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    const stats = statSync(path)
    if (stats.isDirectory()) return walk(path)
    return stats.size <= MAX_PUBLIC_FILE_BYTES ? [`/${relative(directory, path).split('\\').join('/')}`] : []
  })
  try { return walk(directory) } catch { return [] }
}

/**
 * Writes sw.js on build: pwa/sw.template.js with the list of built files to save, the API origin and a
 * version that changes whenever any built file changes (so a deploy is picked up as an update).
 */
export function rogueonPwa(options: { app: string; apiUrl: string }): Plugin {
  return {
    name: 'rogueon-pwa',
    apply: 'build',
    enforce: 'post',
    generateBundle(_output, bundle) {
      const hash = createHash('sha256')
      const built: string[] = []
      for (const [fileName, file] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        if (fileName.endsWith('.map') || fileName === 'sw.js') continue
        built.push(`/${fileName}`)
        hash.update(fileName).update(file.type === 'chunk' ? file.code : file.source)
      }
      const publicDirectory = resolve(process.cwd(), 'public')
      const saved = publicFiles(publicDirectory)
      // The version covers public files and the worker itself too, so changing any of them is an update.
      for (const file of saved) hash.update(file).update(readFileSync(join(publicDirectory, file)))
      const precache = [...new Set(['/index.html', ...built, ...saved])]
      const template = readFileSync(resolve(process.cwd(), 'pwa/sw.template.js'), 'utf8')
      hash.update(template)
      const source = template
        .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace("'__APP__'", JSON.stringify(options.app))
        .replace("'__API_ORIGIN__'", JSON.stringify(new URL(options.apiUrl).origin))
        .replace('__PRECACHE__', JSON.stringify(precache))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}
