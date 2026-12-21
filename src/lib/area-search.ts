// Finds the courier branch that serves a place the customer types.
//
// Nepal Can Move lists each branch with the neighbourhoods it covers, spelt
// one way ("BAUDDHA" under Chabahil). Customers spell the same place many
// ways (Boudha, Bouddha, Baudha), so names are compared by how they sound:
// aspirates and doubled letters are ignored and similar vowels are merged.
// Works the same for every district, not only the Kathmandu valley.

import type { DeliveryBranch } from '../types/delivery'
import { AREA_ALIASES } from './area-aliases'

export type AreaMatch = {
  branch: DeliveryBranch
  /** The neighbourhood or other name that matched, when it is not the branch name itself. */
  via: string | null
  score: number
}

type Unit = { text: string; raw: string; sound: string; bones: string; words: Array<{ raw: string; sound: string; bones: string }> }
type IndexedBranch = { branch: DeliveryBranch; name: Unit; district: Unit | null; areas: Unit[]; aliases: Unit[] }

const CONSONANT = /[bcdfgjklmnpqrstvxyz]/

function plain(value: string) {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Spelling-insensitive form of one word: boudha, bauddha and baudha all become "boda". */
export function soundKey(word: string) {
  let value = word
    .replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k')
    .replace(/chh|ch|cch/g, 'c').replace(/sh/g, 's')
  // h after a consonant only marks an aspirate (dh, bh, th, kh, gh).
  let out = ''
  for (const letter of value) {
    if (letter === 'h' && out && CONSONANT.test(out[out.length - 1]!)) continue
    out += letter
  }
  value = out
    .replace(/ou|au|ow|aw/g, 'o').replace(/ee|ii|ey/g, 'i').replace(/oo|uu/g, 'u').replace(/aa/g, 'a')
    .replace(/(.)\1+/g, '$1')
  return value
}

/** Consonant outline used as a last resort: chabahil and chabhil both become "cbl". */
export function boneKey(word: string) {
  const sound = soundKey(word).replace(/h/g, '')
  return sound[0]! + sound.slice(1).replace(/[aeiouy]/g, '')
}

function unit(text: string): Unit {
  const raw = plain(text)
  const words = raw.split(' ').filter(Boolean).map((item) => ({ raw: item, sound: soundKey(item), bones: boneKey(item) }))
  return { text, raw, sound: words.map((item) => item.sound).join(''), bones: words.map((item) => item.bones).join(''), words }
}

export function indexBranches(branches: DeliveryBranch[]): IndexedBranch[] {
  const byName = new Map(branches.map((branch) => [branch.name.toUpperCase(), branch]))
  const aliasesByBranch = new Map<string, string[]>()
  for (const [alias, branchName] of Object.entries(AREA_ALIASES)) {
    if (!byName.has(branchName)) continue
    const list = aliasesByBranch.get(branchName)
    if (list) list.push(alias); else aliasesByBranch.set(branchName, [alias])
  }
  return branches.map((branch) => ({
    branch,
    name: unit(branch.name),
    district: branch.district ? unit(branch.district) : null,
    areas: (branch.areas ?? '').split(/[,;/]+/).map((item) => item.trim()).filter((item) => item.length > 1).map(unit),
    aliases: (aliasesByBranch.get(branch.name.toUpperCase()) ?? []).map(unit),
  }))
}

/** How well a place name matches what was typed, 0 when it does not. */
function scoreUnit(place: Unit, query: Unit): number {
  if (!query.raw) return 0
  const single = query.words.length === 1
  if (place.raw === query.raw) return 100
  if (single && place.words.some((word) => word.raw === query.raw)) return 95
  if (query.raw.length >= 3 && (place.sound === query.sound || (single && place.words.some((word) => word.sound === query.sound)))) return 90
  if (place.raw.startsWith(query.raw)) return 85
  if (place.words.some((word) => word.raw.startsWith(query.raw))) return 80
  if (query.raw.length < 3) return 0
  if (query.sound.length >= 3 && place.sound.startsWith(query.sound)) return 72
  if (single && query.sound.length >= 4 && place.words.some((word) => word.sound.startsWith(query.sound))) return 68
  if (query.raw.length >= 4 && place.raw.includes(query.raw)) return 60
  // The outline is loose, so it must match a whole word or name exactly.
  if (query.bones.length >= 3 && (place.bones === query.bones || place.words.some((word) => word.bones === query.bones))) return 50
  return 0
}

// Most orders come from the valley; between equally good matches its
// branches are listed first. The district is always shown to choose by.
const VALLEY = new Set(['KATHMANDU', 'LALITPUR', 'BHAKTAPUR'])

// Words that describe rather than name a place ("New Baneshwor", "Lakeside Road").
const FILLER = new Set(['new', 'naya', 'nayaa', 'old', 'purano', 'road', 'marg', 'marga', 'chowk', 'chok', 'tole', 'bazar', 'bazaar', 'nagar', 'gaun', 'gau', 'area', 'near', 'ward', 'no', 'municipality', 'city', 'kathmandu', 'nepal'])

export function searchAreas(index: IndexedBranch[], text: string, limit = 40): AreaMatch[] {
  const query = unit(text)
  if (!query.raw) return []
  const matches = rank(index, query)
  if (matches.length === 0 && query.words.length > 1) {
    // Nothing matches the whole phrase: try its naming word ("baneshwor").
    const key = query.words.filter((word) => !FILLER.has(word.raw) && word.raw.length >= 3).sort((left, right) => right.raw.length - left.raw.length)[0]
    if (key) return rank(index, unit(key.raw)).map((match) => ({ ...match, score: match.score - 10 })).slice(0, limit)
  }
  return matches.slice(0, limit)
}

function rank(index: IndexedBranch[], query: Unit): AreaMatch[] {
  const matches: AreaMatch[] = []
  for (const entry of index) {
    let best = scoreUnit(entry.name, query) + 6
    let via: string | null = null
    if (best === 6) best = 0
    for (const place of entry.areas) {
      const score = scoreUnit(place, query)
      if (score > best) { best = score; via = place.text }
    }
    // Aliases are checked by hand, so they win a tie with a courier area list.
    for (const place of entry.aliases) {
      const score = scoreUnit(place, query)
      if (score > 0 && score + 2 > best) { best = score + 2; via = place.text }
    }
    if (entry.district) {
      // A district shows all of its branches, below any place match.
      const score = scoreUnit(entry.district, query)
      if (score >= 80 && 40 > best) { best = 40; via = null }
    }
    if (best > 0) matches.push({ branch: entry.branch, via, score: best + (VALLEY.has((entry.branch.district ?? '').toUpperCase()) ? 3 : 0) })
  }
  return matches.sort((left, right) => right.score - left.score || left.branch.name.localeCompare(right.branch.name))
}
