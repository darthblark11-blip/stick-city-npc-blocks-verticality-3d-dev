'use strict';
// Off-brand businesses for a baked city. Every business the map names becomes
// a parody of itself: a chain by a hand-made pun on its name, in colours in the
// spirit of its own; a local shop by a twist of its own name. Nothing real goes
// on a sign -- no trademark, no logo, no real name -- and the baked asset keeps
// only the off-brand names. A commercial building the map says nothing about
// can be given an invented business of a kind that suits its street.
//
//   const { offBrand, inventBusiness, KINDS } = require('./brands');
//   offBrand(tags, seed) -> { name, kind, pal: { m, a, t }, chain } | null
//   inventBusiness(kind, seed) -> { name, kind, pal }

// Business kinds, in the asset's order (the asset stores the index).
const KINDS = ['shop', 'fast_food', 'restaurant', 'cafe', 'bar', 'fuel', 'pharmacy', 'bank', 'grocery', 'convenience',
  'auto', 'hotel', 'casino', 'office', 'church', 'cinema', 'beauty', 'clothes', 'liquor', 'ice_cream', 'brewery', 'post',
  'stadium', 'gym', 'laundry', 'hardware', 'bakery', 'phone', 'insurance', 'law'];

// m: the sign board, a: the accent (awning, canopy stripe, roof band), t: the lettering.
const pal = (m, a, t) => ({ m, a, t });
const RED = [204, 36, 32], YEL = [255, 200, 40], WHT = [250, 248, 240], BLK = [28, 26, 30], GRN = [24, 120, 70];
const BLU = [30, 76, 160], ORG = [236, 120, 24], NAVY = [24, 40, 80], PURP = [92, 44, 120], GOLD = [212, 170, 72];

