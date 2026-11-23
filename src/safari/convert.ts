// Convierte la salida de convertLists (reglas DNR + datos cosméticos) al formato de los
// Content Blockers de Safari (WKContentRuleList).
//
// Referencias:
//   https://developer.apple.com/documentation/safariservices/creating-a-content-blocker
//   WebKit Source/WebCore/contentextensions/ContentExtensionParser.cpp
//
// El url-filter de WebKit es un subconjunto de regex: sin alternancia (|), sin cuantificadores
// {n,m} y sin clases \d \w \s. Por defecto no distingue mayúsculas y busca en cualquier parte
// de la URL. if-domain / unless-domain se comparan con el dominio del documento principal y
// "*dominio" incluye sus subdominios.

import type { DnrRule, ResourceType } from '../convert/network.ts';
import type { ConversionOutput } from '../convert/index.ts';

export interface WkTrigger {
  'url-filter': string;
  'url-filter-is-case-sensitive'?: boolean;
  'if-domain'?: string[];
  'unless-domain'?: string[];
  'resource-type'?: string[];
  'load-type'?: ('first-party' | 'third-party')[];
  'load-context'?: ('top-frame' | 'child-frame')[];
}

export interface WkRule {
  trigger: WkTrigger;
  action: { type: 'block' | 'css-display-none' | 'ignore-previous-rules'; selector?: string };
}

/** Límite de Safari por Content Blocker (iOS 15+ / Safari 15+). */
export const SAFARI_MAX_RULES = 150_000;

/** Separador de ABP (^): cualquier carácter que no sea letra, dígito ni _ - . % */
const SEP = '[^a-z0-9_.%-]';
/** Esquema + subdominios opcionales, el equivalente a `||` de ABP. */
const HOST_START = '^[a-z][a-z0-9.+-]*://([^/?#]+\\.)?';

const escapeRe = (s: string) => s.replace(/[.?+()[\]{}\\$|]/g, '\\$&');

/** Convierte un urlFilter de DNR (sintaxis ABP) a url-filter de WebKit, o null si no se puede. */
export function urlFilterToRegex(filter: string): string | null {
  if (/[^\x20-\x7e]/.test(filter)) return null;
  let f = filter;
  let out = '';
  if (f.startsWith('||')) {
    out = HOST_START;
    f = f.slice(2);
  } else if (f.startsWith('|')) {
    out = '^';
    f = f.slice(1);
  }
  let end = '';
  if (f.endsWith('|')) {
    end = '$';
    f = f.slice(0, -1);
  }
  for (let i = 0; i < f.length; i++) {
    const ch = f[i]!;
    if (ch === '*') out += '.*';
    else if (ch === '^') {
      // Al final, ^ también casa con el fin de la URL: sin alternancia se expresa como (SEP.*)?$
      if (i < f.length - 1) out += SEP;
      else if (end) out += `(${SEP})?`;
      else return `${out}(${SEP}.*)?$`;
    } else out += escapeRe(ch);
  }
  return out + end;
}

