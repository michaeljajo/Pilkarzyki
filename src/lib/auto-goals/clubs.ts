import type { Club, SourceName } from './types'

/**
 * Our club names -> team ids in the feed that covers their league. `pol.1` is
 * LiveScore's (see livescore.ts); every other league is ESPN's, under ESPN's
 * own league code.
 *
 * Explicit on purpose: a club that is missing here is flagged for the admin,
 * whereas a fuzzy guess could quietly credit goals from the wrong club. After
 * a season's promotions and relegations, add the new clubs — ids come from
 * https://site.api.espn.com/apis/site/v2/sports/soccer/<league code>/teams
 * and, for Ekstraklasa, from the matches in the LiveScore feed.
 */
const CLUBS_BY_LEAGUE: Record<string, Record<string, number>> = {
  'pol.1': {
    'Cracovia': 6109,
    'KS Cracovia': 6109,
    'GKS Katowice': 8026,
    'Gornik Zabrze': 6077,
    'Jagiellonia Bialystok': 6078,
    'Korona Kielce': 6106,
    'MKS Korona Kielce': 6106,
    'Lech Poznan': 4888,
    'Legia Warszawa': 6105,
    'Motor Lublin': 100412,
    'Piast Gliwice': 6081,
    'Pogon Szczecin': 3813,
    'Radomiak Radom': 8019,
    'Rakow Czestochowa': 6085,
    'Slask Wroclaw': 6110,
    'Widzew Lodz': 8246,
    'Wieczysta Krakow': 132299,
    'Wisla Krakow': 6155,
    'Wisla Plock': 6080,
    'Zaglebie Lubin': 4859,
  },
  'eng.1': {
    'Manchester City': 382, // Manchester City
    'Arsenal': 359, // Arsenal
    'Hull City': 306, // Hull City
    'Chelsea': 363, // Chelsea
    'Brentford': 337, // Brentford
    'Newcastle United': 361, // Newcastle United
    'Everton': 368, // Everton
    'Leeds United': 357, // Leeds United
    'Brighton & Hove Albion': 331, // Brighton & Hove Albion
    'Manchester United': 360, // Manchester United
    'Sunderland': 366, // Sunderland
    'Ipswich Town': 373, // Ipswich Town
    'Liverpool FC': 364, // Liverpool
    'Bournemouth': 349, // AFC Bournemouth
    'Nottingham Forest': 393, // Nottingham Forest
    'Fulham': 370, // Fulham
    'Coventry City': 388, // Coventry City
    'Crystal Palace': 384, // Crystal Palace
    'Aston Villa': 362, // Aston Villa
    'Tottenham Hotspur': 367, // Tottenham Hotspur
  },
  'esp.1': {
    'FC Barcelona': 83, // Barcelona
    'Real Madrid': 86, // Real Madrid
    'Atletico Madrid': 1068, // Atlético Madrid
    'Deportivo Alaves': 96, // Alavés
    'Osasuna': 97, // Osasuna
    'Sevilla': 243, // Sevilla
    'Real Betis': 244, // Real Betis
    'Deportivo de A Coruna': 90, // Deportivo
    'Levante UD': 1538, // Levante
    'Real Racing Club': 87, // Racing Santander
    'Espanyol': 88, // Espanyol
    'Athletic Club': 93, // Athletic Club
    'Real Sociedad': 89, // Real Sociedad
    'Getafe': 2922, // Getafe
    'Villarreal': 102, // Villarreal
    'Valencia': 94, // Valencia
    'Celta Vigo': 85, // Celta Vigo
    'Rayo Vallecano': 101, // Rayo Vallecano
    'Elche': 3751, // Elche
    'Malaga CF': 99, // Málaga
  },
  'fra.1': {
    'AS Monaco': 174, // AS Monaco
    'Paris FC': 6851, // Paris FC
    'Paris Saint-Germain': 160, // Paris Saint-Germain
    'Lille': 166, // Lille
    'Olympique Lyonnais': 167, // Lyon
    'Stade Rennais': 169, // Stade Rennais
    'Troyes': 170, // Troyes
    'RC Lens': 175, // Lens
    'Olympique de Marseille': 176, // Marseille
    'Angers': 7868, // Angers
    'RC Strasbourg': 180, // Strasbourg
    'Stade Brestois': 6997, // Brest
    'Le Mans': 2697, // Le Mans
    'Le Havre': 3236, // Le Havre AC
    'Lorient': 273, // Lorient
    'Toulouse': 179, // Toulouse
    'Nice': 2502, // Nice
    'Auxerre': 172, // AJ Auxerre
  },
  'por.1': {
    'FC Porto': 437, // FC Porto
    'Sporting CP': 2250, // Sporting CP
    'FC Arouca': 15784, // Arouca
    'Santa Clara': 12215, // Santa Clara
    'Benfica': 1929, // Benfica
    'Gil Vicente': 3699, // Gil Vicente
    'CS Maritimo': 552, // Maritimo
    'CF Estrela Amadora': 21610, // Estrela
    'Sporting Braga': 2994, // Braga
    'CD Nacional': 3472, // C.D. Nacional
    'Moreirense': 3696, // Moreirense
    'Vitoria SC': 5309, // Vitória de Guimaraes
    'Rio Ave': 3822, // Rio Ave
    'Famalicao': 12698, // FC Famalicao
    'Academico Viseu FC': 21607, // Académico de Viseu
    'FC Alverca': 21613, // Alverca
    'Estoril Praia': 12216, // Estoril
    'Casa Pia': 21581, // Casa Pia
  },
  'ita.1': {
    'AS Roma': 104, // AS Roma
    'Inter': 110, // Internazionale
    'AC Milan': 103, // AC Milan
    'Juventus': 111, // Juventus
    'Atalanta': 105, // Atalanta
    'Lazio': 112, // Lazio
    'Udinese': 118, // Udinese
    'Como': 2572, // Como
    'Frosinone': 4057, // Frosinone
    'SSC Napoli': 114, // Napoli
    'Sassuolo': 3997, // Sassuolo
    'Cagliari': 2925, // Cagliari
    'Lecce': 113, // Lecce
    'Torino': 239, // Torino
    'Bologna': 107, // Bologna
    'Genoa': 3263, // Genoa
    'Parma': 115, // Parma
    'Monza': 4007, // Monza
    'Venezia': 17530, // Venezia
    'Fiorentina': 109, // Fiorentina
  },
  'bel.1': {
    'RC Sporting Charleroi': 3616, // Royal Charleroi SC
    'Club Brugge KV': 570, // Club Brugge
    'KAA Gent': 3611, // KAA Gent
    'SV Zulte Waregem': 4691, // Zulte-Waregem
    'Standard Liege': 559, // Standard Liege
    'Royale Union Saint-Gilloise': 5807, // Union St.-Gilloise
    'KRC Genk': 938, // Racing Genk
    'Lommel SK': 22269, // Lommel SK
    'Royal Antwerp FC': 17544, // Antwerp
    'Sint-Truidense VV': 936, // Sint-Truidense
    'RSC Anderlecht': 441, // Anderlecht
    'SK Beveren': 13450, // Waasland-Beveren
    'Cercle Brugge': 3610, // Cercle Brugge KSV
    'KV Mechelen': 7879, // KV Mechelen
    'RAAL La Louviere': 131235, // RAAL La Louvière
    'KVC Westerlo': 606, // KVC Westerlo
    'Oud-Heverlee Leuven': 5579, // OH Leuven
    'KV Kortrijk': 5786, // KV Kortrijk
  },
  'ned.1': {
    'AZ Alkmaar': 140, // AZ Alkmaar
    'PSV Eindhoven': 148, // PSV Eindhoven
    'Feyenoord': 142, // Feyenoord Rotterdam
    'AFC Ajax': 139, // Ajax Amsterdam
    'Go Ahead Eagles': 3706, // Go Ahead Eagles
    'Fortuna Sittard': 143, // Fortuna Sittard
    'NEC Nijmegen': 147, // NEC Nijmegen
    'FC Twente': 152, // FC Twente
    'Excelsior': 2566, // Excelsior
    'FC Groningen': 145, // FC Groningen
    'SC Heerenveen': 146, // Heerenveen
    'Sparta Rotterdam': 151, // Sparta Rotterdam
    'PEC Zwolle': 2565, // PEC Zwolle
    'SC Telstar': 3735, // Telstar
    'Willem II Tilburg': 156, // Willem II
    'ADO Den Haag': 2726, // ADO Den Haag
    'FC Utrecht': 153, // FC Utrecht
    'SC Cambuur': 3736, // SC Cambuur
  },
  'tur.1': {
    'Galatasaray': 432, // Galatasaray
    'Genclerbirligi': 996, // Genclerbirligi
    'Besiktas JK': 1895, // Besiktas
    'Fenerbahce': 436, // Fenerbahce
    'Amed Sportif Faaliyetler': 132335, // Amed SFK
    'Kocaelispor': 995, // Kocaelispor
    'Caykur Rizespor': 7656, // Caykur Rizespor
    'Kasimpasa': 6870, // Kasimpasa
    'Basaksehir FK': 7914, // Istanbul Basaksehir
    'Samsunspor': 11429, // Samsunspor
    'Trabzonspor': 997, // Trabzonspor
    'Alanyaspor': 9078, // Alanyaspor
    'Gaziantep FK': 20070, // Gaziantep FK
    'Eyupspor': 20729, // Eyupspor
    'Goztepe': 789, // Goztepe
    'Corum FK': 132334, // Çorum FK
    'Erzurumspor FK': 19267, // Erzurum BB
    'Konyaspor': 7648, // Konyaspor
  },
  'ger.1': {
    'FC Bayern Munchen': 132, // Bayern Munich
    'SC Freiburg': 126, // SC Freiburg
    'RB Leipzig': 11420, // RB Leipzig
    'FC Augsburg': 3841, // FC Augsburg
    'Borussia Dortmund': 124, // Borussia Dortmund
    'SV 07 Elversberg': 10388, // SV Elversberg
    '1. FC Koln': 122, // FC Cologne
    'Eintracht Frankfurt': 125, // Eintracht Frankfurt
    '1. FC Union Berlin': 598, // 1. FC Union Berlin
    '1. FSV Mainz 05': 2950, // Mainz
    'SC Paderborn 07': 3307, // SC Paderborn 07
    'TSG Hoffenheim': 7911, // TSG Hoffenheim
    'Bayer 04 Leverkusen': 131, // Bayer Leverkusen
    'Hamburger SV': 127, // Hamburg SV
    'SV Werder Bremen': 137, // Werder Bremen
    'FC Schalke 04': 133, // Schalke 04
    "Borussia M'gladbach": 268, // Borussia Mönchengladbach
    'VfB Stuttgart': 134, // VfB Stuttgart
  },
}

const CLUB_INDEX = new Map<string, Club>(
  Object.entries(CLUBS_BY_LEAGUE).flatMap(([league, clubs]) =>
    Object.entries(clubs).map(
      ([name, id]) =>
        [name, { source: league === 'pol.1' ? 'livescore' : 'espn', league, teamId: String(id) }] as const
    )
  )
)

export function findClub(name: string | null | undefined): Club | null {
  return (name && CLUB_INDEX.get(name)) || null
}

/** Every club name a source covers, with its team in that source. */
export function clubsOfSource(source: SourceName): Array<[name: string, club: Club]> {
  return [...CLUB_INDEX].filter(([, club]) => club.source === source)
}