// Chains: [what the map calls it, off-brand name, kind, palette].
const CHAINS = [
  [/^mc ?donald/i, "McDougal's", 'fast_food', pal(RED, YEL, YEL)],
  [/^burger king/i, 'Burger Baron', 'fast_food', pal([240, 140, 40], [200, 30, 30], [60, 30, 20])],
  [/^wendy/i, "Wendell's", 'fast_food', pal(WHT, RED, RED)],
  [/^taco bell/i, 'Taco Belle', 'fast_food', pal(PURP, [236, 0, 140], WHT)],
  [/^(kfc|kentucky fried)/i, "Colonel Cluck's", 'fast_food', pal(RED, WHT, WHT)],
  [/^subway/i, 'Subwave', 'fast_food', pal(GRN, YEL, YEL)],
  [/^jimmy john/i, "Jimmy Juan's", 'fast_food', pal(WHT, RED, BLK)],
  [/^domino/i, 'Dominion Pizza', 'fast_food', pal(BLU, RED, WHT)],
  [/^pizza hut/i, 'Pizza Hutch', 'fast_food', pal(RED, BLK, WHT)],
  [/^papa john/i, "Papa Jon's", 'fast_food', pal(GRN, RED, WHT)],
  [/^little caesar/i, "Little Cicero's", 'fast_food', pal(ORG, BLK, WHT)],
  [/^dunkin/i, "Dunkerz", 'cafe', pal([255, 120, 0], [230, 40, 130], WHT)],
  [/^starbucks/i, 'Starbrew Coffee', 'cafe', pal([0, 112, 74], WHT, WHT)],
  [/^dairy queen/i, 'Dairy Duchess', 'ice_cream', pal(RED, BLU, WHT)],
  [/^culver/i, "Culvert's", 'fast_food', pal(BLU, WHT, WHT)],
  [/^popeyes/i, "Poppy's Chicken", 'fast_food', pal(ORG, RED, WHT)],
  [/^arby/i, "Barby's", 'fast_food', pal(RED, WHT, WHT)],
  [/^sonic/i, 'Sonik Drive-In', 'fast_food', pal(BLU, RED, WHT)],
  [/^white castle/i, 'White Palace', 'fast_food', pal(WHT, BLU, BLU)],
  [/^portillo/i, "Portello's", 'restaurant', pal(RED, [250, 230, 200], WHT)],
  [/^chipotle/i, 'Chalupotle Grill', 'fast_food', pal([140, 30, 20], WHT, WHT)],
  [/^panera/i, 'Panora Bread', 'cafe', pal([90, 110, 40], WHT, WHT)],
  [/^jersey mike/i, "Jersey Mack's", 'fast_food', pal(BLU, RED, WHT)],
  [/^chick-?fil-?a/i, 'Chick-n-Fil', 'fast_food', pal(RED, WHT, WHT)],
  [/^denny/i, "Lenny's Diner", 'restaurant', pal(YEL, RED, RED)],
  [/^ihop/i, "Int'l House of Flapjacks", 'restaurant', pal(BLU, RED, WHT)],
  [/^applebee/i, "Applebean's", 'restaurant', pal(RED, GRN, WHT)],
  [/^buffalo wild wings/i, 'Bison Wild Wings', 'bar', pal(YEL, BLK, BLK)],
  [/^five guys/i, 'Six Dudes Burgers', 'fast_food', pal(RED, WHT, WHT)],
  [/^steak.?n.?shake/i, "Steak 'n Quake", 'fast_food', pal(BLK, RED, WHT)],
  [/^wingstop/i, 'Wing Stoppe', 'fast_food', pal(GRN, WHT, WHT)],
  [/^baskin/i, 'Baskin-Robbers', 'ice_cream', pal([236, 0, 140], BLU, WHT)],
  [/^la michoacana/i, 'La Michoacanita', 'ice_cream', pal([236, 0, 140], GRN, WHT)],
  [/^shell\b/i, 'Shill', 'fuel', pal(YEL, RED, RED)],
  [/^(bp\b|bp shop|bp pulse)/i, 'B&P', 'fuel', pal(GRN, YEL, WHT)],
  [/^exxon/i, 'Exxoff', 'fuel', pal(RED, BLU, WHT)],
  [/^mobil/i, 'Nobil', 'fuel', pal(BLU, RED, WHT)],
  [/^marathon/i, 'Sprinthon', 'fuel', pal(BLU, RED, WHT)],
  [/^speedway/i, 'Speedwhey', 'fuel', pal(RED, YEL, WHT)],
  [/^citgo/i, 'Citgone', 'fuel', pal(WHT, RED, BLU)],
  [/^phillips 66/i, 'Phillips 67', 'fuel', pal(BLK, RED, WHT)],
  [/^clark/i, 'Clerk Gas', 'fuel', pal(WHT, RED, RED)],
  [/^circle k/i, 'Circle Q', 'convenience', pal(RED, ORG, WHT)],
  [/^7.?eleven/i, '6-Twelve', 'convenience', pal(WHT, GRN, ORG)],
  [/^thorntons/i, 'Thistletons', 'fuel', pal(RED, WHT, WHT)],
  [/^casey/i, "Kasey's", 'fuel', pal(RED, YEL, WHT)],
  [/^tiger mart/i, 'Kitty Mart', 'convenience', pal(ORG, BLK, WHT)],
  [/^walgreens/i, 'Walgrains', 'pharmacy', pal(RED, WHT, WHT)],
  [/^cvs/i, 'CVZ Pharmacy', 'pharmacy', pal(RED, WHT, WHT)],
  [/^dollar general/i, 'Dollar Colonel', 'shop', pal(YEL, BLK, BLK)],
  [/^family dollar/i, 'Family Nickel', 'shop', pal(ORG, WHT, WHT)],
  [/^dollar tree/i, 'Dollar Shrub', 'shop', pal(GRN, WHT, WHT)],
  [/^autozone/i, 'AutoZonk', 'auto', pal(ORG, RED, WHT)],
  [/^o.?reilly/i, "O'Rally Auto Parts", 'auto', pal(GRN, WHT, WHT)],
  [/^advance auto/i, 'Retreat Auto Parts', 'auto', pal(RED, YEL, WHT)],
  [/^ace hardware/i, 'Deuce Hardware', 'hardware', pal(RED, WHT, WHT)],
  [/^menards/i, 'Menwards', 'hardware', pal(GRN, YEL, WHT)],
  [/^home depot/i, 'Home Despot', 'hardware', pal(ORG, WHT, WHT)],
  [/^walmart/i, 'Wallmort', 'shop', pal(BLU, YEL, WHT)],
  [/^target/i, 'Bullseye Mart', 'shop', pal(RED, WHT, WHT)],
  [/^aldi/i, 'Aldo Foods', 'grocery', pal(NAVY, ORG, WHT)],
  [/^jewel/i, 'Jewel-Ostrich', 'grocery', pal(RED, WHT, WHT)],
  [/^mariano/i, "Marianne's Market", 'grocery', pal(BLK, GOLD, WHT)],
  [/^meijer/i, 'Meijor', 'grocery', pal(BLU, RED, WHT)],
  [/^save.?a.?lot/i, 'Save-A-Bunch', 'grocery', pal(BLU, YEL, WHT)],
  [/^gamestop/i, 'GameSlop', 'shop', pal(BLK, RED, WHT)],
  [/^t-?mobile/i, 'Tee-Mobyle', 'phone', pal([226, 0, 116], WHT, WHT)],
  [/^verizon/i, 'Horizon Wireless', 'phone', pal(BLK, RED, WHT)],
  [/^at&t/i, 'AT&Tea', 'phone', pal([0, 150, 214], WHT, WHT)],
  [/^cricket/i, 'Grasshopper Wireless', 'phone', pal(GRN, WHT, WHT)],
  [/^boost/i, 'Boast Mobile', 'phone', pal(ORG, BLK, BLK)],
  [/^h ?& ?r block/i, 'H&R Blob', 'office', pal(GRN, WHT, WHT)],
  [/^western union/i, 'Eastern Union', 'bank', pal(YEL, BLK, BLK)],
  [/^chase/i, 'Chaise Bank', 'bank', pal(NAVY, WHT, WHT)],
  [/^bank of america/i, 'Bank of Amerigo', 'bank', pal(NAVY, RED, WHT)],
  [/^pnc/i, 'PNG Bank', 'bank', pal(ORG, NAVY, WHT)],
  [/^fifth third/i, 'Sixth Fourth Bank', 'bank', pal(GRN, NAVY, WHT)],
  [/^u\.?s\.? bank/i, 'UZ Bank', 'bank', pal(NAVY, RED, WHT)],
  [/^bmo/i, 'BMQ Bank', 'bank', pal(BLU, RED, WHT)],
  [/^old national/i, 'Olde National Bank', 'bank', pal(NAVY, GOLD, WHT)],
  [/^first midwest/i, 'Second Midwest Bank', 'bank', pal(NAVY, WHT, WHT)],
  [/^wintrust/i, 'Wintrusty Bank', 'bank', pal(BLU, WHT, WHT)],
  [/^huntington/i, 'Hungington Bank', 'bank', pal(GRN, WHT, WHT)],
  [/^holiday inn/i, 'Holiday Inne', 'hotel', pal(GRN, WHT, WHT)],
  [/^hampton/i, 'Hamptown Inn', 'hotel', pal(NAVY, WHT, WHT)],
  [/^best western/i, 'Best Eastern', 'hotel', pal(BLU, YEL, WHT)],
  [/^super 8/i, 'Super 9 Motel', 'hotel', pal(RED, YEL, WHT)],
  [/^motel 6/i, 'Motel 7', 'hotel', pal(BLU, RED, WHT)],
  [/^days inn/i, 'Nights Inn', 'hotel', pal(BLU, YEL, WHT)],
  [/^(harrah|caesar)/i, "Harrow's Casino", 'casino', pal([120, 20, 30], GOLD, GOLD)],
  [/^hollywood casino/i, 'Hollowood Casino', 'casino', pal(BLK, GOLD, GOLD)],
  [/^(duly|dupage medical)/i, 'Dooley Health Field', 'stadium', pal(BLU, WHT, WHT)],
  [/^amc\b/i, 'AMZ Cinemas', 'cinema', pal(BLK, RED, WHT)],
  [/^planet fitness/i, 'Planet Fitnest', 'gym', pal(PURP, YEL, WHT)],
  [/^great clips/i, 'Good Clips', 'beauty', pal(BLU, WHT, WHT)],
  [/^supercuts/i, 'Superkutz', 'beauty', pal(RED, WHT, WHT)],
  [/^(united states post|usps)/i, 'Post Office', 'post', pal(NAVY, RED, WHT)],
];