/** Regex de un filtro /…/ de ABP: solo pasa si WebKit la entiende tal cual (o casi). */
export function regexToWebKit(re: string): string | null {
  if (/[^\x20-\x7e]/.test(re)) return null;
  // Lookaround, grupos especiales, alternancia, cuantificadores {n}, anclas de palabra, backrefs.
  if (/\(\?/.test(re) || /\{/.test(re) || /\\[bBwWsS1-9]/.test(re)) return null;
  if (/(^|[^\\])\|/.test(re)) return null;
  return re.replace(/\\d/g, '[0-9]').replace(/\\D/g, '[^0-9]').replace(/\\\//g, '/');
}

/** "*dominio" (incluye subdominios). Las entidades "ejemplo.*" no existen en Safari. */
const wkDomain = (d: string) => (d.includes('*') ? null : `*${d}`);
const wkDomains = (ds: string[]) => ds.map(wkDomain).filter((d): d is string => d !== null);

/** Tipos de recurso de DNR → WebKit. main_frame/sub_frame van aparte (document + load-context). */
const TYPE_MAP: Record<Exclude<ResourceType, 'main_frame' | 'sub_frame'>, string> = {
  stylesheet: 'style-sheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'other',
  xmlhttprequest: 'fetch',
  ping: 'ping',
  csp_report: 'other',
  media: 'media',
  websocket: 'websocket',
  webtransport: 'other',
  webbundle: 'other',
  other: 'other',
};
const ALL_DNR_TYPES = Object.keys(TYPE_MAP) as (keyof typeof TYPE_MAP)[];

export interface SafariReport {
  rules: number;
  network: number;
  cosmetic: number;
  skipped: Record<string, number>;
}

interface Ctx {
  skip(reason: string): void;
}

/** Disparadores de patrón de URL de una regla DNR (uno por dominio si es una lista de dominios). */
function urlFilters(rule: Omit<DnrRule, 'id'>, ctx: Ctx): string[] | null {
  const c = rule.condition;
  if (c.regexFilter) {
    const re = regexToWebKit(c.regexFilter);
    if (!re) ctx.skip('regex:webkit');
    return re ? [re] : null;
  }
  if (c.requestDomains) {
    if (c.urlFilter) {
      ctx.skip('pattern:domains+url');
      return null;
    }
    return c.requestDomains.map((d) => `${HOST_START}${escapeRe(d)}[/:]`);
  }
  if (c.urlFilter) {
    const re = urlFilterToRegex(c.urlFilter);
    if (!re) ctx.skip('pattern:non-ascii');
    return re ? [re] : null;
  }
  return ['.*'];
}

/** Tipos de recurso: devuelve variantes de trigger (los documentos necesitan load-context propio). */
function typeVariants(rule: Omit<DnrRule, 'id'>): Partial<WkTrigger>[] {
  const c = rule.condition;
  let dnr: ResourceType[] | undefined = c.resourceTypes;
  if (!dnr && c.excludedResourceTypes) {
    const ex = new Set(c.excludedResourceTypes);
    dnr = [...ALL_DNR_TYPES, 'sub_frame' as const].filter((t) => !ex.has(t));
  }
  // Sin tipos: WebKit lo aplica a todo, también a la navegación principal (DNR la excluye por
  // defecto). Bloquear la navegación directa a un dominio de anuncios es aceptable.
  if (!dnr) return [{}];

  const sub = new Set(dnr.filter((t) => t !== 'main_frame' && t !== 'sub_frame').map((t) => TYPE_MAP[t as keyof typeof TYPE_MAP]));
  const main = dnr.includes('main_frame');
  const child = dnr.includes('sub_frame');
  const out: Partial<WkTrigger>[] = [];
  if (main && child) sub.add('document');
  if (sub.size) out.push({ 'resource-type': [...sub].sort() });
  if (main !== child) out.push({ 'resource-type': ['document'], 'load-context': [main ? 'top-frame' : 'child-frame'] });
  return out;
}

function networkRules(rule: Omit<DnrRule, 'id'>, ctx: Ctx): WkRule[] {
  const c = rule.condition;
  if (c.requestMethods) {
    ctx.skip('option:method');
    return [];
  }
  const action = rule.action.type === 'block' ? 'block' : 'ignore-previous-rules';
  if (rule.action.type === 'redirect') {
    ctx.skip('action:redirect');
    return [];
  }

  // Excepción de documento ($document): apaga todo en las páginas de esos dominios.
  if (rule.action.type === 'allowAllRequests') {
    if (!c.requestDomains || c.urlFilter || c.regexFilter) {
      ctx.skip('document:not-host');
      return [];
    }
    return [{ trigger: { 'url-filter': '.*', 'if-domain': wkDomains(c.requestDomains) }, action: { type: action } }];
  }

  const filters = urlFilters(rule, ctx);
  if (!filters) return [];

  const base: Partial<WkTrigger> = {};
  if (c.isUrlFilterCaseSensitive) base['url-filter-is-case-sensitive'] = true;
  if (c.domainType) base['load-type'] = [c.domainType === 'thirdParty' ? 'third-party' : 'first-party'];
  // WebKit no deja combinar if-domain y unless-domain: con ambos se queda la inclusión
  // (puede ocultar algo de más en el subdominio excluido).
  if (c.initiatorDomains) {
    const ifd = wkDomains(c.initiatorDomains);
    if (!ifd.length) {
      ctx.skip('domain:only-entities');
      return [];
    }
    base['if-domain'] = ifd;
    if (c.excludedInitiatorDomains) ctx.skip('domain:if+unless(kept-if)');
  } else if (c.excludedInitiatorDomains) {
    const ud = wkDomains(c.excludedInitiatorDomains);
    if (ud.length) base['unless-domain'] = ud;
  }

  const out: WkRule[] = [];
  for (const variant of typeVariants(rule)) {
    for (const f of filters) {
      out.push({ trigger: { 'url-filter': f, ...base, ...variant } as WkTrigger, action: { type: action } });
    }
  }
  return out;
}

const ignore = (domains: string[]): WkRule[] => {
  const d = wkDomains(domains);
  return d.length ? [{ trigger: { 'url-filter': '.*', 'if-domain': d }, action: { type: 'ignore-previous-rules' } }] : [];
};

/**
 * Orden de las reglas (en Safari, ignore-previous-rules solo anula las anteriores):
 *   1. cosmética genérica              4. excepciones $elemhide
 *   2. excepciones $generichide        5. bloqueos de red → excepciones @@ → bloqueos $important
 *   3. cosmética por sitio             6. excepciones $document
 * La lista de sitios permitidos del usuario se añade al final, en la app.
 */
export function toSafari(out: Pick<ConversionOutput, 'rulesets' | 'cosmetic'>, chunk = 100): { rules: WkRule[]; report: SafariReport } {
  const skipped: Record<string, number> = {};
  const ctx: Ctx = { skip: (r) => (skipped[r] = (skipped[r] ?? 0) + 1) };
  const { cosmetic } = out;
  const rules: WkRule[] = [];

  // 1. Cosmética genérica, en bloques.
  for (let i = 0; i < cosmetic.generic.length; i += chunk) {
    const selector = cosmetic.generic.slice(i, i + chunk).join(', ');
    rules.push({ trigger: { 'url-filter': '.*' }, action: { type: 'css-display-none', selector } });
  }
  const sp = cosmetic.specific;
  for (const [sel, domains] of sp.g) {
    const ud = wkDomains(domains);
    rules.push({ trigger: { 'url-filter': '.*', ...(ud.length ? { 'unless-domain': ud } : {}) }, action: { type: 'css-display-none', selector: sp.s[sel]! } });
  }
  // 2.
  rules.push(...ignore([...cosmetic.generichideDomains, ...cosmetic.elemhideDomains]));

  // 3. Cosmética por sitio: selector → dominios, y se agrupan los selectores con los mismos dominios.
  const bySelector = new Map<number, Set<string>>();
  for (const [domain, sels] of Object.entries(sp.h)) {
    const d = wkDomain(domain);
    if (!d) {
      ctx.skip('cosmetic:entity-domain');
      continue;
    }
    const unhide = new Set(sp.x[domain] ?? []);
    for (const s of sels) {
      if (unhide.has(s)) continue;
      let set = bySelector.get(s);
      if (!set) bySelector.set(s, (set = new Set()));
      set.add(d);
    }
  }
  const byDomains = new Map<string, string[]>();
  for (const [s, domains] of bySelector) {
    const key = [...domains].sort().join(',');
    let list = byDomains.get(key);
    if (!list) byDomains.set(key, (list = []));
    list.push(sp.s[s]!);
  }
  for (const [key, sels] of byDomains) {
    for (let i = 0; i < sels.length; i += chunk) {
      rules.push({
        trigger: { 'url-filter': '.*', 'if-domain': key.split(',') },
        action: { type: 'css-display-none', selector: sels.slice(i, i + chunk).join(', ') },
      });
    }
  }
  const cosmeticCount = rules.length;

  // 4.
  rules.push(...ignore(cosmetic.elemhideDomains));

  // 5–6. Red.
  const all = out.rulesets.flatMap((rs) => rs.rules);
  const blocks = all.filter((r) => r.action.type === 'block' && r.priority === 1);
  const allows = all.filter((r) => r.action.type === 'allow');
  const important = all.filter((r) => r.action.type === 'block' && r.priority > 1);
  const documents = all.filter((r) => r.action.type === 'allowAllRequests');
  for (const r of all) if (r.action.type === 'redirect') ctx.skip('action:redirect');
  for (const group of [blocks, allows, important, documents]) for (const r of group) rules.push(...networkRules(r, ctx));

  return { rules, report: { rules: rules.length, network: rules.length - cosmeticCount, cosmetic: cosmeticCount, skipped } };
}
