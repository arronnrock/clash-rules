#!/usr/bin/env node

import { readFileSync } from 'node:fs';

const configPath = new URL('./mihomo_android_cn_v2.js', import.meta.url);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const groups = config['proxy-groups'];

const byName = new Map();
for (const group of groups) {
  const normalized = group.name.toLowerCase();
  if (normalized === 'direct') {
    throw new Error('A proxy group must never be named DIRECT; DIRECT is built in.');
  }
  if (byName.has(normalized)) {
    throw new Error(`Duplicate proxy group name: ${group.name}`);
  }
  byName.set(normalized, group);
}

const edges = new Map();
for (const group of groups) {
  const dependencies = (group.proxies ?? [])
    .map((name) => String(name).toLowerCase())
    .filter((name) => byName.has(name));
  edges.set(group.name.toLowerCase(), dependencies);
}

const visited = new Set();
const visiting = new Set();
const visit = (name, chain = []) => {
  if (visiting.has(name)) {
    throw new Error(`Proxy group loop: ${[...chain, name].join(' -> ')}`);
  }
  if (visited.has(name)) return;
  visiting.add(name);
  for (const next of edges.get(name) ?? []) visit(next, [...chain, name]);
  visiting.delete(name);
  visited.add(name);
};

for (const name of byName.keys()) visit(name);

const requiredGroups = [
  'ai-region', 'gemini', 'access', 'proxy', 'securities', 'securities-auto',
  'sec-hk', 'sec-jp', 'sec-sg', 'sec-us', 'us', 'hk', 'jp', 'sg', 'final',
];
for (const name of requiredGroups) {
  if (!byName.has(name)) throw new Error(`Missing required group: ${name}`);
}

const hkFilter = groups.find((group) => group.name === 'HK-AUTO')?.filter;
if (!hkFilter) throw new Error('Missing HK-AUTO filter');
if (/(?:BGP|家宽)/i.test(hkFilter)) {
  throw new Error('HK filter must not contain a broad non-regional keyword.');
}
const hkPattern = new RegExp(hkFilter.replace(/^\(\?i\)/, ''), 'i');
for (const [name, expected] of [
  ['香港 HK BGP 01', true],
  ['Hong Kong HKBN', true],
  ['韩国 KR BGP 01', false],
  ['尼日利亚 BGP 01', false],
  ['美国 US BGP 01', false],
  ['台湾 TW 家宽 01', false],
]) {
  if (hkPattern.test(name) !== expected) {
    throw new Error(`HK filter regression for ${name}`);
  }
}

const securities = groups.find((group) => group.name === 'SECURITIES');
if (JSON.stringify(securities?.proxies) !== JSON.stringify([
  'SECURITIES-AUTO', 'SEC-HK', 'SEC-JP', 'SEC-SG', 'SEC-US', 'DIRECT',
])) {
  throw new Error('SECURITIES must retain automatic, regional and DIRECT choices.');
}
const securitiesAuto = groups.find((group) => group.name === 'SECURITIES-AUTO');
if (JSON.stringify(securitiesAuto?.proxies) !== JSON.stringify(['SEC-HK', 'SEC-JP', 'SEC-SG', 'SEC-US'])) {
  throw new Error('SECURITIES-AUTO regional fallback order changed.');
}
for (const name of ['SECURITIES-AUTO', 'SEC-HK', 'SEC-JP', 'SEC-SG', 'SEC-US']) {
  const group = groups.find((candidate) => candidate.name === name);
  if (group?.type !== 'fallback' || group.url !== 'https://da.tigerfintech.com/' || group.lazy !== false) {
    throw new Error(`${name} must proactively test the live securities TLS endpoint.`);
  }
  if (group['expected-status'] !== '200-499') {
    throw new Error(`${name} must accept an HTTP response only after TLS succeeds.`);
  }
}

