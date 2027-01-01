// Accès à l'IA : Gemini (gratuit, par défaut), Ollama (local, sans quota) ou Claude (payant), choisi par AI_PROVIDER dans .env.
// Repris de sm-agency-assistant. Deux opérations : generateJSON (sortie structurée) et searchJSON (recherche web).
import { reglage, tableau } from './routage.js';
import { coutAppel } from './couts.js';
import * as db from '../db.js';

const provider = () => {
  const p = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
  return ['claude', 'ollama'].includes(p) ? p : 'gemini';
};

// Modèle local par défaut : lit les images, bon en français, tient sur une carte graphique de 12 Go.
const OLLAMA_DEFAULT = 'gemma3:12b';
const ollamaUrl = () => (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, '');

// Modèle Gemini recommandé par Google ; utilisé aussi en secours si celui du .env a été retiré.
const GEMINI_DEFAULT = 'gemini-flash-latest';
let geminiModelOverride = null;

export function aiInfo() {
  const p = provider();
  if (p === 'ollama') return { provider: p, label: 'Ollama (local)', model: process.env.OLLAMA_MODEL || OLLAMA_DEFAULT, keyName: 'OLLAMA_MODEL', configured: true, local: true };
  return p === 'claude'
    ? { provider: p, label: 'Claude', model: 'Haiku, Sonnet ou Opus selon la tâche', routage: tableau(), keyName: 'ANTHROPIC_API_KEY', configured: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) }
    : { provider: p, label: 'Gemini', model: geminiModelOverride || process.env.GEMINI_MODEL || GEMINI_DEFAULT, keyName: 'GEMINI_API_KEY', configured: !!process.env.GEMINI_API_KEY };
}

// Extrait le premier objet ou tableau JSON d'un texte libre (réponses avec recherche web).
export function extractJSON(text) {
  const cleaned = (text || '').replace(/```(?:json)?/g, '');
  // On commence par le délimiteur qui apparaît en premier : un objet peut contenir des tableaux.
  const pairs = [['[', ']'], ['{', '}']].sort(([a], [b]) => (cleaned.indexOf(a) + 1 || Infinity) - (cleaned.indexOf(b) + 1 || Infinity));
  for (const [open, close] of pairs) {
    const start = cleaned.indexOf(open);
    const end = cleaned.lastIndexOf(close);
    if (start >= 0 && end > start) {
      try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { /* essai suivant */ }
    }
  }
  throw new Error("La réponse de l'IA ne contient pas de JSON valide");
}

// ---------------- Gemini ----------------

let gemini;
// Chargés à la première demande : le serveur se réveille bien plus vite sans eux, et la plupart des pages ne s'en servent pas.
const gem = async () => (gemini ||= new (await import('@google/genai')).GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

const geminiParts = (images = [], prompt) => [
  ...images.map((img) => ({ inlineData: { mimeType: img.mime || 'image/jpeg', data: img.data } })),
  { text: prompt },
];

// Erreurs fréquentes traduites en messages clairs ; modèle retiré (404) → bascule sur le modèle recommandé.
async function geminiCall(params, attempt = 0) {
  try {
    return await (await gem()).models.generateContent(params);
  } catch (err) {
    const msg = err?.message || '';
    if (err?.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      console.warn('Gemini 429 :', msg);
      const metric = msg.match(/metric:\s*([\w./-]+)/)?.[1]?.split('/').pop();
      const limit = msg.match(/limit:\s*(\d+)/)?.[1];
      const retry = parseFloat(msg.match(/retry in ([\d.]+)s/i)?.[1] || '');
      // Limite à 0 : cette fonction (modèle ou recherche Google) n'est pas incluse dans l'offre gratuite.
      if (limit === '0') {
        throw new Error(`Non inclus dans l'offre gratuite Gemini (${metric || 'quota'} = 0 pour ${params.model}${params.config?.tools ? ', avec recherche Google' : ''}). Détail : ${msg.slice(0, 300)}`);
      }
      // Limite par minute : on attend le délai indiqué par Google, deux fois au plus.
      if (retry && retry < 70 && attempt < 2) {
        await new Promise((r) => setTimeout(r, (retry + 1) * 1000));
        return geminiCall(params, attempt + 1);
      }
      throw new Error(`Quota Gemini atteint (${metric || 'limite inconnue'}${limit ? ` = ${limit}` : ''}). Réessaie plus tard. Détail : ${msg.slice(0, 300)}`);
    }
    if ((err?.status === 404 || /NOT_FOUND|no longer available/i.test(msg)) && params.model !== GEMINI_DEFAULT) {
      console.warn(`Modèle Gemini « ${params.model} » indisponible, bascule sur ${GEMINI_DEFAULT}. Mets GEMINI_MODEL=${GEMINI_DEFAULT} dans .env.`);
      geminiModelOverride = GEMINI_DEFAULT;
      return geminiCall({ ...params, model: GEMINI_DEFAULT });
    }
    if (err?.status === 400 && /API key/i.test(msg)) throw new Error('Clé Gemini invalide : vérifie GEMINI_API_KEY dans .env');
    throw err;
  }
}

async function geminiJSON({ system, prompt, images, schema }) {
  const res = await geminiCall({
    model: aiInfo().model,
    contents: [{ role: 'user', parts: geminiParts(images, prompt) }],
    config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: schema },
  });
  return JSON.parse(res.text || '{}');
}

