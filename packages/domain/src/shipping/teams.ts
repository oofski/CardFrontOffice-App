/**
 * Team names for the four leagues, and a matcher that turns whatever a slip
 * printed ("Niners", "NY Giants", "Phillies") into the one canonical name.
 *
 * Matching runs exact, then a known alias, then a unique trailing phrase
 * ("... Packers"), then a unique mascot, then a small spelling slip. A name
 * that certainly belongs to another league is never fuzzy-matched into this
 * one, so a Cardinals card in an NFL break cannot become a Cardinals MLB slot.
 */
import type { ShipSport } from './types'
import { SHIP_SPORTS } from './types'
const NFL_TEAMS: readonly string[] = [
  'Arizona Cardinals',
  'Atlanta Falcons',
  'Baltimore Ravens',
  'Buffalo Bills',
  'Carolina Panthers',
  'Chicago Bears',
  'Cincinnati Bengals',
  'Cleveland Browns',
  'Dallas Cowboys',
  'Denver Broncos',
  'Detroit Lions',
  'Green Bay Packers',
  'Houston Texans',
  'Indianapolis Colts',
  'Jacksonville Jaguars',
  'Kansas City Chiefs',
  'Las Vegas Raiders',
  'Los Angeles Chargers',
  'Los Angeles Rams',
  'Miami Dolphins',
  'Minnesota Vikings',
  'New England Patriots',
  'New Orleans Saints',
  'New York Giants',
  'New York Jets',
  'Philadelphia Eagles',
  'Pittsburgh Steelers',
  'San Francisco 49ers',
  'Seattle Seahawks',
  'Tampa Bay Buccaneers',
  'Tennessee Titans',
  'Washington Commanders'
]
const MLB_TEAMS: readonly string[] = [
  'Arizona Diamondbacks',
  'Athletics',
  'Atlanta Braves',
  'Baltimore Orioles',
  'Boston Red Sox',
  'Chicago Cubs',
  'Chicago White Sox',
  'Cincinnati Reds',
  'Cleveland Guardians',
  'Colorado Rockies',
  'Detroit Tigers',
  'Houston Astros',
  'Kansas City Royals',
  'Los Angeles Angels',
  'Los Angeles Dodgers',
  'Miami Marlins',
  'Milwaukee Brewers',
  'Minnesota Twins',
  'New York Mets',
  'New York Yankees',
  'Philadelphia Phillies',
  'Pittsburgh Pirates',
  'San Diego Padres',
  'San Francisco Giants',
  'Seattle Mariners',
  'St. Louis Cardinals',
  'Tampa Bay Rays',
  'Texas Rangers',
  'Toronto Blue Jays',
  'Washington Nationals'
]
const NBA_TEAMS: readonly string[] = [
  'Atlanta Hawks',
  'Boston Celtics',
  'Brooklyn Nets',
  'Charlotte Hornets',
  'Chicago Bulls',
  'Cleveland Cavaliers',
  'Dallas Mavericks',
  'Denver Nuggets',
  'Detroit Pistons',
  'Golden State Warriors',
  'Houston Rockets',
  'Indiana Pacers',
  'LA Clippers',
  'Los Angeles Lakers',
  'Memphis Grizzlies',
  'Miami Heat',
  'Milwaukee Bucks',
  'Minnesota Timberwolves',
  'New Orleans Pelicans',
  'New York Knicks',
  'Oklahoma City Thunder',
  'Orlando Magic',
  'Philadelphia 76ers',
  'Phoenix Suns',
  'Portland Trail Blazers',
  'Sacramento Kings',
  'San Antonio Spurs',
  'Toronto Raptors',
  'Utah Jazz',
  'Washington Wizards'
]
const NHL_TEAMS: readonly string[] = [
  'Anaheim Ducks',
  'Boston Bruins',
  'Buffalo Sabres',
  'Calgary Flames',
  'Carolina Hurricanes',
  'Chicago Blackhawks',
  'Colorado Avalanche',
  'Columbus Blue Jackets',
  'Dallas Stars',
  'Detroit Red Wings',
  'Edmonton Oilers',
  'Florida Panthers',
  'Los Angeles Kings',
  'Minnesota Wild',
  'Montreal Canadiens',
  'Nashville Predators',
  'New Jersey Devils',
  'New York Islanders',
  'New York Rangers',
  'Ottawa Senators',
  'Philadelphia Flyers',
  'Pittsburgh Penguins',
  'San Jose Sharks',
  'Seattle Kraken',
  'St. Louis Blues',
  'Tampa Bay Lightning',
  'Toronto Maple Leafs',
  'Utah Mammoth',
  'Vancouver Canucks',
  'Vegas Golden Knights',
  'Washington Capitals',
  'Winnipeg Jets'
]
export const SHIP_TEAM_LISTS: Record<ShipSport, readonly string[]> = {
  nfl: NFL_TEAMS,
  mlb: MLB_TEAMS,
  nba: NBA_TEAMS,
  nhl: NHL_TEAMS
}
let allTeamKeys: ReadonlySet<string> | null = null
function teamKeySet(): ReadonlySet<string> {
  if (!allTeamKeys) {
    allTeamKeys = new Set([
      ...Object.values(SHIP_TEAM_LISTS).flatMap((list) => list.map((t) => normalizeTeamKey(t))),
      ...Object.values(ALIASES).flatMap((m) => Object.keys(m))
    ])
  }
  return allTeamKeys
}
export function isAnyLeagueTeam(raw: string): boolean {
  const key = normalizeTeamKey(raw)
  return key.length > 0 && teamKeySet().has(key)
}
export const SHIP_TEAM_SLATE_SIZE: Record<ShipSport, number> = {
  nfl: NFL_TEAMS.length,
  mlb: MLB_TEAMS.length,
  nba: NBA_TEAMS.length,
  nhl: NHL_TEAMS.length
}
const ALIASES: Record<ShipSport, Record<string, string>> = {
  nfl: {
    'washington football team': 'Washington Commanders',
    'washington redskins': 'Washington Commanders',
    'oakland raiders': 'Las Vegas Raiders',
    'san diego chargers': 'Los Angeles Chargers',
    'st louis rams': 'Los Angeles Rams',
    'saint louis rams': 'Los Angeles Rams',
    niners: 'San Francisco 49ers',
    '49 ers': 'San Francisco 49ers',
    'sf 49ers': 'San Francisco 49ers',
    'ny giants': 'New York Giants',
    'ny jets': 'New York Jets',
    'la rams': 'Los Angeles Rams',
    'la chargers': 'Los Angeles Chargers',
    'kc chiefs': 'Kansas City Chiefs',
    'tb buccaneers': 'Tampa Bay Buccaneers',
    'ne patriots': 'New England Patriots',
    'gb packers': 'Green Bay Packers'
  },
  mlb: {
    'oakland athletics': 'Athletics',
    'las vegas athletics': 'Athletics',
    'oakland as': 'Athletics',
    'oakland a s': 'Athletics',
    'a s': 'Athletics',
    'cleveland indians': 'Cleveland Guardians',
    'florida marlins': 'Miami Marlins',
    'tampa bay devil rays': 'Tampa Bay Rays',
    'anaheim angels': 'Los Angeles Angels',
    'los angeles angels of anaheim': 'Los Angeles Angels',
    'ny yankees': 'New York Yankees',
    'ny mets': 'New York Mets',
    'la dodgers': 'Los Angeles Dodgers',
    'la angels': 'Los Angeles Angels',
    'sf giants': 'San Francisco Giants',
    'sd padres': 'San Diego Padres',
    'd backs': 'Arizona Diamondbacks',
    dbacks: 'Arizona Diamondbacks',
    diamondbacks: 'Arizona Diamondbacks'
  },
  nba: {
    'los angeles clippers': 'LA Clippers',
    'la clippers': 'LA Clippers',
    'la lakers': 'Los Angeles Lakers',
    'new jersey nets': 'Brooklyn Nets',
    'seattle supersonics': 'Oklahoma City Thunder',
    'charlotte bobcats': 'Charlotte Hornets',
    'ny knicks': 'New York Knicks',
    'okc thunder': 'Oklahoma City Thunder',
    'portland trailblazers': 'Portland Trail Blazers',
    'philadelphia sixers': 'Philadelphia 76ers',
    sixers: 'Philadelphia 76ers',
    '76 ers': 'Philadelphia 76ers'
  },
  nhl: {
    'utah hockey club': 'Utah Mammoth',
    'arizona coyotes': 'Utah Mammoth',
    'phoenix coyotes': 'Utah Mammoth',
    'las vegas golden knights': 'Vegas Golden Knights',
    'ny rangers': 'New York Rangers',
    'ny islanders': 'New York Islanders',
    'nj devils': 'New Jersey Devils',
    'tb lightning': 'Tampa Bay Lightning',
    'la kings': 'Los Angeles Kings',
    'st louis blues': 'St. Louis Blues',
    'saint louis blues': 'St. Louis Blues'
  }
}
export function normalizeTeamKey(raw: string): string {
  if (!raw)
    return ''
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
export function levenshtein(a: string, b: string, max = Number.MAX_SAFE_INTEGER): number {
  if (a === b)
    return 0
  if (Math.abs(a.length - b.length) > max)
    return max + 1
  if (!a.length)
    return b.length
  if (!b.length)
    return a.length
  let prev = new Array<number>(b.length + 1)
  let cur = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j++)
    prev[j] = j
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i
    let rowMin = cur[0]
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      const v = Math.min(cur[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost)
      cur[j] = v
      if (v < rowMin)
        rowMin = v
    }
    if (rowMin > max)
      return max + 1
    const swap = prev
    prev = cur
    cur = swap
  }
  return prev[b.length]!
}
interface LeagueIndex {
  sport: ShipSport
  teams: readonly string[]
  exact: Map<string, string>
  alias: Map<string, string>
  mascot: Map<string, string>
  certain: Set<string>
}
const INDEX_CACHE = new Map<ShipSport, LeagueIndex>()
function buildIndex(sport: ShipSport): LeagueIndex {
  const teams = SHIP_TEAM_LISTS[sport]
  const exact = new Map<string, string>()
  for (const team of teams)
    exact.set(normalizeTeamKey(team), team)
  const alias = new Map<string, string>()
  for (const [key, team] of Object.entries(ALIASES[sport])) {
    const k = normalizeTeamKey(key)
    if (k && !exact.has(k))
      alias.set(k, team)
  }
  const suffixes = new Map<string, Set<string>>()
  for (const team of teams) {
    const words = normalizeTeamKey(team).split(' ')
    for (let i = 1; i < words.length; i++) {
      const key = words.slice(i).join(' ')
      let bucket = suffixes.get(key)
      if (!bucket) {
        bucket = new Set<string>()
        suffixes.set(key, bucket)
      }
      bucket.add(team)
    }
  }
  const mascot = new Map<string, string>()
  for (const [key, bucket] of suffixes) {
    if (bucket.size === 1 && !exact.has(key))
      mascot.set(key, [...bucket][0]!)
  }
  const certain = new Set<string>([...exact.keys(), ...alias.keys(), ...mascot.keys()])
  return { sport, teams, exact, alias, mascot, certain }
}
function getIndex(sport: ShipSport): LeagueIndex {
  let idx = INDEX_CACHE.get(sport)
  if (!idx) {
    idx = buildIndex(sport)
    INDEX_CACHE.set(sport, idx)
  }
  return idx
}
function isCertainInAnotherLeague(sport: ShipSport, key: string): boolean {
  for (const other of SHIP_SPORTS) {
    if (other === sport)
      continue
    if (getIndex(other).certain.has(key))
      return true
  }
  return false
}
export type TeamMatchMethod = 'exact' | 'alias' | 'suffix' | 'mascot' | 'fuzzy'
export interface TeamMatch {
  team: string | null
  method: TeamMatchMethod | null
  raw: string
  distance?: number
}
export interface TeamMatcher {
  sport: ShipSport
  teams: readonly string[]
  maxTeams: number
  matchTeam(raw: string): TeamMatch
  canonical(raw: string): string | null
}
const MAX_FUZZY_DISTANCE = 2
const MIN_FUZZY_LENGTH = 4
function noMatch(raw: string): TeamMatch {
  return { team: null, method: null, raw }
}
const MATCH_KEPT = new Map<ShipSport, Map<string, TeamMatch>>()
const MATCH_KEPT_LIMIT = 20000
export function createTeamMatcher(sport: ShipSport): TeamMatcher {
  const idx = getIndex(sport)
  const matchTeam = (rawInput: string): TeamMatch => {
    const raw = (rawInput ?? '').trim()
    let kept = MATCH_KEPT.get(sport)
    if (!kept) {
      kept = new Map()
      MATCH_KEPT.set(sport, kept)
    }
    const known = kept.get(raw)
    if (known)
      return { ...known }
    const found = resolve(raw)
    if (kept.size >= MATCH_KEPT_LIMIT)
      kept.clear()
    kept.set(raw, found)
    return { ...found }
  }
  const resolve = (raw: string): TeamMatch => {
    if (!raw)
      return noMatch(raw)
    const key = normalizeTeamKey(raw)
    if (!key)
      return noMatch(raw)
    const exact = idx.exact.get(key)
    if (exact)
      return { team: exact, method: 'exact', raw }
    const alias = idx.alias.get(key)
    if (alias)
      return { team: alias, method: 'alias', raw }
    const words = key.split(' ')
    let suffixTeam: string | null = null
    let suffixLen = 0
    let suffixAmbiguous = false
    for (const [canonKey, team] of idx.exact) {
      const canonWords = canonKey.split(' ')
      if (canonWords.length >= words.length)
        continue
      if (words.slice(words.length - canonWords.length).join(' ') !== canonKey)
        continue
      if (canonWords.length > suffixLen) {
        suffixTeam = team
        suffixLen = canonWords.length
        suffixAmbiguous = false
      }
      else if (canonWords.length === suffixLen && team !== suffixTeam) {
        suffixAmbiguous = true
      }
    }
    if (suffixTeam && !suffixAmbiguous)
      return { team: suffixTeam, method: 'suffix', raw }
    if (words.length <= 2) {
      const mascot = idx.mascot.get(key)
      if (mascot)
        return { team: mascot, method: 'mascot', raw }
    }
    if (key.length < MIN_FUZZY_LENGTH)
      return noMatch(raw)
    if (isCertainInAnotherLeague(sport, key))
      return noMatch(raw)
    let bestTeam: string | null = null
    let bestDistance = MAX_FUZZY_DISTANCE + 1
    let tie = false
    for (const [canonKey, team] of idx.exact) {
      const d = levenshtein(key, canonKey, MAX_FUZZY_DISTANCE)
      if (d > MAX_FUZZY_DISTANCE)
        continue
      if (d < bestDistance) {
        bestDistance = d
        bestTeam = team
        tie = false
      }
      else if (d === bestDistance && team !== bestTeam) {
        tie = true
      }
    }
    if (bestTeam && !tie)
      return { team: bestTeam, method: 'fuzzy', raw, distance: bestDistance }
    return noMatch(raw)
  }
  return {
    sport,
    teams: idx.teams,
    maxTeams: SHIP_TEAM_SLATE_SIZE[sport],
    matchTeam,
    canonical: (raw: string) => matchTeam(raw).team
  }
}
export function createNullTeamMatcher(): TeamMatcher {
  return {
    sport: 'nfl',
    teams: [],
    maxTeams: 0,
    matchTeam: (raw: string) => noMatch((raw ?? '').trim()),
    canonical: () => null
  }
}
export interface SportDetection {
  sport: ShipSport
  scores: Record<ShipSport, number>
}
export function detectSportDetailed(candidates: Iterable<string>): SportDetection {
  const list: string[] = []
  for (const c of candidates) {
    const t = (c ?? '').trim()
    if (t)
      list.push(t)
  }
  const scores = { nfl: 0, mlb: 0, nba: 0, nhl: 0 } as Record<ShipSport, number>
  for (const sport of SHIP_SPORTS) {
    const matcher = createTeamMatcher(sport)
    let score = 0
    for (const candidate of list) {
      const m = matcher.matchTeam(candidate)
      if (m.method === 'exact' || m.method === 'alias')
        score += 100
      else if (m.method === 'suffix' || m.method === 'mascot')
        score += 10
      else if (m.method === 'fuzzy')
        score += 1
    }
    scores[sport] = score
  }
  let winner: ShipSport = 'nfl'
  for (const sport of SHIP_SPORTS) {
    if (scores[sport] > scores[winner])
      winner = sport
  }
  return { sport: winner, scores }
}
export function detectSport(candidates: Iterable<string>): ShipSport {
  return detectSportDetailed(candidates).sport
}
export const SLATE_DETECTION_MIN_SCORE = 100
export interface SlateDetection {
  sport: ShipSport
  slateSize: number
  score: number
}
export function detectSlate(candidates: Iterable<string>): SlateDetection | null {
  const { sport, scores } = detectSportDetailed(candidates)
  const score = scores[sport]
  if (score < SLATE_DETECTION_MIN_SCORE)
    return null
  const slateSize = SHIP_TEAM_SLATE_SIZE[sport]
  for (const other of SHIP_SPORTS) {
    if (other === sport)
      continue
    if (scores[other] >= score && SHIP_TEAM_SLATE_SIZE[other] !== slateSize)
      return null
  }
  return { sport, slateSize, score }
}
