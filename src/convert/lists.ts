// Listas de filtros que se convierten (Chrome: pnpm update-lists; iOS: pnpm safari).

export const LISTS: { id: string; name: string; url?: string; file?: string }[] = [
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt' },
  {
    id: 'antiadblock',
    name: 'Adblock Warning Removal List',
    url: 'https://easylist-downloads.adblockplus.org/antiadblockfilters.txt',
  },
  { id: 'largo', name: 'Largo', file: 'filters/largo.txt' },
  // Ruleset aparte para poder apagarlo desde el popup (LINKS_RULESET en src/shared/settings.ts).
  { id: 'links', name: 'Largo Links', file: 'filters/largo-links.txt' },
];
