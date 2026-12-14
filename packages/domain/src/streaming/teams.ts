/**
 * Team names in the four big North American leagues, used for one question:
 * does a Whatnot sale line end in a TEAM (a break spot) or in a product name
 * (a sealed box sold outright)? League-blind, exact on a normalized key, never
 * fuzzy: a product named after a place or an animal must not be read as a team.
 */

const NFL = [
  'Arizona Cardinals', 'Atlanta Falcons', 'Baltimore Ravens', 'Buffalo Bills', 'Carolina Panthers', 'Chicago Bears',
  'Cincinnati Bengals', 'Cleveland Browns', 'Dallas Cowboys', 'Denver Broncos', 'Detroit Lions', 'Green Bay Packers',
  'Houston Texans', 'Indianapolis Colts', 'Jacksonville Jaguars', 'Kansas City Chiefs', 'Las Vegas Raiders',
  'Los Angeles Chargers', 'Los Angeles Rams', 'Miami Dolphins', 'Minnesota Vikings', 'New England Patriots',
  'New Orleans Saints', 'New York Giants', 'New York Jets', 'Philadelphia Eagles', 'Pittsburgh Steelers',
  'San Francisco 49ers', 'Seattle Seahawks', 'Tampa Bay Buccaneers', 'Tennessee Titans', 'Washington Commanders'
]

const MLB = [
  'Arizona Diamondbacks', 'Athletics', 'Atlanta Braves', 'Baltimore Orioles', 'Boston Red Sox', 'Chicago Cubs',
  'Chicago White Sox', 'Cincinnati Reds', 'Cleveland Guardians', 'Colorado Rockies', 'Detroit Tigers', 'Houston Astros',
  'Kansas City Royals', 'Los Angeles Angels', 'Los Angeles Dodgers', 'Miami Marlins', 'Milwaukee Brewers',
  'Minnesota Twins', 'New York Mets', 'New York Yankees', 'Philadelphia Phillies', 'Pittsburgh Pirates',
  'San Diego Padres', 'San Francisco Giants', 'Seattle Mariners', 'St. Louis Cardinals', 'Tampa Bay Rays',
  'Texas Rangers', 'Toronto Blue Jays', 'Washington Nationals'
]

const NBA = [
  'Atlanta Hawks', 'Boston Celtics', 'Brooklyn Nets', 'Charlotte Hornets', 'Chicago Bulls', 'Cleveland Cavaliers',
  'Dallas Mavericks', 'Denver Nuggets', 'Detroit Pistons', 'Golden State Warriors', 'Houston Rockets', 'Indiana Pacers',
  'Los Angeles Clippers', 'Los Angeles Lakers', 'Memphis Grizzlies', 'Miami Heat', 'Milwaukee Bucks',
  'Minnesota Timberwolves', 'New Orleans Pelicans', 'New York Knicks', 'Oklahoma City Thunder', 'Orlando Magic',
  'Philadelphia 76ers', 'Phoenix Suns', 'Portland Trail Blazers', 'Sacramento Kings', 'San Antonio Spurs',
  'Toronto Raptors', 'Utah Jazz', 'Washington Wizards'
]

const NHL = [
  'Anaheim Ducks', 'Boston Bruins', 'Buffalo Sabres', 'Calgary Flames', 'Carolina Hurricanes', 'Chicago Blackhawks',
  'Colorado Avalanche', 'Columbus Blue Jackets', 'Dallas Stars', 'Detroit Red Wings', 'Edmonton Oilers',
  'Florida Panthers', 'Los Angeles Kings', 'Minnesota Wild', 'Montreal Canadiens', 'Nashville Predators',
  'New Jersey Devils', 'New York Islanders', 'New York Rangers', 'Ottawa Senators', 'Philadelphia Flyers',
  'Pittsburgh Penguins', 'San Jose Sharks', 'Seattle Kraken', 'St. Louis Blues', 'Tampa Bay Lightning',
  'Toronto Maple Leafs', 'Utah Mammoth', 'Vancouver Canucks', 'Vegas Golden Knights', 'Washington Capitals',
  'Winnipeg Jets'
]

/** Old names, relocations and the short forms a break title actually uses. */
const ALIASES = [
  'Washington Football Team', 'Washington Redskins', 'Oakland Raiders', 'San Diego Chargers', 'St Louis Rams',
  'Saint Louis Rams', 'LA Rams', 'LA Chargers',
  'Oakland Athletics', 'Oakland As', "Oakland A's", 'Sacramento Athletics', 'Cleveland Indians', 'Anaheim Angels',
  'LA Angels', 'LA Dodgers', 'Florida Marlins', 'Montreal Expos', 'Saint Louis Cardinals',
  'LA Lakers', 'LA Clippers', 'Philadelphia Sixers', 'Seattle SuperSonics', 'New Jersey Nets', 'Charlotte Bobcats',
  'New Orleans Hornets', 'Utah Hockey Club', 'Arizona Coyotes', 'Phoenix Coyotes', 'Atlanta Thrashers',
  'Saint Louis Blues', 'LA Kings', 'Montreal Canadians'
]

/** Lowercase, no accents, every run of other characters one space. */
export function streamTeamKey(raw: string): string {
  if (!raw) return ''
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

let keys: ReadonlySet<string> | null = null

/** Is this the name of a team, in any of the four leagues? */
export function streamIsTeamName(raw: string): boolean {
  if (!keys) keys = new Set([...NFL, ...MLB, ...NBA, ...NHL, ...ALIASES].map(streamTeamKey))
  const key = streamTeamKey(raw)
  return key.length > 0 && keys.has(key)
}

export const STREAM_TEAM_LISTS = { nfl: NFL, mlb: MLB, nba: NBA, nhl: NHL } as const
