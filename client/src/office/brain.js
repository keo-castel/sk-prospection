// Le « cerveau » du bureau, partagé par la vue 2D et la vue 3D : il lit le fil d'activité réel,
// décide où va chaque personnage (travail, dossier à apporter, pause sur la terrasse, dortoir la nuit)
// et calcule les trajets dans la villa (en contournant murs et meubles). Les vues se contentent
// d'afficher les positions (interpolées entre from et to) et les poses (assis, allongé, dans l'eau).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TEAM } from './team.js';
import { W, H, DESKS, SPOTS, BEDS, findPath } from './villa.js';

export { W, H, DESKS, SPOTS, BEDS };
export const SPEED = 150; // unités du plan par seconde (3 m/s : ils sont pressés)
export const BUSY_MS = 45_000;
export const SAY_MS = 8_000;
export const MAX_BUBBLES = 2;

export const seat = (id) => ({ x: DESKS[id][0], y: DESKS[id][1] - 6 });
// Chacun son lit au dortoir.
export const BED_OF = Object.fromEntries(TEAM.map((a, i) => [a.id, i % BEDS.length]));
const bedSpot = (id) => { const b = BEDS[BED_OF[id]]; return { x: b.x, y: b.y, pose: 'lie', h: 0.5, dir: b.dir, bed: true }; };
const front = (id) => ({ x: DESKS[id][0] + (Math.random() * 40 - 20), y: DESKS[id][1] + (id === 'superviseur' ? 66 : 54) });
const jitter = (p, r = 22) => ({ ...p, x: p.x + (Math.random() * 2 - 1) * r, y: p.y + (Math.random() * 2 - 1) * (r / 2) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Heure de Paris (la nuit, l'équipe dort ; le week-end, elle traîne sur la terrasse).
// localStorage « qg-heure » force une heure (démonstration).
export function parisClock(t = Date.now()) {
  const d = new Date(new Date(t).toLocaleString('en-US', { timeZone: 'Europe/Paris' }));
  const forced = typeof localStorage !== 'undefined' ? localStorage.getItem('qg-heure') : null;
  const hour = forced != null && forced !== '' ? +forced : d.getHours() + d.getMinutes() / 60;
  return { hour, night: hour >= 21 || hour < 7, weekend: [0, 6].includes(d.getDay()) };
}

// Ce que fait chaque agent selon le message (le reste du temps : il travaille à son poste).
function plan(id, msg) {
  const go = (to, emote, wait = 2200) => [{ to, emote }, { wait }, { to: 'seat', emote: null }];
  if (id === 'chasseur' && /fouille/i.test(msg)) return go(SPOTS.whiteboard, '🗺️', 2600);
  if (id === 'chasseur' && /nouvelles entreprises/i.test(msg)) return go('desk:enqueteur', '📋');
  if (id === 'enqueteur' && /Trouvé|Aucun site/i.test(msg)) return go('desk:auditeur', '📁');
  if (id === 'auditeur' && /J'analyse/i.test(msg)) return Math.random() < 0.4 ? go(SPOTS.printer, '🖨️', 1800) : go('desk:redacteur', '📄');
  if (id === 'linkedin' && /trouvé/i.test(msg)) return [{ to: 'seat', emote: '💼' }];
  if (id === 'validateur' && /validé/i.test(msg)) return go('desk:facteur', '✅');
  if (id === 'facteur' && /envoy|Relance|déposé/i.test(msg)) return go(SPOTS.mailbox, '✉️', 1600);
  if (id === 'standardiste' && /répondu/i.test(msg)) return [{ jump: true, emote: '🔥' }, { wait: 900 }, ...go('desk:chasseur', '🔥', 2600)];
  if (id === 'standardiste' && /relève/i.test(msg)) return go(SPOTS.mailbox, '📬', 1400);
  if (id === 'analyste' && /compare|lance/i.test(msg)) return go(SPOTS.bookshelf, '📚', 3000);
  if (id === 'analyste' && /pages lues/i.test(msg)) return [{ to: 'seat', emote: '🧮' }];
  if (id === 'analyste' && /terminée/i.test(msg)) return go(SPOTS.whiteboard, '📈', 3200);
  if (id === 'developpeur' && /cahier des charges/i.test(msg) && /prépare/i.test(msg)) return go(SPOTS.whiteboard, '📝', 3000);
  if (id === 'developpeur' && /prêt/i.test(msg)) return go('desk:superviseur', '📋', 2400);
  if (id === 'developpeur' && /m'y mets|reprends/i.test(msg)) return [{ to: 'seat', emote: '💻' }];
  if (id === 'developpeur' && /fini/i.test(msg)) return go('desk:superviseur', '📦', 2600);
  if (id === 'developpeur' && /livré/i.test(msg)) return [{ jump: true, emote: '🚀' }, { wait: 900 }, ...go(SPOTS.coffee, '🥳', 3000)];
  // Samir (chiffre d'affaires), Hugo (brief avant appel), Mei (retranscription), Awa (comptes), Zoé (communication)
  if (id === 'financier' && /regarde les comptes/i.test(msg)) return go(SPOTS.bookshelf, '📒', 2600);
  if (id === 'financier' && /Chiffres de/i.test(msg)) return go('desk:analyste', '💶', 2400);
  if (id === 'financier' && /Pas de comptes/i.test(msg)) return [{ to: 'seat', emote: '🤷' }];
  if (id === 'briefeur' && /prépare l'appel/i.test(msg)) return go(SPOTS.whiteboard, '🗒️', 2600);
  if (id === 'briefeur' && /Brief d'appel prêt/i.test(msg)) return go('desk:superviseur', '📞', 2200);
  if (id === 'scribe' && /retranscris/i.test(msg)) return [{ to: 'seat', emote: '🎧' }];
  if (id === 'scribe' && /retranscrit/i.test(msg)) return go('desk:developpeur', '📝', 2400);
  if (id === 'comptes' && /J'analyse le compte/i.test(msg)) return go(SPOTS.whiteboard, '🔍', 2600);
  if (id === 'comptes' && /pistes/i.test(msg)) return go('desk:superviseur', '💡', 2400);
  if (id === 'communication' && /J'écris les posts/i.test(msg)) return go(SPOTS.view, '📸', 2600);
  if (id === 'communication' && /posts proposés/i.test(msg)) return [{ jump: true, emote: '✍️' }, { wait: 700 }, ...go('desk:superviseur', '📣', 2000)];
  if (id === 'superviseur' && /Bilan/i.test(msg)) return go(SPOTS.whiteboard, '📊', 3500);
  if (id === 'superviseur' && /tout tourne/i.test(msg)) return go(`desk:${['chasseur', 'redacteur', 'facteur'][Math.floor(Math.random() * 3)]}`, '👌', 1800);
  if (id === 'superviseur' && /retard|pause|n'a pas répondu|refroidissent/i.test(msg)) return go(SPOTS.whiteboard, '⚠️', 3000);
  if (id === 'superviseur' && /lancé Karim/i.test(msg)) return go('desk:developpeur', '🚦', 2400);
  if (id === 'superviseur') return go(`desk:${['validateur', 'chasseur', 'standardiste', 'developpeur'][Math.floor(Math.random() * 4)]}`, '📋', 2200);
  return [{ to: 'seat', emote: null }];
}

const IDLE = ['coffee', 'couch', 'lounger', 'view', 'plant', 'seat', 'seat', 'seat', 'visit'];
const IDLE_WEEKEND = ['coffee', 'couch', 'couch', 'lounger', 'lounger', 'pool', 'pool', 'view', 'seat'];
const SUP_IDLE = ['visit', 'visit', 'visit', 'whiteboard', 'coffee', 'seat'];
const IDLE_EMOTE = { coffee: '☕', couch: '😌', lounger: '😎', pool: '🏊', view: '🌤️', plant: '🪴', visit: '💬', whiteboard: '🗒️' };

// Position du moment (pendant un trajet, entre from et to).
export function positionAt(a, t = Date.now()) {
  if (!a.dur) return { x: a.x, y: a.y };
  const k = Math.min(1, Math.max(0, (t - a.t0) / (a.dur * 1000)));
  return { x: a.fx + (a.x - a.fx) * k, y: a.fy + (a.y - a.fy) * k };
}

export function useOfficeBrain() {
  const [events, setEvents] = useState([]);
  const [state, setState] = useState({});
  const [frame, setFrame] = useState(0);
  const [now, setNow] = useState(Date.now());
  const lastId = useRef(0);
  const loaded = useRef(false);
  const stateRef = useRef({});
  const rt = useRef(null);
  if (!rt.current) {
    const { night } = parisClock();
    rt.current = Object.fromEntries(TEAM.map((a) => {
      let start = Math.random() < 0.6 ? { ...seat(a.id), at: 'seat' } : { ...jitter([SPOTS.coffee, SPOTS.view][Math.floor(Math.random() * 2)], 40), at: 'away' };
      if (night) start = { ...bedSpot(a.id), at: 'bed' };
      return [a.id, {
        x: start.x, y: start.y, fx: start.x, fy: start.y, t0: 0, dur: 0, facing: 1, walking: false, emote: night ? '💤' : null, say: null, sayAt: 0,
        busyUntil: 0, seq: 0, nextIdle: Date.now() + 1500 + Math.random() * 5000, jump: false, jumpAt: 0, at: start.at,
        pose: night ? 'lie' : null, poseH: 0.5, poseDir: start.dir || -1, sleeping: night, slot: null, goal: null, but: { x: start.x, y: start.y, at: start.at },
      }];
    }));
  }
  const bump = () => setFrame((f) => f + 1);

  const resolve = (id, target) => {
    if (target === 'seat') return { ...seat(id), at: 'seat' };
    if (target === 'bed') return { ...bedSpot(id), at: 'bed' };
    if (typeof target === 'string' && target.startsWith('desk:')) return front(target.slice(5));
    return target;
  };

  const moveTo = async (id, target) => {
    const a = rt.current[id];
    const p = resolve(id, target);
    const my = a.seq;
    Object.assign(a, { pose: null, sleeping: false, at: 'away', goal: target === 'bed' ? 'bed' : null });
    a.but = { x: p.x, y: p.y, at: p.at || 'away' }; // destination finale : la vue 3D la traduit en endroit de la tour
    let path;
    try { path = findPath(positionAt(a), p); } catch { path = [p]; }
    for (const step of path) {
      if (a.seq !== my) return false;
      const cur = positionAt(a);
      const dist = Math.hypot(step.x - cur.x, step.y - cur.y);
      if (dist < 2) continue;
      const dur = Math.max(0.25, dist / SPEED);
      if (Math.abs(step.x - cur.x) > 2) a.facing = step.x < cur.x ? -1 : 1;
      Object.assign(a, { fx: cur.x, fy: cur.y, x: step.x, y: step.y, t0: Date.now(), dur, walking: true });
      bump();
      await sleep(dur * 1000);
    }
    if (a.seq !== my) return false;
    a.walking = false;
    a.at = p.at || 'away';
    if (p.pose) Object.assign(a, { pose: p.pose, poseH: p.h ?? 0.45, poseDir: p.dir ?? -1, sleeping: !!p.bed });
    bump();
    return true;
  };

  const run = async (id, steps) => {
    const a = rt.current[id];
    const my = ++a.seq;
    for (const st of steps) {
      if (a.seq !== my) return;
      if ('emote' in st) { a.emote = st.emote; bump(); }
      if (st.jump) { a.jump = true; a.jumpAt = Date.now(); bump(); await sleep(700); a.jump = false; bump(); }
      if (st.to) await moveTo(id, st.to);
      if (st.wait) await sleep(st.wait);
    }
  };

  // Nouvel événement réel → l'agent concerné agit (même réveillé en pleine nuit).
  const onEvent = (e, animate) => {
    const a = rt.current[e.agent];
    if (!a) return;
    const t = new Date(e.date).getTime();
    a.say = e.msg;
    a.sayAt = animate ? Date.now() : t;
    a.busyUntil = Math.max(a.busyUntil, t + BUSY_MS);
    if (animate) run(e.agent, plan(e.agent, e.msg));
    else if (Date.now() - t < BUSY_MS) run(e.agent, [{ to: 'seat', emote: null }]);
  };

  // Place libre parmi plusieurs (canapé, transats, piscine).
  const freeSpot = (id, kind) => {
    const list = SPOTS[kind];
    const taken = new Set(Object.entries(rt.current).filter(([k, s]) => k !== id && s.slot?.startsWith(`${kind}:`)).map(([, s]) => s.slot));
    const free = list.map((p, i) => [p, `${kind}:${i}`]).filter(([, k]) => !taken.has(k));
    return free.length ? free[Math.floor(Math.random() * free.length)] : null;
  };

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await api.get(`/activity${lastId.current ? `?after=${lastId.current}` : ''}`);
        if (stop) return;
        stateRef.current = { autopilot: r.autopilot, hunt: r.hunt, projets: r.projets };
        setState(stateRef.current);
        if (r.events.length) {
          lastId.current = Math.max(lastId.current, ...r.events.map((e) => e.id || 0));
          // Du plus ancien au plus récent ; au premier chargement, pas d'animation pour l'historique.
          [...r.events].reverse().forEach((e) => onEvent(e, loaded.current));
          setEvents((old) => [...r.events, ...old].slice(0, 200));
        }
        loaded.current = true;
      } catch { /* hors ligne : on réessaie au prochain tour */ }
    };
    load();
    const poll = setInterval(() => { if (!document.hidden) load(); }, 2500);
    const idle = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const { night, weekend } = parisClock(t);
      for (const a of TEAM) {
        const s = rt.current[a.id];
        // Karim code tant qu'une session Claude Code tourne, de jour comme de nuit.
        if (a.id === 'developpeur' && stateRef.current.projets?.enCours > 0) {
          s.busyUntil = Math.max(s.busyUntil, t + 15_000);
          if (!s.walking && s.at !== 'seat' && s.goal !== 'seat') { s.goal = 'seat'; run(a.id, [{ to: 'seat', emote: '💻' }]); }
          continue;
        }
        if (s.walking || t < s.busyUntil || t < s.nextIdle) continue;
        // La nuit : au lit (sauf ceux qui travaillent encore).
        if (night) {
          if (!s.sleeping && s.goal !== 'bed') run(a.id, [{ to: 'bed', emote: '🌙' }, { emote: '💤' }]);
          s.nextIdle = t + 20_000;
          continue;
        }
        // Le matin : réveil, café sur la terrasse, puis au poste.
        if (s.sleeping) {
          s.nextIdle = t + 12_000 + Math.random() * 8000;
          run(a.id, [{ emote: '🥱', wait: 400 + Math.random() * 4000 }, { to: jitter(SPOTS.coffee, 30), emote: '☕' }, { wait: 3500 }, { to: 'seat', emote: null }]);
          continue;
        }
        const pool = a.id === 'superviseur' ? SUP_IDLE : weekend ? IDLE_WEEKEND : IDLE;
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (!weekend && pick === 'lounger' && Math.random() < 0.5) pick = 'coffee';
        let target;
        s.slot = null;
        if (['couch', 'lounger', 'pool'].includes(pick)) {
          const f = freeSpot(a.id, pick);
          if (f) { [target, s.slot] = [f[0], f[1]]; } else { pick = 'coffee'; }
        }
        if (!target) target = pick === 'seat' ? 'seat' : pick === 'visit' ? `desk:${TEAM[Math.floor(Math.random() * TEAM.length)].id}` : jitter(SPOTS[pick]);
        if (target === `desk:${a.id}`) target = 'seat';
        s.nextIdle = t + (['lounger', 'pool', 'couch'].includes(pick) ? 14_000 : 6000) + Math.random() * 9000;
        run(a.id, [{ to: target, emote: pick === 'seat' ? null : a.id === 'superviseur' && pick === 'visit' ? '📋' : IDLE_EMOTE[pick] }]);
      }
    }, 1000);
    return () => { stop = true; clearInterval(poll); clearInterval(idle); };
  }, []);

  // Seules les bulles les plus récentes s'affichent (sinon elles cachent toute l'équipe).
  const speakers = new Set(TEAM.map((a) => a.id).filter((id) => rt.current[id].say && now - rt.current[id].sayAt < SAY_MS)
    .sort((x, y) => rt.current[y].sayAt - rt.current[x].sayAt).slice(0, MAX_BUBBLES));
  const busy = TEAM.filter((a) => now < rt.current[a.id].busyUntil).length;
  const sleeping = TEAM.filter((a) => rt.current[a.id].sleeping).length;
  const { night, weekend } = parisClock(now);
  return { rt: rt.current, events, state, now, frame, speakers, busy, sleeping, night, weekend };
}
