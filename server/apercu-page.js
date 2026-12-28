// La page d'un aperçu : une seule page HTML autonome (aucun fichier extérieur, aucun cookie), lisible sur un vieux
// téléphone. Tout ce qui vient d'une fiche est échappé.
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const telHref = (t) => `tel:${String(t || '').replace(/[^\d+]/g, '')}`;
const dateFr = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '');
const teinte = (c, defaut) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : defaut);
const sitePropre = (site) => (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(site || '').replace(/^https?:\/\//, '').replace(/\/$/, '')) ? String(site).replace(/^https?:\/\//, '').replace(/\/$/, '') : '');

const CSS = `
:root{--nuit:#0d1020;--nuit2:#171d35;--creme:#f6f1e8;--papier:#fffdf9;--encre:#171c2e;--gris:#575c6d;--cuivre:#c99272;--cuivre2:#8f5230;--trait:rgba(23,28,46,.13);
--serif:"Cormorant Garamond","Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;--sans:"Avenir Next",Avenir,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--creme);color:var(--encre);font:400 1rem/1.6 var(--sans);-webkit-font-smoothing:antialiased}
h1,h2,h3,p,ul,ol,figure{margin:0}ul,ol{padding:0;list-style:none}
button,input,select,textarea{font:inherit;color:inherit}
:focus-visible{outline:3px solid var(--cuivre);outline-offset:3px;border-radius:4px}
.page{width:min(100% - 2.2rem,1080px);margin-inline:auto}
.sk{background:var(--nuit);color:var(--creme)}
.sk .page{display:flex;justify-content:space-between;align-items:center;gap:1rem;min-height:58px}
.sk b{font:600 1.45rem/1 var(--serif);color:var(--cuivre);margin-right:.45rem}
.sk span{font-size:.76rem;font-weight:600;letter-spacing:.17em;text-transform:uppercase}
.sk a{color:inherit;font-size:.92rem;font-weight:600;text-decoration:none;white-space:nowrap;padding:.7rem 0}
.intro{padding:2.6rem 0 1.9rem}
.intro h1{font:600 clamp(2.25rem,8vw,3.9rem)/1.04 var(--serif);letter-spacing:-.015em;text-wrap:balance;max-width:17ch}
.intro p{margin-top:1rem;max-width:36rem;color:var(--gris);font-size:1.06rem}
h2{font:600 clamp(1.75rem,5.4vw,2.6rem)/1.1 var(--serif);letter-spacing:-.01em;text-wrap:balance}
.chapo{margin:.7rem 0 1.5rem;color:var(--gris);max-width:38rem}
section{padding:2.3rem 0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:.75rem 1.3rem;border:0;border-radius:999px;background:var(--cuivre);color:var(--nuit);font-weight:650;text-decoration:none;cursor:pointer}
.btn:hover{filter:brightness(1.05)}.btn[disabled]{opacity:.55;cursor:default}
.btn.creux{background:none;border:1.5px solid currentColor;color:inherit}

/* La maquette du site */
.bascule{display:inline-flex;background:#e9e1d3;border-radius:999px;padding:4px;margin-bottom:1.2rem}
.bascule button{border:0;background:none;border-radius:999px;min-height:42px;padding:.4rem 1.1rem;font-weight:600;font-size:.93rem;cursor:pointer;color:var(--gris)}
.bascule button[aria-pressed=true]{background:var(--papier);color:var(--encre);box-shadow:0 1px 4px rgba(23,28,46,.16)}
.cadre{background:#10131f;margin-inline:auto;transition:max-width .35s ease;overflow:hidden;box-shadow:0 26px 60px -28px rgba(13,16,32,.55)}
.cadre.tel{max-width:372px;border-radius:38px;padding:11px}
.cadre.pc{max-width:1080px;border-radius:14px;padding:34px 0 0;position:relative}
.cadre.pc::before{content:"";position:absolute;left:16px;top:13px;width:9px;height:9px;border-radius:50%;background:#565c74;box-shadow:16px 0 #565c74,32px 0 #565c74}
.ecran{container-type:inline-size;background:#fff;overflow:auto;-webkit-overflow-scrolling:touch}
.tel .ecran{border-radius:28px;height:min(640px,76vh)}
.pc .ecran{height:min(620px,74vh)}
.site{--c:#24508f;--f:#131f38;--p:#eff3fb;color:#1c2230;font-size:.97rem;line-height:1.55}
.site .nav{position:sticky;top:0;z-index:2;display:flex;justify-content:space-between;align-items:center;gap:.8rem;background:#fff;padding:.75rem 1.1rem;border-bottom:1px solid #e8eaf0}
.site .nav strong{font-size:1rem;line-height:1.2;letter-spacing:-.01em}
.site .appel{background:var(--c);color:#fff;border-radius:8px;padding:.5rem .8rem;font-weight:650;font-size:.88rem;white-space:nowrap}
.site .hero{background:linear-gradient(140deg,var(--f),color-mix(in srgb,var(--f) 62%,var(--c)));color:#fff;padding:2.3rem 1.1rem 2.5rem}
.site .hero h3{font-size:2rem;line-height:1.1;letter-spacing:-.025em;font-weight:700;text-wrap:balance}
.site .hero p{margin:.85rem 0 1.35rem;opacity:.88;max-width:33rem}
.site .agir{display:inline-block;border:0;border-radius:9px;background:#fff;color:var(--f);font-weight:700;padding:.85rem 1.15rem;cursor:pointer}
.site .depuis{display:block;margin-top:1.1rem;font-size:.86rem;opacity:.78}
.site .bloc{padding:1.9rem 1.1rem}
.site .bloc h4{margin:0 0 1rem;font-size:1.3rem;letter-spacing:-.02em;line-height:1.2}
.site .prest{display:grid;gap:.6rem}
.site .prest li{display:flex;align-items:center;gap:.7rem;background:var(--p);border-radius:10px;padding:.85rem 1rem;font-weight:600}
.site .prest li::before{content:"";flex:none;width:10px;height:10px;border-radius:3px;background:var(--c);transform:rotate(45deg)}
.site .vues{display:grid;gap:.6rem}
.site .vide{display:grid;place-items:center;text-align:center;min-height:120px;padding:1rem;border-radius:10px;border:1.5px dashed color-mix(in srgb,var(--c) 45%,#fff);background:var(--p);color:color-mix(in srgb,var(--f) 78%,#fff);font-size:.88rem}
.site .bas{background:var(--f);color:#fff;padding:1.7rem 1.1rem}
.site .bas .agir{margin-top:.9rem}
@container (min-width:640px){
.site .nav{padding:1rem 2.2rem}.site .hero{padding:4rem 2.2rem 4.2rem}.site .hero h3{font-size:3rem;max-width:15ch}
.site .bloc{padding:2.7rem 2.2rem}.site .prest{grid-template-columns:repeat(3,1fr)}.site .vues{grid-template-columns:1.5fr 1fr 1fr}.site .vide{min-height:190px}
.site .bas{display:flex;justify-content:space-between;align-items:center;padding:2rem 2.2rem}.site .bas .agir{margin:0}}
.note{margin-top:1rem;font-size:.88rem;color:var(--gris);text-align:center}

/* La demande suivie */
.essai{background:var(--papier);border-block:1px solid var(--trait)}
.deux{display:grid;gap:1.6rem}
.carte{background:#fff;border:1px solid var(--trait);border-radius:16px;padding:1.25rem}
label{display:block;font-size:.88rem;font-weight:600;margin-bottom:.9rem}
input,select,textarea{display:block;width:100%;margin-top:.35rem;min-height:48px;padding:.7rem .85rem;border:1.5px solid #cdd0da;border-radius:10px;background:#fff;font-weight:400;font-size:1rem}
textarea{min-height:84px;resize:vertical}
.fil{display:grid;gap:.85rem;align-content:start}
.etape{border-radius:14px;padding:.95rem 1.05rem;background:#fff;border:1px solid var(--trait);opacity:.42;transition:opacity .45s ease,transform .45s ease,border-color .45s;transform:translateY(5px)}
.etape.ok{opacity:1;transform:none;border-color:var(--cuivre)}
.etape small{display:block;font-weight:650;font-size:.82rem;color:var(--cuivre2);margin-bottom:.3rem}
.etape p{font-size:.96rem}
.etape .bulle{margin-top:.55rem;background:#eef1f8;border-radius:4px 14px 14px 14px;padding:.7rem .85rem;font-size:.93rem}
.colonnes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.45rem;margin-top:.6rem}
.colonnes div{background:#f1ede4;border-radius:8px;padding:.45rem .4rem .55rem;font-size:.74rem;font-weight:600;text-align:center;line-height:1.25}
.colonnes i{display:block;height:9px;border-radius:3px;background:#cfc6b4;margin-top:.35rem}
.colonnes .ici i{background:var(--cuivre)}

.constats{display:grid;gap:.75rem;max-width:44rem}
.constats li{padding:.95rem 1.1rem;background:var(--papier);border-left:3px solid var(--cuivre);border-radius:0 12px 12px 0}

.parler{background:var(--nuit);color:var(--creme)}
.parler .chapo{color:rgba(246,241,232,.8)}
.parler .carte{background:var(--nuit2);border-color:rgba(246,241,232,.16)}
.parler input,.parler select,.parler textarea{background:#fff;color:var(--encre);border-color:transparent}
.parler ul{display:grid;gap:.8rem;margin-top:1.3rem}
.parler li{padding-left:1.5rem;position:relative;color:rgba(246,241,232,.88)}
.parler li::before{content:"";position:absolute;left:0;top:.62em;width:9px;height:9px;border-radius:50%;background:var(--cuivre)}
.retour{min-height:1.5em;margin-top:.8rem;font-weight:600}
.retour.non{color:#ffb4a2}
footer{padding:1.8rem 0 2.6rem;font-size:.88rem;color:var(--gris)}
footer p+p{margin-top:.6rem}
.discret{border:0;background:none;padding:.7rem 0;text-decoration:underline;text-underline-offset:3px;cursor:pointer;color:var(--gris);min-height:44px}
@media(min-width:820px){.deux{grid-template-columns:1fr 1.15fr;gap:2.4rem;align-items:start}section{padding:3.4rem 0}.intro{padding:3.6rem 0 2.2rem}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
`;

const JS = `
(function(){
var d=document,base=location.pathname.replace(/\\/$/,''),interne=location.hash==='#qg';
function $(s){return d.querySelector(s)}
function envoyer(chemin,corps){return fetch(base+chemin,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(corps||{})}).then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.error||'Une erreur est survenue');return j})})}
// Visite : quelques secondes à l'écran et un geste. Rien d'autre n'est mesuré.
var secondes=0,geste=false,dit=false;
function voir(){if(dit||interne||!geste||secondes<4)return;dit=true;envoyer('/vu').catch(function(){})}
['scroll','pointerdown','keydown','touchstart'].forEach(function(e){addEventListener(e,function(){geste=true;voir()},{passive:true,capture:true})});
setInterval(function(){if(!d.hidden){secondes++;voir()}},1000);
var cadre=$('.cadre');
d.querySelectorAll('.bascule button').forEach(function(b){b.addEventListener('click',function(){
 cadre.className='cadre '+b.dataset.vue;$('.ecran').scrollTop=0;
 d.querySelectorAll('.bascule button').forEach(function(x){x.setAttribute('aria-pressed',String(x===b))})})});
if(matchMedia('(min-width:900px)').matches)$('[data-vue=pc]').click();
d.querySelectorAll('.agir').forEach(function(b){b.addEventListener('click',function(){$('#essai').scrollIntoView();$('#lancer').focus({preventScroll:true})})});
var etapes=[].slice.call(d.querySelectorAll('.etape')),essaye=false;
$('#demande').addEventListener('submit',function(e){e.preventDefault();
 var prenom=($('#d-nom').value.trim().split(/\\s+/)[0]||'Julie').slice(0,30),objet=($('#d-objet').value.trim()||'votre demande').slice(0,120);
 d.querySelectorAll('[data-prenom]').forEach(function(x){x.textContent=prenom});
 d.querySelectorAll('[data-objet]').forEach(function(x){x.textContent=objet});
 etapes.forEach(function(x){x.classList.remove('ok')});
 etapes.forEach(function(x,i){setTimeout(function(){x.classList.add('ok')},250+i*1100)});
 $('#lancer').textContent='Recommencer';
 if(innerWidth<820)setTimeout(function(){$('.fil').scrollIntoView({block:'start'})},150);
 if(!essaye&&!interne){essaye=true;envoyer('/vu',{essai:true}).catch(function(){})}});
$('#rappel').addEventListener('submit',function(e){e.preventDefault();var r=$('#rappel .retour'),b=$('#rappel button');
 r.className='retour';if(interne){r.textContent='Vue interne : rien n’est envoyé.';return}
 b.disabled=true;r.textContent='Envoi…';
 envoyer('/rappel',{telephone:$('#r-tel').value,moment:$('#r-moment').value,message:$('#r-message').value})
 .then(function(){r.textContent='C’est noté, on vous rappelle. Merci !';b.textContent='Envoyé'})
 .catch(function(x){r.className='retour non';r.textContent=x.message;b.disabled=false})});
$('#stop').addEventListener('click',function(){var b=this;if(interne){b.textContent='Vue interne : rien n’est supprimé';return}
 if(!b.dataset.sur){b.dataset.sur='1';b.textContent='Confirmer : supprimer la page et ne plus me contacter';return}
 b.disabled=true;envoyer('/stop').then(function(){d.body.innerHTML='<div class="page" style="padding:5rem 0"><h1 style="font:600 2.2rem/1.1 var(--serif)">C’est fait.</h1><p style="margin-top:1rem">La page est supprimée et nous ne vous écrirons plus.</p></div>'}).catch(function(x){b.disabled=false;b.textContent=x.message})});
})();`;

const enveloppe = (titre, corps, nonce = '') => `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="generator" content="sk-apercu">
<title>${esc(titre)}</title><style>${CSS}</style></head><body>${corps}${nonce ? `<script nonce="${nonce}">${JS}</script>` : ''}</body></html>`;

export const pageAbsente = () => enveloppe('Aperçu indisponible · SK Automation', `
<header class="sk"><div class="page"><div><b>SK</b><span>Automation</span></div></div></header>
<main class="page"><div class="intro"><h1>Cette page n'est plus disponible.</h1><p>Le lien a expiré, ou l'aperçu a été supprimé. Si vous le cherchiez, répondez simplement à notre e-mail : nous vous le renverrons.</p></div></main>`);

export function pageApercu(c, { sender = {}, contact = {}, nonce = '' } = {}) {
  const [c1, c2, c3] = [teinte(c.couleurs?.[0], '#24508f'), teinte(c.couleurs?.[1], '#131f38'), teinte(c.couleurs?.[2], '#eff3fb')];
  const lieu = c.ville ? ` à ${c.ville}` : '';
  const site = sitePropre(sender.site);
  const prenom = contact.prenom || 'nous';
  const releve = dateFr(c.releve_le);
  const suite = { devis: 'votre devis', 'rendez-vous': 'votre rendez-vous', estimation: "votre estimation", proposition: 'notre proposition', inscription: 'votre inscription', 'réservation': 'votre réservation', 'réponse': 'notre réponse' }[c.suite] || 'notre proposition';
  const relance = {
    devis: ['3 jours après le devis, sans réponse', 'avez-vous pu regarder notre devis ? Je reste disponible si vous avez une question.'],
    'rendez-vous': ['La veille du rendez-vous', "un petit rappel : nous avons rendez-vous demain. S'il y a un empêchement, répondez simplement à ce message."],
    estimation: ["3 jours après l'estimation, sans réponse", "avez-vous pu regarder notre estimation ? Je peux passer pour l'affiner quand vous voulez."],
    'réservation': ['Le jour même', "nous vous attendons ce soir. S'il y a un empêchement, répondez simplement à ce message."],
  }[c.suite] || ['3 jours plus tard, sans réponse', 'avez-vous pu regarder notre proposition ? Je reste disponible si vous avez une question.'];

  return enveloppe(`Aperçu pour ${c.nom} · SK Automation`, `
<header class="sk"><div class="page"><div><b>SK</b><span>Automation</span></div>${contact.telephone ? `<a href="${esc(telHref(contact.telephone))}">${esc(contact.telephone)}</a>` : ''}</div></header>
<main>
<div class="page intro">
  <h1>Ce que ça donnerait pour ${esc(c.nom)}</h1>
  <p>Une maquette préparée pour vous par SK Automation. Rien n'est en ligne, rien n'est engagé : regardez, essayez, et dites-nous ce que vous changeriez.</p>
</div>

<section style="padding-top:.4rem"><div class="page">
  <h2>Votre site</h2>
  <p class="chapo">Clair sur téléphone, avec le bouton que vos clients cherchent. Faites défiler la maquette.</p>
  <div class="bascule" role="group" aria-label="Taille de la maquette"><button type="button" data-vue="tel" aria-pressed="true">Téléphone</button><button type="button" data-vue="pc" aria-pressed="false">Ordinateur</button></div>
  <div class="cadre tel"><div class="ecran" tabindex="0" role="region" aria-label="Maquette du site"><div class="site" style="--c:${c1};--f:${c2};--p:${c3}">
    <div class="nav"><strong>${esc(c.nom)}</strong><span class="appel">Appeler</span></div>
    <div class="hero"><h3>${esc(c.titre)}${esc(lieu)}</h3><p>${c.phrase ? esc(c.phrase) : `Expliquez votre besoin en une minute : ${esc(c.nom)} revient vers vous.`}</p><button type="button" class="agir">${esc(c.action)}</button>${c.depuis ? `<span class="depuis">Depuis ${esc(c.depuis)}${esc(lieu)}</span>` : ''}</div>
    <div class="bloc"><h4>Nos prestations</h4><ul class="prest">${c.prestations.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div class="bloc" style="padding-top:0"><h4>En images</h4><div class="vues"><div class="vide">Ici, les photos de ${esc(c.photos)}</div><div class="vide">Avant / après</div><div class="vide">Vos avis clients</div></div></div>
    <div class="bas"><div><strong>${esc(c.nom)}</strong><br>${esc([c.ville, c.telephone].filter(Boolean).join(' · '))}</div><button type="button" class="agir">${esc(c.action)}</button></div>
  </div></div></div>
  <p class="note">${c.prestations_exemple ? 'Les prestations affichées sont des exemples de votre métier : vous nous donnerez les vôtres.' : "Les prestations viennent de ce que nous avons lu sur votre site : dites-nous s'il faut en changer."} Couleurs, textes et photos se choisissent avec vous.</p>
</div></section>

<section class="essai" id="essai"><div class="page">
  <h2>Et quand un client vous écrit ?</h2>
  <p class="chapo">Mettez-vous à sa place : envoyez cette demande d'exemple et regardez ce qui se passe, sans que vous ayez rien à faire.</p>
  <div class="deux">
    <form class="carte" id="demande">
      <label>Nom du client (exemple)<input id="d-nom" maxlength="40" value="Julie Martin" autocomplete="off"></label>
      <label>Sa demande<textarea id="d-objet" maxlength="120">${esc(c.exemple)}</textarea></label>
      <button class="btn" id="lancer">Envoyer la demande</button>
    </form>
    <ol class="fil">
      <li class="etape"><small>Tout de suite, le client reçoit</small><p class="bulle">Bonjour <span data-prenom>Julie</span>, ${esc(c.nom)} a bien reçu votre demande : « <span data-objet>${esc(c.exemple)}</span> ». Nous revenons vers vous très vite.</p></li>
      <li class="etape"><small>Au même moment, sur votre téléphone</small><p><b>Nouvelle demande de <span data-prenom>Julie</span></b><br><span data-objet>${esc(c.exemple)}</span></p></li>
      <li class="etape"><small>${esc(relance[0])}</small><p class="bulle">Bonjour <span data-prenom>Julie</span>, ${esc(relance[1])}</p></li>
      <li class="etape"><small>Et vous retrouvez tout au même endroit</small><p>De la première demande jusqu'à ${esc(suite)}, sans carnet ni tableur.</p><div class="colonnes" aria-hidden="true"><div>Reçue<i></i></div><div>En cours<i></i></div><div class="ici">Relancée<i></i></div><div>Gagnée<i></i></div></div></li>
    </ol>
  </div>
</div></section>
${c.constats?.length ? `
<section><div class="page">
  <h2>Ce que nous avons remarqué</h2>
  <p class="chapo">${releve ? `Relevé sur votre site le ${esc(releve)}. ` : ''}Si quelque chose est inexact, dites-le-nous.</p>
  <ul class="constats">${c.constats.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
</div></section>` : ''}
<section class="parler"><div class="page"><div class="deux">
  <div><h2>On en parle ?</h2><p class="chapo">Dix minutes au téléphone avec ${esc(prenom)}, pour nous dire ce qui vous plaît et ce qui ne va pas.</p>
    ${contact.telephone ? `<a class="btn creux" href="${esc(telHref(contact.telephone))}">Appeler le ${esc(contact.telephone)}</a>` : ''}
    <ul><li>Un prix clair, écrit sur un devis.</li><li>Aucun paiement demandé par téléphone.</li><li>Vous gardez votre nom de domaine et vos contenus.</li></ul></div>
  <form class="carte" id="rappel">
    <label>Votre numéro<input id="r-tel" type="tel" inputmode="tel" autocomplete="tel" required placeholder="06 12 34 56 78" maxlength="20"></label>
    <label>Quand vous rappeler ?<select id="r-moment"><option value="peu_importe">Quand vous voulez</option><option value="matin">Le matin</option><option value="midi">Entre midi et deux</option><option value="aprem">L'après-midi</option><option value="soir">En fin de journée</option></select></label>
    <label>Un mot pour nous (facultatif)<textarea id="r-message" maxlength="500"></textarea></label>
    <button class="btn">Me faire rappeler</button><p class="retour" role="status"></p>
  </form>
</div></div></section>
</main>
<footer><div class="page">
  <p><b>SK Automation</b>${site ? ` · <a href="https://${esc(site)}" rel="noopener">${esc(site)}</a>` : ''}. Sites web, suivi client et automatisations pour les petites entreprises.</p>
  <p>Page privée : seul ce lien y mène et les moteurs de recherche ne la voient pas. Nous savons si elle a été ouverte et essayée, rien de plus, et elle n'utilise aucun cookie. Vos coordonnées professionnelles viennent de votre site ou de l'annuaire public des entreprises.</p>
  <button type="button" class="discret" id="stop">Supprimer cette page et ne plus me contacter</button>
</div></footer>`, nonce);
}
