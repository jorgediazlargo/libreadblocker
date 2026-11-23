import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertLists } from '../src/convert/index.ts';
import { urlFilterToRegex, regexToWebKit, toSafari } from '../src/safari/convert.ts';

const matches = (filter: string, url: string) => new RegExp(urlFilterToRegex(filter)!, 'i').test(url);

test('urlFilter de ABP → url-filter de WebKit', () => {
  assert.ok(matches('||ads.com^', 'https://ads.com/x.js'));
  assert.ok(matches('||ads.com^', 'https://a.b.ads.com/x.js'));
  assert.ok(matches('||ads.com^', 'https://ads.com'));
  assert.ok(!matches('||ads.com^', 'https://ads.community/x.js'));
  assert.ok(!matches('||ads.com^', 'https://badads.com/x.js'));
  assert.ok(matches('/banner/*/img^', 'https://x.com/banner/foo/img?x=1'));
  assert.ok(!matches('/banner/*/img^', 'https://x.com/banner/foo/imgs'));
  assert.ok(matches('|https://x.com/a.js|', 'https://x.com/a.js'));
  assert.ok(!matches('|https://x.com/a.js|', 'https://x.com/a.jsx'));
  assert.ok(matches('ad.js?v=1', 'https://x.com/ad.js?v=1'));
  assert.equal(urlFilterToRegex('||пример.рф^'), null);
});

test('regex que WebKit no entiende', () => {
  assert.equal(regexToWebKit('^https?://(a|b)\\.com/'), null);
  assert.equal(regexToWebKit('ads[0-9]{2}'), null);
  assert.equal(regexToWebKit('(?!foo)bar'), null);
  assert.equal(regexToWebKit('/ad\\d+\\.js'), '/ad[0-9]+\\.js');
});

test('orden de las reglas y excepciones', () => {
  const out = convertLists([
    {
      id: 'x',
      text: [
        '##.ad',
        'site.com##.promo',
        '||ads.com^$script,third-party,domain=a.com|~b.a.com',
        '@@||ads.com/ok.js',
        '||evil.com^$important',
        '@@||news.com^$document',
        '@@||shop.com^$generichide',
        '/track/*$xmlhttprequest,~third-party',
      ].join('\n'),
    },
  ], { limits: { maxRules: Infinity, maxRegexRules: Infinity } });
  const { rules } = toSafari(out);
  const types = rules.map((r) => r.action.type);
  // cosmética → ignore(generichide) → … → block → allow → important → document
  assert.equal(types[0], 'css-display-none');
  assert.deepEqual(rules.find((r) => r.action.selector === '.promo')?.trigger['if-domain'], ['*site.com']);
  const gh = rules.findIndex((r) => r.trigger['if-domain']?.includes('*shop.com'));
  assert.ok(gh > 0 && gh < rules.findIndex((r) => r.action.selector === '.promo'));
  const ads = rules.find((r) => r.trigger['url-filter'].includes('ads\\.com[/:]'))!;
  assert.deepEqual(ads.trigger['resource-type'], ['script']);
  assert.deepEqual(ads.trigger['load-type'], ['third-party']);
  assert.deepEqual(ads.trigger['if-domain'], ['*a.com']);
  const iBlock = rules.indexOf(ads);
  const iAllow = rules.findIndex((r) => r.action.type === 'ignore-previous-rules' && r.trigger['url-filter'].includes('ok\\.js'));
  const iImportant = rules.findIndex((r) => r.trigger['url-filter'].includes('evil\\.com'));
  const iDocument = rules.findLastIndex((r) => r.trigger['if-domain']?.includes('*news.com'));
  assert.ok(iBlock < iAllow && iAllow < iImportant && iImportant < iDocument);
  const track = rules.find((r) => r.trigger['url-filter'].includes('track'))!;
  assert.deepEqual(track.trigger['resource-type'], ['fetch']);
  assert.deepEqual(track.trigger['load-type'], ['first-party']);
});

test('main_frame y sub_frame se separan con load-context', () => {
  const out = convertLists([{ id: 'x', text: '||ads.com^$subdocument,image' }], {
    limits: { maxRules: Infinity, maxRegexRules: Infinity },
  });
  const { rules } = toSafari(out);
  assert.deepEqual(
    rules.map((r) => [r.trigger['resource-type'], r.trigger['load-context']]),
    [[['image'], undefined], [['document'], ['child-frame']]],
  );
});