const rules = config.rules.join('\n');
for (const rule of [
  'PROCESS-NAME,com.openai.chatgpt,AI-REGION',
  'NETWORK,UDP)),REJECT',
  'RULE-SET,openai,AI-REGION',
  'PROCESS-NAME,com.paypal.android.p2pmobile,US',
  'PROCESS-NAME-WILDCARD,com.tigerbrokers.stock*,SECURITIES',
  'PROCESS-NAME-WILDCARD,cn.futu.trader.*,SECURITIES',
  'PROCESS-NAME-WILDCARD,global.longbridge.*.android,SECURITIES',
  'DOMAIN-SUFFIX,itiger.com,SECURITIES',
  'DOMAIN-SUFFIX,futunn.com,SECURITIES',
  'DOMAIN-SUFFIX,longbridge.com,SECURITIES',
  'DOMAIN-SUFFIX,longbridge.cn,SECURITIES',
  'MATCH,ACCESS',
]) {
  if (!rules.includes(rule)) throw new Error(`Missing required rule: ${rule}`);
}

for (const [file, regions] of [
  ['mihomo_android_cn_v2.js', ['HK', 'JP', 'SG', 'US']],
  ['mihomo_private_v11.js', ['HK', 'JP', 'SG', 'US']],
  ['mihomo_public_v7.js', ['🇭🇰HK', '🇯🇵JP', '🇸🇬SG', '🇺🇸US']],
]) {
  const profile = JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8'));
  const profileGroups = new Map(profile['proxy-groups'].map((group) => [group.name, group]));
  const gemini = profileGroups.get('GEMINI');
  if (gemini?.type !== 'select' || gemini['default-selected'] !== regions[0] ||
      JSON.stringify(gemini.proxies) !== JSON.stringify([...regions, 'DIRECT']) ||
      regions.some((region) => !profileGroups.has(region))) {
    throw new Error(`${file} must offer the four existing regions plus DIRECT for Gemini, defaulting to HK.`);
  }
  const geminiRule = profile.rules.indexOf('RULE-SET,gemini,GEMINI');
  const googleRule = profile.rules.findIndex((rule) => /^RULE-SET,google,|^DOMAIN-SUFFIX,googleapis\.com,/.test(rule));
  if (geminiRule < 0 || googleRule <= geminiRule ||
      !profile.rules.includes('DOMAIN,robinfrontend-pa.googleapis.com,GEMINI') ||
      profile.rules.some((rule) => /^(DOMAIN(?:-SUFFIX)?,gemini\.google\.com,|RULE-SET,gemini,)/.test(rule) && !rule.endsWith(',GEMINI'))) {
    throw new Error(`${file} must route Gemini before generic Google rules.`);
  }
}
if (rules.indexOf('DOMAIN-SUFFIX,itiger.com,SECURITIES') > rules.indexOf('GEOSITE,cn,DIRECT')) {
  throw new Error('Securities domains must precede mainland direct rules.');
}

for (const host of ['notebook.google', 'notebook.google.com', 'notebooklm.google.com', 'notebooklm-pa.googleapis.com']) {
  const notebookRule = rules.indexOf(`DOMAIN,${host},GEMINI`);
  if (notebookRule < 0 || notebookRule >= rules.indexOf('RULE-SET,gemini,GEMINI')) {
    throw new Error(`Notebook must use GEMINI before generic rules: ${host}`);
  }
}

const aiDnsPolicies = [
  'rule-set:openai', '+.openai.com', '+.chatgpt.com', '+.oaistatic.com',
  '+.oaiusercontent.com', '+.auth0.com', '+.chatgptusercontent.com',
  '+.oaistatsig.com', '+.sora.com', '+.sora.chat', '+.workos.com',
  '+.workoscdn.com', '+.imgix.net',
];
for (const domain of aiDnsPolicies) {
  const resolvers = config.dns['nameserver-policy'][domain];
  if (!Array.isArray(resolvers) || resolvers.length !== 2 || !resolvers.every((resolver) => resolver.endsWith('#AI-REGION'))) {
    throw new Error(`AI remote DNS redundancy missing for ${domain}`);
  }
}

console.log(`Mihomo Android v2 valid: groups=${groups.length} rules=${config.rules.length} loops=0`);