async function geminiSearch({ system, prompt }) {
  // La recherche Google ne se combine pas avec le mode JSON : on parse le texte.
  const res = await geminiCall({
    model: aiInfo().model,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: { systemInstruction: system, tools: [{ googleSearch: {} }] },
  });
  const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const sources = chunks.map((c) => c.web).filter((w) => w?.uri).map((w) => ({ url: w.uri, title: w.title }));
  return { data: extractJSON(res.text), sources };
}

// ---------------- Ollama (IA locale) ----------------

async function ollamaJSON({ system, prompt, images = [], schema }) {
  const model = aiInfo().model;
  let res;
  try {
    res = await fetch(`${ollamaUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: schema,
        // Contexte élargi : le prompt et l'extrait du site dépassent la fenêtre par défaut.
        options: { temperature: 0.4, num_ctx: 8192 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt, images: images.map((img) => img.data) },
        ],
      }),
    });
  } catch {
    throw new Error(`Ollama ne répond pas sur ${ollamaUrl()} : installe-le (https://ollama.com) et vérifie qu'il est lancé.`);
  }
  if (res.status === 404) throw new Error(`Modèle « ${model} » absent d'Ollama : lance « ollama pull ${model} » dans un terminal.`);
  if (!res.ok) throw new Error(`Ollama : erreur ${res.status} ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  // Le format imposé garantit du JSON ; extractJSON ne sert qu'en secours.
  try { return JSON.parse(body.message?.content); } catch { return extractJSON(body.message?.content); }
}

// ---------------- Claude ----------------

let anthropic;
const claude = async () => (anthropic ||= new (await import('@anthropic-ai/sdk')).default());

const claudeImages = (images = []) =>
  images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mime || 'image/jpeg', data: img.data } }));

function claudeText(msg) {
  if (msg.stop_reason === 'refusal') throw new Error(`Requête refusée par le modèle (${msg.stop_details?.category || 'sans catégorie'})`);
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}

// Paramètres communs : modèle et effort choisis selon la tâche (routage.js), repli serveur en cas de refus
// (sauf Haiku 5.5, qui n'en a pas : le paramètre y est inutile).
export function claudeBase(system, tache) {
  const r = reglage(tache);
  return {
    model: r.model,
    max_tokens: 16000,
    system,
    ...(r.fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    output_config: { effort: r.effort },
  };
}

// Claude exige des schémas stricts : chaque objet doit déclarer additionalProperties: false.
export function strictSchema(schema) {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, k === 'enum' ? v : strictSchema(v)]));
  if (out.type === 'object' && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

// Chaque appel est compté (jetons, recherches, coût) : écran Réglages › Coût de l'IA et bilan du soir.
async function noter(tache, msg) {
  await db.noterIA({ tache: tache || 'autre', modele: msg?.model || '?', appels: 1, ...coutAppel(msg?.model, msg?.usage) });
}

// Haiku 5.5 n'a que la recherche web de base (sans filtrage par code) ; les autres modèles, la version qui filtre.
export const outilRecherche = (model) => (/haiku/i.test(model) ? 'web_search_20250305' : 'web_search_20260209');

async function claudeJSON({ system, prompt, images, schema, tache }) {
  const base = claudeBase(system, tache);
  const msg = await (await claude()).beta.messages.create({
    ...base,
    output_config: { ...base.output_config, format: { type: 'json_schema', schema: strictSchema(schema) } },
    messages: [{ role: 'user', content: [...claudeImages(images), { type: 'text', text: prompt }] }],
  });
  await noter(tache, msg);
  return JSON.parse(claudeText(msg));
}

async function claudeSearch({ system, prompt, maxSearches = 8, tache }) {
  const messages = [{ role: 'user', content: prompt }];
  const sources = [];
  // L'outil de recherche peut rendre la main (pause_turn) : on relance avec la réponse partielle.
  for (let turn = 0; turn < 5; turn++) {
    const base = claudeBase(system, tache);
    const msg = await (await claude()).beta.messages.create({
      ...base,
      tools: [{ type: outilRecherche(base.model), name: 'web_search', max_uses: maxSearches }],
      messages,
    });
    await noter(tache, msg);
    for (const block of msg.content) {
      if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
        for (const r of block.content) if (r.url) sources.push({ url: r.url, title: r.title });
      }
    }
    if (msg.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: msg.content });
      continue;
    }
    return { data: extractJSON(claudeText(msg)), sources };
  }
  throw new Error("La recherche web ne s'est pas terminée");
}

// ---------------- API publique ----------------

function assertConfigured() {
  const info = aiInfo();
  if (!info.configured) throw new Error(`${info.keyName} manquante dans .env`);
}

export async function generateJSON(opts) {
  assertConfigured();
  return { claude: claudeJSON, ollama: ollamaJSON, gemini: geminiJSON }[provider()](opts);
}

export async function searchJSON(opts) {
  assertConfigured();
  if (provider() === 'ollama') throw new Error("L'IA locale ne fait pas de recherche web : ajoute TAVILY_API_KEY dans .env.");
  return provider() === 'claude' ? claudeSearch(opts) : geminiSearch(opts);
}
