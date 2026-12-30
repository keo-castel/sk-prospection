// Affiche une image à 360° sur toute la surface du canvas (WebGL 2, sans bibliothèque).
const rad = Math.PI / 180;
const SOMMET = `#version 300 es
in vec2 p; out vec2 q; void main(){ q=p; gl_Position=vec4(p,0.,1.); }`;
const FOND = `#version 300 es
precision highp float; in vec2 q; out vec4 c;
uniform sampler2D a,b; uniform float m; uniform vec2 ech,va,vb;
vec3 lire(sampler2D t, vec2 v){
  vec3 d=normalize(vec3(q.x*ech.x,q.y*ech.y,-1.));
  float cp=cos(v.y),sp=sin(v.y); d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
  float cy=cos(v.x),sy=sin(v.x); d=vec3(d.x*cy-d.z*sy,d.y,d.x*sy+d.z*cy);
  return textureLod(t,vec2(.5+atan(d.x,-d.z)/6.2831853,.5-asin(clamp(d.y,-1.,1.))/3.14159265),0.).rgb; }
void main(){ vec3 x=lire(b,vb); if(m<1.) x=mix(lire(a,va),x,m); float r=dot(q,q); c=vec4(x*(1.-.10*r*r*.5),1.); }`;

export class Vue360 {
  constructor(canvas) {
    this.c = canvas; this.lacet = 0; this.tangage = 0; this.champ = 88; this.fondu = 1; this.avant = [0, 0]; this.finesse = 2;
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.ok = !!this.gl; if (this.ok) this.preparer();
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.perdu = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.perdu = false; this.preparer(); this.surRetour?.(); });
  }
  preparer() {
    const g = this.gl; const prog = g.createProgram();
    for (const [t, s] of [[g.VERTEX_SHADER, SOMMET], [g.FRAGMENT_SHADER, FOND]]) {
      const o = g.createShader(t); g.shaderSource(o, s); g.compileShader(o);
      if (!g.getShaderParameter(o, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(o));
      g.attachShader(prog, o);
    }
    g.linkProgram(prog); g.useProgram(prog);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    const l = g.getAttribLocation(prog, 'p'); g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 2, g.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(['a', 'b', 'm', 'ech', 'va', 'vb'].map((n) => [n, g.getUniformLocation(prog, n)]));
    this.t = [this.texture(), this.texture()]; g.uniform1i(this.u.a, 0); g.uniform1i(this.u.b, 1);
    this.max = g.getParameter(g.MAX_TEXTURE_SIZE);
  }
  texture() {
    const g = this.gl; const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGB, 1, 1, 0, g.RGB, g.UNSIGNED_BYTE, new Uint8Array([13, 16, 32]));
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.REPEAT); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR); return t;
  }
  // nouvelle : l’image précédente reste dessous le temps du fondu. Sinon : même lieu, image plus nette.
  poser(image, nouvelle) {
    const g = this.gl;
    if (nouvelle) { this.t.reverse(); this.avant = [this.lacet, this.tangage]; this.fondu = 0; }
    g.bindTexture(g.TEXTURE_2D, this.t[1]); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGB, g.RGB, g.UNSIGNED_BYTE, image);
  }
  echelle(champ = this.champ) {
    const w = this.c.clientWidth || 1; const h = this.c.clientHeight || 1; const k = Math.tan(champ * rad / 2);
    return w >= h ? [k, k * h / w] : [k * w / h, k];
  }
  dessiner() {
    if (!this.ok || this.perdu) return; const g = this.gl; const d = Math.min(devicePixelRatio || 1, this.finesse);
    const w = Math.round(this.c.clientWidth * d); const h = Math.round(this.c.clientHeight * d);
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
    g.viewport(0, 0, w, h); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.t[0]); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, this.t[1]);
    g.uniform1f(this.u.m, this.fondu); g.uniform2f(this.u.ech, ...this.echelle());
    g.uniform2f(this.u.va, this.avant[0] * rad, this.avant[1] * rad); g.uniform2f(this.u.vb, this.lacet * rad, this.tangage * rad); g.drawArrays(g.TRIANGLES, 0, 3);
  }
  // Regard [lacet, tangage] qui met la direction (l, t) au point (x, y) de l'écran, avec ce champ. L'inverse de place().
  regard(l, t, x, y, champ) {
    const [ex, ey] = this.echelle(champ); const rx = (x / this.c.clientWidth - 0.5) * 2 * ex; const ry = (0.5 - y / this.c.clientHeight) * 2 * ey;
    const n = Math.hypot(rx, ry, 1); const e = t * rad; const a = Math.asin(Math.max(-1, Math.min(1, rx / n / Math.cos(e))));
    return [l - a / rad, (Math.atan2(Math.sin(e), Math.cos(e) * Math.cos(a)) - Math.atan2(ry, 1)) / rad];
  }
  // direction [droite, haut] en degrés → place à l’écran en pixels, ou null si on lui tourne le dos
  place(l, t) {
    const a = (l - this.lacet) * rad; const e = t * rad; const p = this.tangage * rad;
    const x = Math.cos(e) * Math.sin(a); const y0 = Math.sin(e); const z0 = Math.cos(e) * Math.cos(a);
    const y = y0 * Math.cos(p) - z0 * Math.sin(p); const z = y0 * Math.sin(p) + z0 * Math.cos(p); if (z < 0.15) return null;
    const [ex, ey] = this.echelle(); return [(0.5 + x / z / ex / 2) * this.c.clientWidth, (0.5 - y / z / ey / 2) * this.c.clientHeight];
  }
}
