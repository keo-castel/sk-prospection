// Serveur local (sur ton PC) : sert l'interface et l'API, et fait tourner l'autopilote toutes les 30 secondes.
// En ligne, ce sont les fonctions Netlify (netlify/functions/) qui jouent ce rôle.
import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { handle, setKicker } from './api.js';
import { tick } from './autopilot.js';
import { processJobs } from './pipeline.js';
import { storeKind } from './db.js';
import { ECOUTE, seulementCetOrdinateur } from './local.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.use('/api', seulementCetOrdinateur);
app.use(express.json({ limit: '5mb' }));

app.use('/api', async (req, res) => {
  const out = await handle({ method: req.method, path: req.path, query: req.query, body: req.body, meta: { ip: req.ip, userAgent: req.get('user-agent') || '' } });
  res.status(out.status);
  res.set({ 'Cache-Control': 'no-store', ...out.headers });
  if (out.text != null) { res.send(out.text); return; }
  res.json(out.json);
});

const dist = path.resolve(here, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// File de la chasse : vidée en continu tant qu'il y a du travail.
let jobsRunning = false;
async function runJobs() {
  if (jobsRunning) return;
  jobsRunning = true;
  try {
    while (await processJobs({ deadline: Date.now() + 10 * 60_000 })) { /* encore du travail */ }
  } catch (err) {
    console.error('chasse :', err.message);
  } finally {
    jobsRunning = false;
  }
}
setKicker(() => { runJobs(); });

let ticking = false;
async function loop() {
  if (ticking) return;
  ticking = true;
  try {
    await tick();
    runJobs();
  } catch (err) {
    console.error('autopilote :', err.message);
  } finally {
    ticking = false;
  }
}

const port = +(process.env.PORT || 3002);
app.listen(port, ECOUTE, () => {
  console.log(`SK Automation : Le QG · http://localhost:${port} (données : ${storeKind() === 'supabase' ? 'Supabase' : 'fichier local'})`);
  setTimeout(loop, 3000);
  setInterval(loop, 30_000);
});
