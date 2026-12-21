// Place names customers use that Nepal Can Move does not list, or lists
// under a spelling too far from ours, mapped to the branch that serves them.
// Branch names are as the courier spells them (upper case). Most places need
// no entry: the search already looks through every branch's area list and
// allows for spelling differences. Add a line when a customer cannot find
// their area.
export const AREA_ALIASES: Record<string, string> = {
  // Kathmandu valley
  'Boudhanath': 'CHABAHIL',
  'Bouddhanath': 'CHABAHIL',
  'Boudha': 'CHABAHIL',
  'Baudha': 'CHABAHIL',
  'Kirtipur': 'KALANKI',
  'Kalimati': 'KALANKI',
  'Bharatpur Chitwan': 'NARAYANGHAT',
  'Patan': 'SATDOBATO',
  'Jawalakhel': 'SATDOBATO',
  'Kupondole': 'SATDOBATO',
  'Durbarmarg': 'NEWROAD',
  'Durbar Marg': 'NEWROAD',
  'Basantapur Durbar Square': 'NEWROAD',
  'Asan': 'NEWROAD',
  'Indrachowk': 'NEWROAD',
  'Ratnapark': 'NEWROAD',
  // Other cities
  'Narayangarh': 'NARAYANGHAT',
  'Narayangadh': 'NARAYANGHAT',
  'Bharatpur': 'NARAYANGHAT',
  'Lakeside': 'POKHARA',
  'Baidam': 'POKHARA',
  'Prithvi Chowk': 'POKHARA',
  'Chipledhunga': 'POKHARA',
  'Siddharthanagar': 'BHAIRAHAWA',
  'Birendranagar': 'SURKHET',
  'Janakpurdham': 'JANAKPUR',
  'Janakpur Dham': 'JANAKPUR',
  'Mechinagar': 'KAKARBHITTA',
}
