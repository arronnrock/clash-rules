import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('./mihomo_public_v7.js', import.meta.url), 'utf8'));
const group = config['proxy-groups'].find((item) => item.name === 'STREAMING');
if (group?.type !== 'select' || group['include-all'] !== true || group['default-selected'] !== 'US-BWH') {
  throw new Error('STREAMING must offer all nodes and default to US-BWH');
}
for (const name of ['PROXY', '🇺🇸US', '🇯🇵JP', '🇭🇰HK', '🇸🇬SG', 'DIRECT']) {
  if (!group.proxies.includes(name)) throw new Error(`STREAMING lacks ${name}`);
}
const google = config.rules.indexOf('RULE-SET,google,PROXY');
for (const domain of ['youtube.com', 'googlevideo.com', 'netflix.com', 'disneyplus.com', 'primevideo.com', 'hulu.com', 'twitch.tv', 'spotify.com']) {
  const i = config.rules.indexOf(`DOMAIN-SUFFIX,${domain},STREAMING`);
  if (i < 0 || i >= google) throw new Error(`Missing or shadowed streaming rule: ${domain}`);
}
if (config.rules.some((rule) => /apple|itunes/i.test(rule) && rule.endsWith(',STREAMING'))) {
  throw new Error('Apple services must not be sent to STREAMING');
}
console.log('Public streaming group and routing validated');
