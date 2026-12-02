// Le « cerveau » du bureau, partagé par la vue 2D et la vue 3D : il lit le fil d'activité réel,
// décide où va chaque personnage (travail, dossier à apporter, courrier, flânerie) et combien de temps
// dure chaque trajet. Les vues se contentent d'afficher les positions (interpolées entre from et to).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TEAM } from './team.js';

// Plan du bureau (1260 × 560, y = profondeur, 120 = mur du fond). Au-delà de x = 1080 : le bureau vitré d'Inès.
export const W = 1260;
export const H = 560;
export const DESKS = {
  chasseur: [140, 250], enqueteur: [320, 250], auditeur: [500, 250], linkedin: [680, 250],
  redacteur: [140, 440], validateur: [320, 440], facteur: [500, 440], standardiste: [680, 440],
  superviseur: [1150, 240], analyste: [835, 470],
};
export const SPOTS = {
  coffee: { x: 940, y: 196 }, couch: { x: 905, y: 392 }, window: { x: 470, y: 160 }, whiteboard: { x: 215, y: 160 },
  printer: { x: 75, y: 355 }, mailbox: { x: 930, y: 520 }, plant: { x: 60, y: 185 }, bookshelf: { x: 48, y: 250 },
};
export const SPEED = 170; // unités du plan par seconde
export const BUSY_MS = 45_000;
export const SAY_MS = 8_000;
export const MAX_BUBBLES = 2;

export const seat = (id) => ({ x: DESKS[id][0], y: DESKS[id][1] - 6 });

// Bureau vitré d'Inès : on y entre et on en sort par la porte (cloison de gauche), jamais à travers les vitres.
export const BOSS = { x: 1080, yMax: 380, porte: 330 };
const inBoss = (p) => p.x > BOSS.x && p.y < BOSS.yMax;
function trajet(from, to) {
  if (inBoss(from) === inBoss(to)) return [to];
  const dehors = { x: BOSS.x - 45, y: BOSS.porte };
  const dedans = { x: BOSS.x + 45, y: BOSS.porte };
  return inBoss(from) ? [dedans, dehors, to] : [dehors, dedans, to];
}
const front = (id) => ({ x: DESKS[id][0] + (Math.random() * 40 - 20), y: DESKS[id][1] + 46 });
const jitter = (p, r = 22) => ({ x: p.x + (Math.random() * 2 - 1) * r, y: p.y + (Math.random() * 2 - 1) * (r / 2) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  if (id === 'superviseur' && /Bilan/i.test(msg)) return go(SPOTS.whiteboard, '📊', 3500);
  if (id === 'superviseur' && /tout tourne/i.test(msg)) return go(`desk:${['chasseur', 'redacteur', 'facteur'][Math.floor(Math.random() * 3)]}`, '👌', 1800);
  if (id === 'superviseur' && /retard|pause|n'a pas répondu|refroidissent/i.test(msg)) return go(SPOTS.whiteboard, '⚠️', 3000);
  if (id === 'superviseur') return go(`desk:${['validateur', 'chasseur', 'standardiste'][Math.floor(Math.random() * 3)]}`, '📋', 2200);
  return [{ to: 'seat', emote: null }];
}

const IDLE = ['coffee', 'couch', 'window', 'plant', 'seat', 'seat', 'seat', 'visit'];
const SUP_IDLE = ['visit', 'visit', 'visit', 'whiteboard', 'coffee', 'seat'];
const IDLE_EMOTE = { coffee: '☕', couch: '😌', window: '🌤️', plant: '🪴', visit: '💬', whiteboard: '🗒️' };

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
  const rt = useRef(null);
  if (!rt.current) {
    rt.current = Object.fromEntries(TEAM.map((a) => {
      const p = jitter(SPOTS[['coffee', 'window', 'couch', 'plant'][Math.floor(Math.random() * 4)]], 40);
      const start = Math.random() < 0.6 ? seat(a.id) : p;
      return [a.id, { ...start, fx: start.x, fy: start.y, t0: 0, dur: 0, facing: 1, walking: false, emote: null, say: null, sayAt: 0, busyUntil: 0, seq: 0, nextIdle: Date.now() + 1500 + Math.random() * 5000, jump: false, jumpAt: 0, at: 'seat' }];
    }));
  }
  const bump = () => setFrame((f) => f + 1);

  const moveTo = async (id, target) => {
    const a = rt.current[id];
    const p = target === 'seat' ? seat(id) : typeof target === 'string' && target.startsWith('desk:') ? front(target.slice(5)) : target;
    const my = a.seq;
    for (const step of trajet(positionAt(a), p)) {
      if (a.seq !== my) return;
      const cur = positionAt(a);
      const dist = Math.hypot(step.x - cur.x, step.y - cur.y);
      if (dist < 3) continue;
      const dur = Math.max(0.5, dist / SPEED);
      if (Math.abs(step.x - cur.x) > 2) a.facing = step.x < cur.x ? -1 : 1;
      Object.assign(a, { fx: cur.x, fy: cur.y, x: step.x, y: step.y, t0: Date.now(), dur, walking: true, at: 'away' });
      bump();
      await sleep(dur * 1000);
    }
    a.walking = false;
    if (target === 'seat') a.at = 'seat';
    bump();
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

  // Nouvel événement réel → l'agent concerné agit.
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

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await api.get(`/activity${lastId.current ? `?after=${lastId.current}` : ''}`);
        if (stop) return;
        setState({ autopilot: r.autopilot, hunt: r.hunt });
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
    const poll = setInterval(load, 2500);
    // Flânerie : un agent sans travail change d'endroit toutes les quelques secondes.
    const idle = setInterval(() => {
      const t = Date.now();
      setNow(t);
      for (const a of TEAM) {
        const s = rt.current[a.id];
        if (s.walking || t < s.busyUntil || t < s.nextIdle) continue;
        // Inès fait surtout des rondes dans les bureaux.
        const pool = a.id === 'superviseur' ? SUP_IDLE : IDLE;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        let target = pick === 'seat' ? 'seat' : pick === 'visit' ? `desk:${TEAM[Math.floor(Math.random() * TEAM.length)].id}` : jitter(SPOTS[pick]);
        if (target === `desk:${a.id}`) target = 'seat';
        s.nextIdle = t + 6000 + Math.random() * 9000;
        run(a.id, [{ to: target, emote: pick === 'seat' ? null : a.id === 'superviseur' && pick === 'visit' ? '📋' : IDLE_EMOTE[pick] }]);
      }
    }, 1000);
    return () => { stop = true; clearInterval(poll); clearInterval(idle); };
  }, []);

  // Seules les bulles les plus récentes s'affichent (sinon elles cachent toute l'équipe).
  const speakers = new Set(TEAM.map((a) => a.id).filter((id) => rt.current[id].say && now - rt.current[id].sayAt < SAY_MS)
    .sort((x, y) => rt.current[y].sayAt - rt.current[x].sayAt).slice(0, MAX_BUBBLES));
  const busy = TEAM.filter((a) => now < rt.current[a.id].busyUntil).length;
  return { rt: rt.current, events, state, now, frame, speakers, busy };
}
