// "zone|country|cities" – several cities can share a zone.
const RAW = `America/Los_Angeles|United States|San Francisco,Los Angeles,Seattle,San Diego,Portland,Las Vegas,San Jose,Sacramento
America/Denver|United States|Denver,Salt Lake City,Albuquerque
America/Boise|United States|Boise
America/Phoenix|United States|Phoenix
America/Chicago|United States|Chicago,Houston,Dallas,Austin,Minneapolis,New Orleans,Nashville,St. Louis,Kansas City,San Antonio,Milwaukee
America/New_York|United States|New York,Boston,Washington DC,Miami,Atlanta,Philadelphia,Orlando,Charlotte,Raleigh,Pittsburgh,Tampa,Cleveland,Baltimore
America/Detroit|United States|Detroit
America/Indiana/Indianapolis|United States|Indianapolis
America/Anchorage|United States|Anchorage
Pacific/Honolulu|United States|Honolulu
America/Vancouver|Canada|Vancouver
America/Edmonton|Canada|Calgary,Edmonton
America/Winnipeg|Canada|Winnipeg
America/Toronto|Canada|Toronto,Montreal,Ottawa,Quebec City
America/Halifax|Canada|Halifax
America/St_Johns|Canada|St. John's
America/Mexico_City|Mexico|Mexico City,Guadalajara,Monterrey
America/Cancun|Mexico|Cancun
America/Tijuana|Mexico|Tijuana
America/Havana|Cuba|Havana
America/Jamaica|Jamaica|Kingston
America/Puerto_Rico|Puerto Rico|San Juan
America/Panama|Panama|Panama City
America/Costa_Rica|Costa Rica|San Jose
America/Guatemala|Guatemala|Guatemala City
America/Bogota|Colombia|Bogota,Medellin
America/Lima|Peru|Lima,Cusco
America/Guayaquil|Ecuador|Quito,Guayaquil
America/Caracas|Venezuela|Caracas
America/La_Paz|Bolivia|La Paz
America/Santiago|Chile|Santiago
America/Argentina/Buenos_Aires|Argentina|Buenos Aires
America/Montevideo|Uruguay|Montevideo
America/Sao_Paulo|Brazil|Sao Paulo,Rio de Janeiro,Brasilia
Atlantic/Reykjavik|Iceland|Reykjavik
Atlantic/Azores|Portugal|Ponta Delgada
Europe/London|United Kingdom|London,Manchester,Edinburgh,Birmingham,Glasgow,Bristol
Europe/Dublin|Ireland|Dublin
Europe/Lisbon|Portugal|Lisbon,Porto
Europe/Madrid|Spain|Madrid,Barcelona,Malaga,Valencia
Europe/Paris|France|Paris,Nice,Lyon,Marseille
Europe/Brussels|Belgium|Brussels
Europe/Amsterdam|Netherlands|Amsterdam,Rotterdam,Eindhoven
Europe/Luxembourg|Luxembourg|Luxembourg
Europe/Berlin|Germany|Berlin,Munich,Frankfurt,Hamburg,Dusseldorf,Stuttgart,Cologne
Europe/Zurich|Switzerland|Zurich,Geneva,Basel
Europe/Vienna|Austria|Vienna
Europe/Rome|Italy|Rome,Milan,Venice,Florence,Naples
Europe/Malta|Malta|Valletta
Europe/Copenhagen|Denmark|Copenhagen
Europe/Oslo|Norway|Oslo
Europe/Stockholm|Sweden|Stockholm,Gothenburg
Europe/Helsinki|Finland|Helsinki
Europe/Tallinn|Estonia|Tallinn
Europe/Riga|Latvia|Riga
Europe/Vilnius|Lithuania|Vilnius
Europe/Warsaw|Poland|Warsaw,Krakow
Europe/Prague|Czechia|Prague
Europe/Budapest|Hungary|Budapest
Europe/Bucharest|Romania|Bucharest
Europe/Sofia|Bulgaria|Sofia
Europe/Belgrade|Serbia|Belgrade
Europe/Zagreb|Croatia|Zagreb,Split,Dubrovnik
Europe/Athens|Greece|Athens
Europe/Istanbul|Turkey|Istanbul,Ankara,Antalya
Europe/Kiev|Ukraine|Kyiv
Europe/Moscow|Russia|Moscow,St. Petersburg
Asia/Tbilisi|Georgia|Tbilisi
Asia/Yerevan|Armenia|Yerevan
Asia/Baku|Azerbaijan|Baku
Africa/Casablanca|Morocco|Casablanca,Marrakesh
Africa/Algiers|Algeria|Algiers
Africa/Tunis|Tunisia|Tunis
Africa/Cairo|Egypt|Cairo
Africa/Lagos|Nigeria|Lagos,Abuja
Africa/Accra|Ghana|Accra
Africa/Dakar|Senegal|Dakar
Africa/Nairobi|Kenya|Nairobi
Africa/Addis_Ababa|Ethiopia|Addis Ababa
Africa/Dar_es_Salaam|Tanzania|Dar es Salaam,Zanzibar
Africa/Kampala|Uganda|Kampala
Africa/Kigali|Rwanda|Kigali
Africa/Johannesburg|South Africa|Johannesburg,Cape Town,Durban
Indian/Mauritius|Mauritius|Port Louis
Asia/Jerusalem|Israel|Tel Aviv,Jerusalem
Asia/Beirut|Lebanon|Beirut
Asia/Amman|Jordan|Amman
Asia/Riyadh|Saudi Arabia|Riyadh,Jeddah
Asia/Kuwait|Kuwait|Kuwait City
Asia/Bahrain|Bahrain|Manama
Asia/Qatar|Qatar|Doha
Asia/Dubai|United Arab Emirates|Dubai,Abu Dhabi
Asia/Muscat|Oman|Muscat
Asia/Tehran|Iran|Tehran
Asia/Karachi|Pakistan|Karachi,Lahore,Islamabad
Asia/Kolkata|India|Mumbai,Delhi,Bengaluru,Pune,Hyderabad,Chennai,Kolkata,Ahmedabad,Goa,Kochi,Jaipur,Nagpur
Asia/Kathmandu|Nepal|Kathmandu
Asia/Colombo|Sri Lanka|Colombo
Asia/Dhaka|Bangladesh|Dhaka
Indian/Maldives|Maldives|Male
Asia/Tashkent|Uzbekistan|Tashkent
Asia/Almaty|Kazakhstan|Almaty
Asia/Yangon|Myanmar|Yangon
Asia/Bangkok|Thailand|Bangkok,Phuket,Chiang Mai
Asia/Ho_Chi_Minh|Vietnam|Ho Chi Minh City,Hanoi,Da Nang
Asia/Phnom_Penh|Cambodia|Phnom Penh,Siem Reap
Asia/Kuala_Lumpur|Malaysia|Kuala Lumpur,Penang
Asia/Singapore|Singapore|Singapore
Asia/Jakarta|Indonesia|Jakarta
Asia/Makassar|Indonesia|Bali
Asia/Manila|Philippines|Manila,Cebu
Asia/Hong_Kong|Hong Kong|Hong Kong
Asia/Macau|Macau|Macau
Asia/Taipei|Taiwan|Taipei
Asia/Shanghai|China|Shanghai,Beijing,Shenzhen,Guangzhou,Chengdu
Asia/Seoul|South Korea|Seoul,Busan
Asia/Tokyo|Japan|Tokyo,Osaka,Kyoto,Sapporo,Fukuoka
Asia/Ulaanbaatar|Mongolia|Ulaanbaatar
Australia/Perth|Australia|Perth
Australia/Darwin|Australia|Darwin
Australia/Adelaide|Australia|Adelaide
Australia/Brisbane|Australia|Brisbane,Cairns,Gold Coast
Australia/Sydney|Australia|Sydney,Canberra
Australia/Melbourne|Australia|Melbourne
Australia/Hobart|Australia|Hobart
Pacific/Auckland|New Zealand|Auckland,Wellington,Christchurch,Queenstown
Pacific/Fiji|Fiji|Suva,Nadi
Pacific/Guam|Guam|Guam
Pacific/Tahiti|French Polynesia|Papeete`;
const canon = tz => { try { return new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone; } catch { return null; } };
export const CITIES = RAW.split('\n').flatMap(l => {
  const [tz, country, names] = l.split('|');
  return canon(tz) ? names.split(',').map(name => ({ name, country, tz })) : [];
});
// Zones the phone knows that the list above lacks.
const known = new Set(CITIES.map(c => canon(c.tz)));
for (const tz of Intl.supportedValuesOf?.('timeZone') ?? [])
  if (tz.includes('/') && !tz.startsWith('Etc/') && !known.has(canon(tz)))
    CITIES.push({ name: tz.split('/').pop().replaceAll('_', ' '), country: tz.split('/')[0], tz });

const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f.']/g, '').toLowerCase();
export function search(q) {
  q = plain(q.trim());
  if (!q) return [];
  const score = c => { const n = plain(c.name); return n.startsWith(q) ? 0 : n.includes(' ' + q) ? 1 : plain(c.country).startsWith(q) ? 2 : n.includes(q) ? 3 : 9; };
  return CITIES.map(c => [score(c), c]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 7).map(x => x[1]);
}
export function deviceCity() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return CITIES.find(c => canon(c.tz) === canon(tz)) ?? null;
}