// Words a twist leaves alone: the trade, the town, and the small words.
// Joliet's own spots, each given a pun a local would catch in place of the
// one-letter twist the rest get. Keyed on the real name, which never reaches
// the asset; the business keeps its own kind and colours.
const LOCAL = [
  [/^juliet'?s tavern/i, "Romeo's Tavern"],
  [/^rich (&|and) creamy/i, 'Rich & Dreamy'],
  [/^the blue taco/i, 'The Blue Tamale'],
  [/^the forge\b/i, 'The Anvil'],
  [/^elder brewing/i, 'Elderberry Brewing Co.'],
  [/^mygrain brewing/i, 'MyGrind Brewing Company'],
  [/^judge'?s bar/i, "Jury's Bar"],
  [/^maneuvers/i, 'Manners & Co.'],
  [/^vela.?s restaurant/i, "Candela's Restaurant & Lounge"],
  [/^puerto escondido/i, 'Puerto Perdido'],
  [/^taquer[ií]a los comales/i, 'Taquería Los Tamales'],
  [/^taquer[ií]a casa blanca/i, 'Taquería Casa Rosada'],
  [/^supermercado casa blanca/i, 'Supermercado Casa Rosada'],
  [/^super mercados el g[uü]ero/i, 'Super Mercados El Güerito'],
  [/^carnicer[ií]a r[ií]o grande/i, 'Carnicería Río Chico'],
  [/^plaza robles/i, 'Plaza Pinos'],
  [/^el camale[oó]n/i, 'La Iguana Bar and Grill'],
  [/^la pupusera/i, 'La Pupusería Linda'],
  [/^tamales korinna/i, 'Tamales Karina'],
  [/^catrina/i, "Calavera's"],
  [/^hotel plaza/i, 'Hotel Piazza'],
  [/^andy'?s handyman/i, "Randy's Handyman Service"],
  [/^joe'?s food mart/i, "Moe's Food Mart"],
  [/^joliet discount zone/i, 'Joliet Discount Corner'],
];
const KEEP = new Set(('a an and & the of de del la las los el y en on at in to for co co. company inc inc. llc ltd ' +
  'joliet chicago illinois will county route 66 downtown cass jefferson collins ottawa scott clinton washington ' +
  'van buren cass broadway river des plaines nicholson raynor center centre plaza main ' +
  'food foods mart market supermarket supermercado supermercados mercado carniceria carnicería tienda panaderia panadería ' +
  'restaurant restaurante grill bar pub tavern lounge cafe café coffee diner pizza pizzeria taco tacos taqueria taquería ' +
  'tamales pupuseria pupusera bakery deli kitchen house chophouse steakhouse brewing brewery tap room taproom cantina ' +
  'shop store discount zone liquors liquor wine spirits beauty salon barber barbers nails tattoo laundromat laundry ' +
  'cleaners auto repair tire tires parts body service services handyman insurance law office offices associates ' +
  'attorney attorneys realty bank church hotel motel inn gym fitness boxing studio clothing fashion boutique ' +
  'pharmacy drugs health dental clinic medical center express plus super mini quick quik fresh ' +
  'street st st. avenue ave ave. road rd rd. boulevard blvd lane square park north south east west new old').split(/\s+/));
const FIRST = ['Moe', 'Joe', 'Sal', 'Lou', 'Vic', 'Rudy', 'Gus', 'Hank', 'Dot', 'Rosa', 'Lupe', 'Nico', 'Tito', 'Benny',
  'Flo', 'Marty', 'Del', 'Rita', 'Chuy', 'Pepe', 'Kiki', 'Lalo', 'Mona', 'Otis'];
const CONS = 'BCDFGHJKLMNPRSTVWZ';
// One deterministic draw in [0, 1) for a seed and a salt.
function hash01(seed, salt) {
  let h = 2166136261;
  const s = String(seed) + '|' + salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
// A twist of a word: its first consonant sound traded for another.
function twistWord(w, seed, salt) {
  const m = /^([^A-Za-zÁÉÍÓÚáéíóúÑñ]*)([B-DF-HJ-NP-TV-XZb-df-hj-np-tv-xz][B-DF-HJ-NP-TV-XZb-df-hj-np-tv-xz]?|)(.*)$/.exec(w);
  if (!m) return w;
  const [, pre, head, rest] = m;
  if (!rest) return w;
  let c = CONS[Math.floor(hash01(seed, salt) * CONS.length)];
  if (head && c === head[0].toUpperCase()) c = CONS[(CONS.indexOf(c) + 5) % CONS.length];
  const cased = head && head[0] === head[0].toLowerCase() ? c.toLowerCase() : c;
  return pre + cased + (head ? '' : rest[0].toLowerCase()) + (head ? rest : rest.slice(1));
}
// A local business's own name, given ONE twist that keeps it recognisable: a
// number moves on by one (Route 66 Diner -> Route 67 Diner), else a first name
// with a possessive becomes another (Joe's -> Moe's), a lone letter moves along
// the alphabet (S & T -> V & T), or the first word of its own (not the trade,
// not the town) trades its first sound.
function twistName(name, seed) {
  const words = name.replace(/\s+/g, ' ').trim().split(' ');
  const num = words.findIndex((w) => /^\d+$/.test(w));
  if (num >= 0) { words[num] = String(+words[num] + 1); return words.join(' '); }
  for (let i = 0; i < words.length; i++) {
    const w = words[i], bare = w.toLowerCase().replace(/[’'`]s$|[.,!?:;]+$/g, '');
    if (!bare || KEEP.has(bare)) continue;
    if (/^[A-Za-z]$/.test(bare)) {
      words[i] = String.fromCharCode(65 + (bare.toUpperCase().charCodeAt(0) - 65 + 3 + Math.floor(hash01(seed, 'l' + i) * 9)) % 26);
      return words.join(' ');
    }
    const poss = /^([A-Z][a-z]+)([’'`]s|s)$/.exec(w);
    if (poss && (poss[2].length > 1 || FIRST.some((f) => f.toLowerCase() === poss[1].toLowerCase()))) {
      let f = FIRST[Math.floor(hash01(seed, 'f' + i) * FIRST.length)];
      if (f.toLowerCase() === poss[1].toLowerCase()) f = FIRST[(FIRST.indexOf(f) + 7) % FIRST.length];
      words[i] = f + "'s";
      return words.join(' ');
    }
    const t = twistWord(w, seed, 'w' + i);
    if (t !== w) { words[i] = t; return words.join(' '); }
  }
  return null;
}

// Not businesses: worship, government, schools, civic venues. They get no
// off-brand version -- their names are not anyone's brand to parody.
const NOT_BUSINESS_A = new Set(['place_of_worship', 'theatre', 'townhall', 'courthouse', 'police', 'fire_station', 'school',
  'college', 'university', 'library', 'community_centre', 'social_facility', 'parking', 'events_venue', 'prison', 'shelter',
  'bus_station', 'toilets', 'fountain', 'vending_machine', 'charging_station', 'post_box', 'arts_centre', 'hospital']);
const NOT_BUSINESS_O = new Set(['government', 'religion', 'association', 'ngo', 'educational_institution', 'diplomatic', 'political_party']);
// The kind of business a map entry is, or null when it is not a business.
function kindOf(t) {
  const a = t.amenity || '', s = t.shop || '', o = t.office || '', c = t.craft || '', tr = t.tourism || '';
  if (NOT_BUSINESS_A.has(a) || NOT_BUSINESS_O.has(o)) return null;
  if (a === 'fuel' || s === 'fuel') return 'fuel';
  if (a === 'fast_food') return 'fast_food';
  if (a === 'restaurant' || a === 'food_court') return 'restaurant';
  if (a === 'cafe') return 'cafe';
  if (a === 'ice_cream' || s === 'ice_cream') return 'ice_cream';
  if (a === 'bar' || a === 'pub' || a === 'nightclub') return 'bar';
  if (c === 'brewery' || c === 'distillery' || c === 'winery') return 'brewery';
  if (a === 'pharmacy' || s === 'chemist') return 'pharmacy';
  if (a === 'bank' || a === 'atm' || a === 'bureau_de_change' || s === 'money_lender' || s === 'pawnbroker') return 'bank';
  if (a === 'casino') return 'casino';
  if (a === 'cinema') return 'cinema';
  if (a === 'post_office') return 'post';
  if (tr === 'hotel' || tr === 'motel' || tr === 'guest_house') return 'hotel';
  if (t.leisure === 'fitness_centre') return 'gym';
  if (['supermarket', 'grocery', 'greengrocer', 'butcher', 'deli', 'seafood', 'frozen_food'].includes(s)) return s === 'butcher' ? 'grocery' : 'grocery';
  if (['convenience', 'kiosk', 'general', 'variety_store', 'tobacco'].includes(s)) return 'convenience';
  if (['alcohol', 'wine', 'beverages'].includes(s)) return 'liquor';
  if (['car_repair', 'car_parts', 'tyres', 'car', 'motorcycle'].includes(s) || a === 'car_wash' || a === 'car_rental') return 'auto';
  if (['hairdresser', 'beauty', 'cosmetics', 'massage', 'tattoo', 'piercing'].includes(s)) return 'beauty';
  if (['clothes', 'shoes', 'boutique', 'fashion', 'jewelry', 'bag'].includes(s)) return 'clothes';
  if (['hardware', 'doityourself', 'trade', 'paint', 'garden_centre'].includes(s)) return 'hardware';
  if (s === 'bakery' || s === 'pastry' || s === 'confectionery') return 'bakery';
  if (s === 'laundry' || s === 'dry_cleaning') return 'laundry';
  if (s === 'mobile_phone' || s === 'telecommunication' || s === 'electronics') return 'phone';
  if (o === 'insurance') return 'insurance';
  if (o === 'lawyer' || o === 'notary') return 'law';
  if (o) return 'office';
  if (s) return 'shop';
  return null;
}

// Palettes for a local business of a kind (one is picked by its seed).
const KIND_PAL = {
  shop: [pal([40, 96, 150], WHT, WHT), pal([150, 40, 40], WHT, WHT), pal([40, 120, 90], YEL, WHT)],
  fast_food: [pal(RED, YEL, WHT), pal(ORG, RED, WHT), pal([40, 120, 60], YEL, WHT)],
  restaurant: [pal([120, 30, 30], GOLD, WHT), pal([30, 90, 60], [230, 200, 120], WHT), pal([200, 90, 20], [40, 120, 60], WHT), pal(BLK, RED, WHT)],
  cafe: [pal([80, 50, 30], [230, 200, 150], WHT), pal([30, 80, 70], WHT, WHT)],
  bar: [pal(BLK, GOLD, GOLD), pal([60, 20, 30], [220, 160, 60], WHT), pal([20, 50, 40], [200, 180, 120], WHT)],
  fuel: [pal(RED, WHT, WHT), pal(BLU, YEL, WHT)],
  pharmacy: [pal(RED, WHT, WHT), pal([20, 110, 80], WHT, WHT)],
  bank: [pal(NAVY, GOLD, WHT), pal([20, 70, 60], WHT, WHT)],
  grocery: [pal([30, 120, 50], RED, WHT), pal(RED, YEL, WHT), pal([220, 120, 20], GRN, WHT)],
  convenience: [pal(RED, YEL, WHT), pal(BLU, RED, WHT), pal(GRN, ORG, WHT)],
  auto: [pal(RED, BLK, WHT), pal([230, 110, 10], BLK, WHT), pal(BLU, YEL, WHT)],
  hotel: [pal(NAVY, GOLD, WHT)], casino: [pal([120, 20, 30], GOLD, GOLD)], office: [pal([60, 64, 72], WHT, WHT)],
  church: [pal([90, 60, 40], GOLD, WHT)], cinema: [pal(BLK, RED, YEL)], beauty: [pal([200, 60, 130], WHT, WHT), pal(BLK, [240, 180, 200], WHT)],
  clothes: [pal(BLK, WHT, WHT), pal([150, 30, 90], WHT, WHT)], liquor: [pal([120, 20, 40], GOLD, WHT), pal(BLK, YEL, YEL)],
  ice_cream: [pal([236, 0, 140], [120, 200, 230], WHT), pal([120, 200, 230], [236, 0, 140], WHT)], brewery: [pal([60, 40, 24], GOLD, GOLD)],
  post: [pal(NAVY, RED, WHT)], stadium: [pal(BLU, WHT, WHT)], gym: [pal(BLK, YEL, YEL)], laundry: [pal([40, 140, 200], WHT, WHT)],
  hardware: [pal(RED, WHT, WHT), pal(GRN, YEL, WHT)], bakery: [pal([240, 220, 190], [180, 90, 60], [120, 60, 30])],
  phone: [pal([226, 0, 116], WHT, WHT), pal(BLU, WHT, WHT)], insurance: [pal([30, 70, 140], WHT, WHT)], law: [pal([40, 40, 50], GOLD, WHT)],
};
function kindPal(kind, seed) { const list = KIND_PAL[kind] || KIND_PAL.shop; return list[Math.floor(hash01(seed, 'pal') * list.length)]; }

// The off-brand version of a map entry's business, or null when it is none.
function offBrand(t, seed) {
  if (!t) return null;
  const kind = kindOf(t);
  // A brand tag is a chain wherever it is; a chain's name is one only on a business.
  for (const [re, n, ck, p] of CHAINS) if ((t.brand && re.test(t.brand)) || (kind && t.name && re.test(t.name))) return { name: n, kind: ck, pal: p, chain: true };
  if (!kind) return null;
  // An office's name is usually a person's: those get an invented one.
  if (!t.name || kind === 'law' || kind === 'insurance' || kind === 'office') return inventBusiness(kind, seed);
  for (const [re, n] of LOCAL) if (re.test(t.name)) return { name: n, kind, pal: kindPal(kind, seed), chain: false };
  const twisted = twistName(t.name, seed);
  return { name: twisted || inventBusiness(kind, seed).name, kind, pal: kindPal(kind, seed), chain: false };
}

// Invented businesses for the storefronts the map says nothing about, in the
// spirit of downtown Joliet: diners, taquerias, taps and corner shops.
const BANK = {
  restaurant: ["{F}'s Grill", 'Taquería {S}', 'Cocina {S}', 'Route 67 Diner', 'The Rusty Skillet', "{F}'s Family Restaurant", 'Restaurante {S}', 'Pupusería {S}'],
  fast_food: ["{F}'s Burgers", 'Hot Dog {S}', 'Chicken Shack', "{F}'s Beef & Dogs", 'Gyros Palace'],
  cafe: ['Steel City Coffee', 'The Grind House', 'Bean There', "{F}'s Café"],
  bar: ['The Rusty Rail', "{F}'s Tap", 'Bridge Street Pub', 'The Last Call', 'Iron Horse Tavern', 'The Lock & Key'],
  convenience: ['Quik-E Food Mart', 'Corner Stop', "{F}'s Mini Mart", 'Stateline Liquor & Food'],
  shop: ['Discount Kingdom', "{F}'s Thrift", 'Dollar Daze', 'Joliet Pawn & Gold', 'Steel City Records', 'Party Planet'],
  beauty: ["{F}'s Barber Shop", 'Fresh Fade Barbers', 'Glam Nails', 'Ink & Iron Tattoo', 'Salón {S}'],
  clothes: ['Moda {S}', 'Boutique {S}', 'Kicks Corner', 'Bridal {S}'],
  office: ["{F} & {F} Associates", 'Prairie State Realty', 'Will County Tax Service', 'Old Canal Title Co.'],
  law: ["{F} & {F} Law", 'Law Office of {F} {L}'],
  insurance: ["{F} {L} Insurance", 'Prairie Mutual Insurance'],
  bank: ['Prairie State Bank', 'Canal Street Savings', 'Will County Credit Union'],
  grocery: ['Supermercado {S}', 'Carnicería {S}', 'Mercado {S}', 'Fresh Farms Market'],
  liquor: ["{F}'s Liquors", 'Bottle Shop'],
  auto: ["{F}'s Auto Repair", 'Tire Town', 'Steel City Muffler'],
  bakery: ['Panadería {S}', "{F}'s Bakery"],
  laundry: ['Suds City Laundromat', 'Spin Cycle'],
  phone: ['Phone Fix Plus', 'Celular {S}'],
  hotel: ['Hotel {S}', 'Canal Street Inn', 'The Steel City Hotel', 'Prairie Motor Inn'],
  ice_cream: ['Paletería {S}', 'Frosty Corner', "{F}'s Frozen Custard"],
  brewery: ['Steel City Brewing', 'Canal Lock Brewing Co.', 'Old Prison Ale Works'],
  gym: ['Iron Works Gym', "{F}'s Boxing Club", 'Prairie Fitness'],
  hardware: ["{F}'s Hardware", 'Canal Supply Co.'],
  fuel: ['Gas-N-Go', 'Prairie Fuel', 'Steel City Gas'],
  cinema: ['Bijou Cinema', 'Canal Street Pictures'],
  pharmacy: ["{F}'s Pharmacy", 'Corner Drugs'],
  casino: ['Lucky Lock Casino'], stadium: ['Steel City Field'], post: ['Post Office'],
};
const SPANISH = ['Jalisco', 'Michoacán', 'La Esperanza', 'El Sol', 'La Fogata', 'Los Arcos', 'Guadalajara', 'La Palma', 'El Rancho', 'Santa Fe', 'Las Flores', 'El Toro', 'Zacatecas', 'Durango'];
const LAST = ['Novak', 'Kowalski', 'Moreno', 'Sullivan', 'Delgado', 'Brennan', 'Romero', 'Kaminski', 'Ortiz', 'Fitzgerald'];
function inventBusiness(kind, seed) {
  const list = BANK[kind] || BANK.shop;
  const tpl = list[Math.floor(hash01(seed, 'tpl') * list.length)];
  let k = 0;
  const name = tpl.replace(/\{F\}/g, () => FIRST[Math.floor(hash01(seed, 'F' + k++) * FIRST.length)])
    .replace(/\{L\}/g, () => LAST[Math.floor(hash01(seed, 'L' + k++) * LAST.length)])
    .replace(/\{S\}/g, () => SPANISH[Math.floor(hash01(seed, 'S' + k++) * SPANISH.length)]);
  return { name, kind: BANK[kind] ? kind : 'shop', pal: kindPal(kind, seed), chain: false, invented: true };
}

module.exports = { KINDS, CHAINS, LOCAL, offBrand, inventBusiness, twistName, kindOf, hash01 };
