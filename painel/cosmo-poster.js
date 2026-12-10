/* Cosmo em serigrafia: o mascote do painel.
   Fundo: nebulosa líquida em WebGL, em faixas de cor chapada com pontilhado, como um pôster impresso.
   Por cima: nave, planetas e o Cosmo articulado em Canvas 2D, com contorno de nanquim e sombra pontilhada.
   Tudo desenhado por código: nenhuma imagem e nenhuma biblioteca.
   Uso: var c = CosmoPoster.criar(div, { estado: 'dormindo', paleta: 'houston' });
        c.definir('trabalhando'); c.comemorar(); c.nivel(0.42); c.pausar(true); c.largura(larguraPx, xDosNumerosPx); c.paleta('noite');
   Tema novo: uma paleta a mais em PALETAS, com o mesmo id que entra em TEMAS no agente\config.js. */
(function () {
  'use strict';
  var TAU = Math.PI * 2;
  function sen(t, per, fase) { return Math.sin(TAU * (t / per + (fase || 0))); }
  function suave(a, b, v) { var k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); }
  function facil(k) { return k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; }
  function cor3(hex) { var n = parseInt(hex.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
  function sorteio(semente) { var a = semente | 0; return function () { a = (a + 0x6D2B79F5) | 0; var v = Math.imul(a ^ (a >>> 15), 1 | a); v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v; return ((v ^ (v >>> 14)) >>> 0) / 4294967296; }; }

  var ESTADOS = ['ocioso', 'trabalhando', 'intenso', 'aguardando', 'cansado', 'dormindo'];

  /* ---------- paletas: a mesma cena, três jeitos de imprimir ---------- */
  var PALETAS = {
    poster: { rotulo: 'Pôster', fundo: '#0d0717', tinta: '#1a0e2e', p1: '#4b2a86', p2: '#8455cf', m: '#ea2f8e', cr: '#f5ebcb', cr2: '#d6c7a4', y: '#f8c21c',
      traje: '#f3e9d0', sombra: '#6b43b3', visor: '#170c2b', luva: '#4b2a86', mochila: '#8455cf', nave: '#f5ebcb', forca: 1 },
    noite: { rotulo: 'Meia-noite', fundo: '#000000', tinta: '#150b26', p1: '#3c2170', p2: '#7648c0', m: '#e02a86', cr: '#f1e6c4', cr2: '#cfc09c', y: '#f3bb14',
      traje: '#efe5cb', sombra: '#6b43b3', visor: '#120920', luva: '#3c2170', mochila: '#7648c0', nave: '#efe5cb', forca: .42 },
    houston: { rotulo: 'Cores do painel', fundo: '#03050b', tinta: '#0b1124', p1: '#16306a', p2: '#2bb3c0', m: '#ff5a3c', cr: '#f1f3f7', cr2: '#c4ccd9', y: '#ffb454',
      traje: '#f1f3f7', sombra: '#3f5fa8', visor: '#0c1328', luva: '#39416a', mochila: '#ff5a3c', nave: '#f1f3f7', forca: .8 }
  };

  function temPaleta(nome) { return typeof nome === 'string' && Object.prototype.hasOwnProperty.call(PALETAS, nome); }

  /* ---------- fundo em WebGL: campo líquido em baixa resolução + impressão em faixas na resolução cheia ---------- */
  var VS = '#version 300 es\nvoid main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2. - 1., 0., 1.); }';
  var FS_CAMPO = '#version 300 es\nprecision highp float;\n' +
    'uniform sampler2D uN; uniform vec2 uRes; uniform float uT; uniform float uDes; out vec4 o;\n' +
    'float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return texture(uN, (i + f + .5) / 256.).r; }\n' +
    'float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * n(p); p = p * 2.03 + vec2(13.1, 7.7); a *= .5; } return s / .9375; }\n' +
    'void main(){\n' +
    '  vec2 uv = gl_FragCoord.xy / uRes; vec2 p = vec2((uv.x - .5) * uRes.x / uRes.y + uDes, uv.y - .5); float t = uT;\n' +
    '  vec2 q = vec2(fbm(p * 1.5 + vec2(0., t * .05)), fbm(p * 1.5 + vec2(5.2 + t * .04, 1.3)));\n' +
    '  vec2 r = vec2(fbm(p * 1.9 + 2.4 * q + vec2(1.7 + t * .03, 9.2)), fbm(p * 1.9 + 2.4 * q + vec2(8.3, 2.8 - t * .026)));\n' +
    '  float f = fbm(p * 2.1 + 2.2 * r + vec2(t * .02, -t * .03));\n' +
    '  float g = fbm(p * 3.1 + 3. * r.yx + vec2(4.7 - t * .04, 2.1));\n' +
    '  o = vec4(f, g, r.x, 1.);\n}';
  var FS_TELA = '#version 300 es\nprecision highp float;\n' +
    'uniform sampler2D uC, uN; uniform vec2 uRes; uniform float uPx, uT, uForca, uLuz, uUi, uDes, uVel;\n' +
    'uniform vec3 cK, cP1, cP2, cM, cCr, cY; out vec4 o;\n' +
    'vec4 rnd(vec2 id){ return texture(uN, (mod(id, 256.) + .5) / 256.); }\n' +
    // pontilhado: cada célula tem um ponto que só aparece se a cobertura passar do seu limiar sorteado
    'float pontos(vec2 fc, float cob, float cel){ vec2 g = fc / (uPx * cel), id = floor(g), fr = fract(g); vec4 r = rnd(id);\n' +
    '  float raio = .2 + .26 * r.w, aa = .5 / cel; return step(r.z, cob) * (1. - smoothstep(raio - aa, raio + aa, length(fr - (.22 + .56 * r.xy)))); }\n' +
    // estrelas: andam para trás com a viagem (par = paralaxe) e viram riscos quando ele acelera
    'float estrela(vec2 fc, float cel, float dens, float par, out vec3 cor){ fc.x += uDes * uRes.y * par; vec2 g = fc / (uPx * cel), id = floor(g), fr = fract(g); vec4 r = rnd(id + 7.);\n' +
    '  float tam = mix(.04, .14, pow(fract(r.w * 13.7), 5.)), aa = .5 / cel;\n' +
    '  float pisca = .5 + .5 * step(.3, fract(r.w * 5.3 + floor(uT * 1.4 + r.z * 9.) * .37));\n' +
    '  cor = r.w < .62 ? cCr : (r.w < .86 ? cY : cM);\n' +
    '  vec2 d = fr - (.2 + .6 * r.xy); float ris = uVel * step(20., cel) * step(.55, r.w); d.x /= 1. + ris * 6.; d.y *= 1. + ris * 1.6;\n' +      // só parte das estrelas grandes vira risco
    '  return step(1. - dens, r.z) * pisca * (1. - smoothstep(tam - aa, tam + aa, length(d))); }\n' +
    'void main(){\n' +
    '  vec2 fc = gl_FragCoord.xy, uv = fc / uRes; vec3 c = texture(uC, uv).rgb;\n' +
    '  float asp = uRes.x / uRes.y; vec2 p = vec2((uv.x - .5) * asp, uv.y - .5);\n' +
    '  float ui = (uUi - .5) * asp, lado = smoothstep(ui - .5, ui + .15, p.x);\n' +            // 0 = lado do Cosmo, 1 = lado dos números (fica calmo)
    '  float s = clamp((p.x + .5 * asp) / (ui + .5 * asp + .15), 0., 1.3);\n' +
    '  float yc = -.47 + .98 * pow(s, 2.1) + .28 * (c.b - .5);\n' +                            // o rio sai de baixo da nave e sobe em curva
    '  float dr = (p.y - yc) / .21, rio = exp(-dr * dr);\n' +                                  // (pow com base negativa não é definido no GLSL)
    '  float fv = (c.r - .5) * 1.7; fv = fv / (1. + 2.2 * max(fv, 0.));\n' +                    // achata os picos do campo: nenhuma mancha engole a tela
    '  float v = .37 + fv + uForca * .27 * rio - .3 * lado - (1. - uLuz) * .06;\n' +           // o rio ancora a composição; fora dele só sobra roxo e ilhotas
    '  float aa = fwidth(v) * .75 + .0005;\n' +
    '  vec3 col = cK;\n' +
    '  col = mix(col, cP1, pontos(fc, smoothstep(.4, .52, v) * .92, 2.6));\n' +
    '  float s1 = smoothstep(.52 - aa, .52 + aa, v); col = mix(col, cP1, s1);\n' +
    '  col = mix(col, cP2, s1 * pontos(fc + 17.3, smoothstep(.525, .6, v) * .85, 2.6));\n' +
    '  vec3 e1, e2; float a1 = estrela(fc, 30., .5, .9, e1), a2 = estrela(fc + 91., 12., .3, .55, e2);\n' +
    '  float cal = 1. - .5 * smoothstep(ui - .06, ui + .1, p.x);\n' +                          // estrelas mais fracas atrás dos números
    '  col = mix(col, e1, a1 * cal); col = mix(col, e2, a2 * .85 * cal);\n' +
    '  float lg = .012 * smoothstep(.54, .68, c.b), w = abs(c.g - .5);\n' +                    // fiapos magenta soltos na parte roxa
    '  float fio = (1. - smoothstep(lg, lg + fwidth(c.g) + .0004, w)) * step(.0005, lg) * smoothstep(.36, .46, v);\n' +
    '  col = mix(col, cM, fio);\n' +
    '  float s3 = smoothstep(.6 - aa, .6 + aa, v);\n' +
    '  col = mix(col, cM, smoothstep(.586 - aa, .586 + aa, v));\n' +                           // filete magenta na beira do creme
    '  col = mix(col, cCr, s3);\n' +
    '  col = mix(col, cP2, s3 * pontos(fc + 53.1, (1. - smoothstep(.6, .655, v)) * .62, 2.6));\n' +
    '  col = mix(col, cP1, s3 * a2 * .9);\n' +
    '  col = mix(col, cY, s3 * pontos(fc + 71.7, smoothstep(.7, .765, v), 2.6));\n' +
    '  col = mix(col, cY, smoothstep(.765 - aa, .765 + aa, v));\n' +
    '  col *= .93 + .09 * rnd(floor(fc / (uPx * 1.3)) + 3.).g;\n' +                            // grão de papel
    '  float nn = clamp((1. - uLuz) * 1.6, 0., 1.); vec3 tn = .45 + .55 * cP1 / max(cP1.r, max(cP1.g, cP1.b));\n' +   // noite: tudo puxa para o roxo da paleta, sem acinzentar
    '  o = vec4(col * mix(vec3(1.), tn * .78, nn), 1.);\n}';

  function criarFundo(canvas) {
    var gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) return null;
    function sh(tipo, src) { var o = gl.createShader(tipo); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }
    function prog(fs) { var p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; }
    function uni(p, nomes) { var o = {}; nomes.forEach(function (n) { o[n] = gl.getUniformLocation(p, n); }); return o; }
    var N = 256, dados = new Uint8Array(N * N * 4), r = sorteio(20261208); for (var i = 0; i < dados.length; i++) dados[i] = r() * 256;
    var pCampo, pTela, uA, uB, tN, tC, fb, meio = false, cw = 0, ch = 0, vivo = false;
    // Tudo o que mora na placa de vídeo. O painel fica ligado o dia inteiro e o Android pode tomar o contexto de volta
    // (tela apagada, pouca memória): quando ele devolve, isto é refeito do zero.
    function montar() {
      pCampo = prog(FS_CAMPO); pTela = prog(FS_TELA);
      uA = uni(pCampo, ['uN', 'uRes', 'uT', 'uDes']); uB = uni(pTela, ['uC', 'uN', 'uRes', 'uPx', 'uT', 'uForca', 'uLuz', 'uUi', 'uDes', 'uVel', 'cK', 'cP1', 'cP2', 'cM', 'cCr', 'cY']);
      tN = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tN); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, dados);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      meio = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
      tC = gl.createTexture(); fb = gl.createFramebuffer(); vivo = true;
    }
    function tamanho(w, h) {
      canvas.width = w; canvas.height = h; cw = Math.max(64, Math.round(w / 4)); ch = Math.max(32, Math.round(h / 4));
      if (!vivo) return;
      gl.bindTexture(gl.TEXTURE_2D, tC);
      if (meio) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, cw, ch, 0, gl.RGBA, gl.HALF_FLOAT, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cw, ch, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tC, 0);
      if (meio && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { meio = false; tamanho(w, h); }
    }
    function desenhar(o) {
      if (!vivo) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, cw, ch); gl.useProgram(pCampo);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tN); gl.uniform1i(uA.uN, 0);
      gl.uniform2f(uA.uRes, cw, ch); gl.uniform1f(uA.uT, o.t); gl.uniform1f(uA.uDes, o.des); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(pTela);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tC); gl.uniform1i(uB.uC, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tN); gl.uniform1i(uB.uN, 1);
      gl.uniform2f(uB.uRes, canvas.width, canvas.height); gl.uniform1f(uB.uPx, o.px); gl.uniform1f(uB.uT, o.tReal);
      gl.uniform1f(uB.uForca, o.forca); gl.uniform1f(uB.uLuz, o.luz); gl.uniform1f(uB.uUi, o.ui); gl.uniform1f(uB.uDes, o.des); gl.uniform1f(uB.uVel, o.vel || 0);
      var c = o.cores; gl.uniform3fv(uB.cK, c.k); gl.uniform3fv(uB.cP1, c.p1); gl.uniform3fv(uB.cP2, c.p2); gl.uniform3fv(uB.cM, c.m); gl.uniform3fv(uB.cCr, c.cr); gl.uniform3fv(uB.cY, c.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    montar();
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); vivo = false; });
    canvas.addEventListener('webglcontextrestored', function () { try { montar(); tamanho(canvas.width, canvas.height); } catch (e) { vivo = false; } });
    return { tamanho: tamanho, desenhar: desenhar, ok: function () { return vivo; } };
  }

  /* ---------- poses: cada estado devolve todos os parâmetros do quadro (palco de 360 de altura) ---------- */
  // b = braço, p = perna; D é o lado esquerdo da tela, E o direito; 1 = ombro/quadril (abre para fora), 2 = cotovelo/joelho (dobra para dentro)
  var NEUTRA = { x: 285, y: 188, rot: 0, esc: 1, cab: 0, ox: 0, oy: 0, bD1: .55, bD2: .45, bE1: .55, bE2: .45, pD1: .2, pD2: .25, pE1: .2, pE2: .25,
    fluxo: 1, luz: 1, vel: 0, jato: 0, ping: 0, alerta: 0, fio: 1, dentro: 0, zoom: 0, nave: 0, chave: 0, aberta: 0, tela: 0, tonto: 0, punho: 0 };
  var ANC = [142, 179];        // onde o cabo prende na nave (aproximado; o desenho usa o ponto exato)
  function pose(o) { var r = {}, k; for (k in NEUTRA) r[k] = NEUTRA[k]; for (k in o) r[k] = o[k]; return r; }
  function mist(p, o, w) { if (w > 0) for (var k in o) p[k] += (o[k] - p[k]) * w; return p; }       // puxa a pose p para o, com peso w
  function sino(q) { return suave(0, .18, q) * (1 - suave(.82, 1, q)); }                              // peso de um ato: entra, fica, sai
  function batida(c, c0) { var d = (c - c0) / .13; return d < -1 || d > 2.6 ? 0 : (d < 0 ? 1 + d : Math.max(0, 1 - d / 2.6)); }   // soco curto: vai rápido, volta devagar
  var ATOS = ['pulso', 'estrela', 'nada', 'chave', 'cambalhota', 'nada'], DUR = { pulso: 4.2, estrela: 4.6, chave: 5, cambalhota: 3 };
  var ESTICA = { rot: -.08, cab: -.28, oy: -.6, bD1: 2.75, bD2: .15, bE1: 2.6, bE2: .3, pD1: .1, pD2: .05, pE1: .12, pE2: .05 };      // espreguiçar
  // t = relógio geral; e = segundos desde que o estado começou; R = recados para a cena (não passam pela suavização)
  var POSES = {
    ocioso: function (t, e, R) {        // flutua ao lado da nave e, de tempos em tempos, apronta alguma coisa
      var p = pose({ x: 285 + 7 * sen(t, 13), y: 188 + 8 * sen(t, 7), rot: .1 * sen(t, 9), cab: .07 * sen(t, 6.5), ox: .75 * sen(t, 8.3), oy: .15 * sen(t, 5.1),
        bD1: .6 + .1 * sen(t, 3.3), bD2: .4 + .15 * sen(t, 2.9, .3), bE1: .6 + .1 * sen(t, 3.7, .5), bE2: .4 + .15 * sen(t, 3.1),
        pD1: .22 + .06 * sen(t, 4.1), pD2: .3 + .12 * sen(t, 3.6), pE1: .2 + .06 * sen(t, 4.6, .4), pE2: .22 + .12 * sen(t, 3.9, .2) });
      var slot = Math.floor(e / 10), u = e - slot * 10 - 2.5, ato = ATOS[slot % ATOS.length], dur = DUR[ato];
      if (!dur || u < 0 || u > dur) {     // sem ato: se passar um cometa, ele acompanha com o visor
        if (R.cometa) mist(p, { ox: Math.max(-1, Math.min(1, (R.cometa.x - p.x) / 140)), oy: -.8, cab: -.1 }, .85);
        return p;
      }
      var q = u / dur, w = sino(q);
      if (ato === 'pulso') {              // confere a telinha do pulso e dá uns toques nela
        mist(p, { bE1: .95, bE2: 2.05, bD1: -.25, bD2: 1.5 + .13 * sen(e, .34), cab: .2, ox: .85, oy: .8 }, w); R.pulso = w;
      } else if (ato === 'estrela') {     // uma estrelinha chega perto, ele estica o braço e ela estoura
        var c = suave(0, .5, q), sx = p.x + 150 - 72 * c, sy = p.y - 120 + 56 * c + 5 * sen(e, 1.3);
        if (q < .56) R.estrela = { x: sx, y: sy, s: 5.5 + 2 * sen(e, .5) }; else if (q < .64) R.estouro = { x: sx, y: sy };
        mist(p, { bE1: 2.25, bE2: .12, cab: -.12, ox: .9, oy: -.7 }, suave(.14, .46, q) * (1 - suave(.58, .7, q)));
        mist(p, { bE1: 1.2, bE2: 1.5, bD1: 1.1, bD2: 1.3, cab: .16, ox: .5, oy: -.3 }, suave(.58, .66, q) * (1 - suave(.84, 1, q)));     // recolhe as mãos, surpreso
      } else if (ato === 'chave') {       // solta a chave girando na frente do visor e pega de volta
        var s = suave(.22, .8, q), h = Math.sin(Math.PI * s);
        R.chaveSolta = { h: h, ang: TAU * 2 * s }; p.chave = 1;
        mist(p, { bD1: 1.75, bD2: -.9, ox: -.8, oy: -.15 - .65 * h, cab: -.06 - .1 * h }, w);
      } else {                            // cambalhota lenta, encolhido
        R.giro = -TAU * facil(q);
        mist(p, { pD1: .55, pD2: 1.35, pE1: .55, pE2: 1.35, bD1: .5, bD2: 1.5, bE1: .5, bE2: 1.5, cab: .12 }, w);
      }
      return p;
    },
    trabalhando: function (t, e, R) {   // ciclo de 22 s: programa no console (é o que aparece primeiro) → fecha e vai de chave na escotilha → volta
      var c = e % 22, tela = 1 - suave(9.4, 10.6, c) + suave(20.6, 21.8, c);
      var k = (e / .95) % 1, cat = k < .22 ? facil(k / .22) : 1 - suave(.22, 1, k);       // catraca: aperta num tranco, volta devagar
      var p = pose({ x: 216 + 2 * sen(t, 5) - 2.5 * cat, y: 214 + 3 * sen(t, 4), rot: -.14 + .03 * sen(t, 6) - .035 * cat, cab: -.1 + .05 * cat, ox: -1, oy: .25,
        bD1: 1.5 + .05 * sen(t, 1.1), bD2: -.24 + .44 * cat, bE1: -.95, bE2: .75 + .1 * sen(t, 1.7),
        pD1: .12, pD2: .2 + .08 * cat, pE1: .34, pE2: .5, chave: 1, aberta: 1 });
      if (tela < .04) { R.bate = k > .16 && k < .3; return p; }
      var d1 = sen(e, .23), d2 = sen(e, .19, .4), olha = suave(.2, .9, sen(e, 3.4));      // dedos alternados; olha ora a tela, ora o teclado
      mist(p, { x: 236 + 2 * sen(t, 6), y: 200 + 3 * sen(t, 4.4), rot: .07 + .02 * sen(t, 5), cab: .08, ox: 1, oy: -.45 + .75 * olha,
        bE1: .35 + .03 * d1, bE2: 1.25 + .16 * Math.max(0, d1), bD1: .35 + .03 * d2, bD2: 1.25 + .16 * Math.max(0, d2), pD1: .2, pD2: .3, pE1: .14, pE2: .2 }, tela);
      p.chave = tela < .3 ? 1 : 0; p.tela = tela; R.digita = (c + 1.4) % 22;
      return p;
    },
    intenso: function (t, e, R) {       // mochila a jato: a nave fica para trás e o rio corre
      var c = e % 9.5; if (c > 6.2 && c < 7.5) R.giro = TAU * facil((c - 6.2) / 1.3);     // de vez em quando, um parafuso
      R.anel = 1 + Math.floor(e / 1.15);
      return pose({ x: 300 + 12 * sen(t, 4.6) + 1.2 * sen(t, .09), y: 172 + 9 * sen(t, 2.9) + sen(t, .07), rot: 1.12 + .05 * sen(t, 1.9), cab: -.22, ox: .9, oy: -.1,
        bD1: 2.85 + .04 * sen(t, .5), bD2: .08, bE1: .2, bE2: .25, pD1: .1, pD2: .12 + .05 * sen(t, .8), pE1: .16, pE2: .55 + .06 * sen(t, .9),
        jato: 1, vel: 1, fluxo: 4.5, nave: 1 });
    },
    aguardando: function (t, e, R) {    // chega perto do vidro, bate duas vezes, escuta, acena; e repete
      var perto = suave(0, 1.1, e), c = Math.max(0, e - 1.2) % 6.6;
      var b1 = batida(c, .4), b2 = batida(c, .92), bat = e > 1.2 ? Math.max(b1, b2) : 0;
      var escuta = suave(1.8, 2.2, c) * (1 - suave(3.6, 4, c)), acena = suave(4.1, 4.5, c) * (1 - suave(6.1, 6.5, c));
      var p = pose({ x: 285 - 23 * perto, y: 188 + 48 * perto + 4 * sen(t, 3.2), rot: .03 * sen(t, 5), esc: 1 + .5 * perto + .035 * bat, cab: .03 * sen(t, 3), ox: .1, oy: -.05,
        bD1: 1.2, bD2: -2.35 + .3 * bat, bE1: .45, bE2: 1.1, pD1: .16, pD2: .2, pE1: .16, pE2: .18, ping: 1, punho: bat });
      mist(p, { bE1: 2, bE2: -2, bD1: .5, bD2: .6, cab: .2, ox: .5, oy: .1, punho: 0 }, escuta);
      mist(p, { bD1: 2.35 + .2 * sen(t, 1.1), bD2: -.55 + .45 * sen(t, 1.1, .22), punho: 0 }, acena);
      if (bat > .6) R.toc = (b1 > b2 ? 1 : 2) + 4 * Math.floor(Math.max(0, e - 1.2) / 6.6);
      return p;
    },
    cansado: function (t, e, R) {       // pendurado mole no cabo, nave sem combustível; às vezes tenta erguer a cabeça e desiste
      var a = .62 + .13 * sen(t, 5.6), L = 30, c = e % 11, ergue = suave(6.2, 7.2, c) * (1 - suave(8.2, 9.2, c));
      if (c > 9.2 && c < 9.7) R.suspiro = 1 + Math.floor(e / 11);
      return pose({ x: ANC[0] + L * Math.sin(a) + 37 * Math.sin(.8 * a), y: ANC[1] + L * Math.cos(a) + 37 * Math.cos(.8 * a), rot: -.8 * a, esc: .92,
        cab: .5 - .44 * ergue, ox: -.2 + .5 * ergue, oy: 1 - 1.1 * ergue,
        bD1: .1 + .04 * sen(t, 5.6, .3) + .22 * ergue, bD2: .06, bE1: .08 + .04 * sen(t, 5.6, .4), bE2: .06, pD1: .1 + .03 * sen(t, 5.6, .35), pD2: .1, pE1: .05, pE2: .16,
        alerta: 1, luz: .8, fluxo: .5, fio: 0, tonto: 1 - ergue });
    },
    dormindo: function (t, e, R) {      // espreguiça, depois encolhe e some pela escotilha: luz baixa, janela acesa
      if (e < 1.6) return mist(pose({ x: 262, y: 192, esc: 1.04, luz: .85, fluxo: .6, zoom: .15 }), ESTICA, suave(0, .5, e));
      return pose({ x: 130, y: 203, esc: .42, rot: -.3, bD1: .3, bD2: 1.2, bE1: .3, bE2: 1.2, pD1: .5, pD2: 1.1, pE1: .5, pE2: 1.1,
        dentro: 1, zoom: 1, luz: .5, fluxo: .3, fio: .2 });
    }
  };
  var TAXA = { fluxo: 1.2, luz: .9, vel: 1.6, jato: 3, ping: 3, alerta: 3, fio: 2, dentro: 1.8, zoom: .8, nave: 1.5, tela: 5, chave: 14, aberta: 8, tonto: 3, punho: 34 };   // o resto (juntas) = 6.5; x, y, rot e esc vão por mola
  var LUZ = [.72, -.69];       // de onde vem a luz (cima, à direita): decide o lado da sombra pontilhada
  var CINTILAS = [[.06, .12, 6, 0, 0], [.31, .08, 4.5, .3, 0], [.45, .36, 5, .6, 1], [.2, .92, 4, .2, 0], [.53, .84, 6, .8, 0], [.37, .66, 3.5, .5, 1], [.405, .06, 4, .1, 0], [.8, .72, 5, .7, 0], [.975, .69, 3.5, .4, 1]];

  function criar(alvo, op) {
    op = op || {};
    if (getComputedStyle(alvo).position === 'static') alvo.style.position = 'relative';
    var cF = document.createElement('canvas'), cD = document.createElement('canvas');
    var casaF = op.fundoEm || alvo;      // o fundo pode morar em outro elemento: no painel ele fica fixo, atrás das três páginas
    if (casaF !== alvo && getComputedStyle(casaF).position === 'static') casaF.style.position = 'relative';
    [cF, cD].forEach(function (c) { c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block'; });
    casaF.appendChild(cF); alvo.appendChild(cD);
    var x = cD.getContext('2d'), fundo = null;
    try { fundo = criarFundo(cF); } catch (e) { fundo = null; if (window.console) console.warn('Cosmo pôster: fundo sem WebGL', e); }
    var dpr = Math.min(window.devicePixelRatio || 1, 2), larg = 0, alt = 0, k = 1, W = 760, uiFr = typeof op.ui === 'number' ? op.ui : .56;
    // numa aba do painel (aba(fr)) a nebulosa se encolhe para o canto e só o fundo é desenhado; uiBase é o lugar dela na página do Cosmo
    var uiBase = uiFr, uiAlvo = uiFr, soEm = -1, soFundo = false, limpoD = false;
    var pal = PALETAS.poster, nomePal = 'poster', palGL = null, pont = {};
    var rand = sorteio(77);

    /* ---- pontilhado em padrões (acompanha a peça, como tinta impressa nela) ---- */
    function fazerPontos(cor, cobertura) {
      var n = 96, c = document.createElement('canvas'); c.width = c.height = n * 2; var g = c.getContext('2d'); g.fillStyle = cor;
      var q = Math.round(n * n * cobertura / 2.3);
      for (var i = 0; i < q; i++) { var r = (.5 + rand() * .55) * 2, px = rand() * n * 2, py = rand() * n * 2;
        for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) { g.beginPath(); g.arc(px + dx * n * 2, py + dy * n * 2, r, 0, TAU); g.fill(); } }   // repete nas bordas: emenda sem costura
      var p = x.createPattern(c, 'repeat'); if (p.setTransform) p.setTransform(new DOMMatrix().scale(.5)); return p;
    }
    function paleta(nome) {
      if (!temPaleta(nome)) return; nomePal = nome; pal = PALETAS[nome];
      palGL = { k: cor3(pal.fundo), p1: cor3(pal.p1), p2: cor3(pal.p2), m: cor3(pal.m), cr: cor3(pal.cr), y: cor3(pal.y) };
      pont = { leve: fazerPontos(pal.sombra, .14), media: fazerPontos(pal.sombra, .34), forte: fazerPontos(pal.sombra, .62), luz: fazerPontos(pal.y, .2), luz2: fazerPontos(pal.y, .5) };
    }

    /* ---- formas fixas ---- */
    function caminho(d) { return new Path2D(d); }
    function capsula(L, a, b) { var p = new Path2D(); p.moveTo(-a, 0); p.lineTo(-b, L); p.arc(0, L, b, Math.PI, 0, true); p.lineTo(a, 0); p.arc(0, 0, a, 0, Math.PI, true); p.closePath(); return p; }
    function caixa(x0, y0, w, h, r) { var p = new Path2D(); p.moveTo(x0 + r, y0); p.arcTo(x0 + w, y0, x0 + w, y0 + h, r); p.arcTo(x0 + w, y0 + h, x0, y0 + h, r); p.arcTo(x0, y0 + h, x0, y0, r); p.arcTo(x0, y0, x0 + w, y0, r); p.closePath(); return p; }
    function circulo(cx, cy, r) { var p = new Path2D(); p.arc(cx, cy, r, 0, TAU); return p; }
    var F = {
      braco: capsula(30, 11, 9.5), ante: capsula(26, 9.5, 8.5), coxa: capsula(32, 13, 11), canela: capsula(28, 11, 10),
      tronco: caixa(-28, -34, 56, 62, 17), quadril: caixa(-23, 16, 46, 28, 12), mochila: caixa(-33, -43, 66, 67, 12), peito: caixa(-15, -15, 30, 21, 4),
      capacete: circulo(0, 0, 27), capaceteDentro: circulo(0, 0, 24),
      corpo: caminho('M0,-118 C22,-96 34,-62 34,-28 L34,64 C34,82 28,96 22,100 L-22,100 C-28,96 -34,82 -34,64 L-34,-28 C-34,-62 -22,-96 0,-118 Z'),
      nariz: caminho('M-40,-66 Q0,-54 40,-66 L40,-130 L-40,-130 Z'), saia: caminho('M-40,70 Q0,82 40,70 L40,110 L-40,110 Z'),
      linhas: caminho('M-33,-66 Q0,-54 33,-66 M-34,70 Q0,82 34,70 M-34,2 Q0,11 34,2'),
      aletaE: caminho('M-31,44 C-52,56 -66,84 -63,114 L-40,100 L-30,86 Z'), aletaD: caminho('M31,44 C52,56 66,84 63,114 L40,100 L30,86 Z'),
      aletaM: caixa(-4.5, 62, 9, 44, 4), sino: caminho('M-15,98 L15,98 L22,114 L-22,114 Z'),
      escotilha: caixa(9, 14, 21, 34, 4), aro: circulo(0, -26, 21), vidro: circulo(0, -26, 15.5)
    };

    /* ---- pincéis ---- */
    function pintar(path, fill, traco) { if (fill) { x.fillStyle = fill; x.fill(path); } if (traco) { x.strokeStyle = pal.tinta; x.lineWidth = traco; x.stroke(path); } }
    var giro = 0, pilha = [];
    function entra(tx, ty, ang) { x.save(); x.translate(tx, ty); x.rotate(ang); pilha.push(giro); giro += ang; }
    function sai() { x.restore(); giro = pilha.pop(); }
    function ladoSombra() { return (Math.cos(giro) * LUZ[0] + Math.sin(giro) * LUZ[1]) > 0 ? 1 : -1; }      // 1 = sombra no lado -x da peça
    function sombraRet(x0, y0, w, h) {
      x.save(); if (ladoSombra() < 0) { x.translate(2 * x0 + w, 0); x.scale(-1, 1); }
      x.fillStyle = pont.leve; x.fillRect(x0 - 2, y0 - 2, w * .5 + 2, h + 4); x.fillStyle = pont.media; x.fillRect(x0 - 2, y0 - 2, w * .3 + 2, h + 4); x.fillStyle = pont.forte; x.fillRect(x0 - 2, y0 - 2, w * .13 + 2, h + 4);
      x.restore();
    }
    function segmento(path, L, a, faixa) {
      x.fillStyle = pal.traje; x.fill(path);
      x.save(); x.clip(path); sombraRet(-a, -a, 2 * a, L + 2 * a);
      if (faixa) { x.fillStyle = pal.m; x.fillRect(-a - 3, faixa, 2 * a + 6, 6.5); x.strokeStyle = pal.tinta; x.lineWidth = 1.3; x.strokeRect(-a - 4, faixa, 2 * a + 8, 6.5); }
      x.restore();
      x.strokeStyle = pal.tinta; x.lineWidth = 2.4; x.stroke(path);
      x.lineWidth = 1.2; x.beginPath(); x.moveTo(-a * .68, 6); x.quadraticCurveTo(-a * .1, 9.5, a * .42, 5.5); x.moveTo(a * .7, L - 8); x.quadraticCurveTo(a * .15, L - 4.5, -a * .35, L - 7.5); x.stroke();
    }
    function brilho4(cx, cy, s, cor) {
      x.fillStyle = cor; x.beginPath(); x.moveTo(cx, cy - s); x.quadraticCurveTo(cx + s * .16, cy - s * .16, cx + s, cy); x.quadraticCurveTo(cx + s * .16, cy + s * .16, cx, cy + s);
      x.quadraticCurveTo(cx - s * .16, cy + s * .16, cx - s, cy); x.quadraticCurveTo(cx - s * .16, cy - s * .16, cx, cy - s); x.fill();
    }
    var base = null, baseInv = null;
    function mundo(px, py) { var d = new DOMPoint(px, py).matrixTransform(x.getTransform()); return new DOMPoint(d.x, d.y).matrixTransform(baseInv); }

    /* ---- partículas: faíscas, fagulhas do jato, confete, bafos do motor ---- */
    var parts = [];
    function soltar(px, py, vx, vy, tipo, cor, tam, vida) { if (parts.length > 260) parts.shift(); parts.push({ x: px, y: py, vx: vx, vy: vy, tipo: tipo, cor: cor, tam: tam, vida: vida, dur: vida }); }
    function particulas(dt) {
      for (var i = parts.length - 1; i >= 0; i--) {
        var q = parts[i]; q.vida -= dt; if (q.vida <= 0) { parts.splice(i, 1); continue; }
        var arr = Math.max(0, 1 - 1.6 * dt); q.vx *= arr; q.vy *= arr; q.x += q.vx * dt; q.y += q.vy * dt; var f = Math.sqrt(q.vida / q.dur);
        if (q.tipo === 1) brilho4(q.x, q.y, q.tam * f, q.cor);
        else if (q.tipo === 2) { x.globalAlpha = f; pintar(circulo(q.x, q.y, q.tam * (1.7 - f)), pal.cr2, 1.6); x.globalAlpha = 1; }
        else { x.fillStyle = q.cor; x.beginPath(); x.arc(q.x, q.y, q.tam * f, 0, TAU); x.fill(); }
      }
    }
    var riscos = []; for (var i = 0; i < 26; i++) riscos.push({ x: rand() * 900, y: rand() * 360, len: 24 + rand() * 76, v: 380 + rand() * 520, c: i % 5, w: 1.1 + rand() * 1.3 });

    /* ---- cenário: órbita, cintilas, planetas ---- */
    function cubica(a, b, c, d, u) { var v = 1 - u; return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d; }
    function cenario(t) {
      // A órbita é um arco grande com o centro embaixo da nave: passa por trás da nave e do Cosmo e desce antes do lado dos números.
      var U = uiFr * W, ox = .17 * U, oy = 420, orx = .87 * U, ory = 330, a0 = -Math.PI * .6, a1 = -Math.PI * .04;
      x.strokeStyle = pal.y; x.lineWidth = 1.3; x.beginPath(); x.ellipse(ox, oy, orx, ory, 0, a0, a1); x.stroke();
      var an = a0 + (a1 - a0) * ((t / 46) % 1), sx = ox + orx * Math.cos(an), sy = oy + ory * Math.sin(an);      // satélite andando na linha da órbita
      x.save(); x.translate(sx, sy); x.rotate(Math.atan2(ory * Math.cos(an), -orx * Math.sin(an)));
      pintar(caixa(-11, -2.6, 7, 5.2, 1), pal.p2, 1.2); pintar(caixa(4, -2.6, 7, 5.2, 1), pal.p2, 1.2); pintar(caixa(-3.6, -3.5, 7.2, 7, 1.6), pal.y, 1.4); x.restore();
      CINTILAS.forEach(function (c) { var s = c[2] * [1, .55, .8, .35][Math.floor(t * 1.6 + c[3] * 7) % 4]; brilho4(c[0] * W, c[1] * 360, s, c[4] ? pal.cr : pal.y); });
      planeta(U + .55 * (W - 23 - U), 50, 18, pal.y, t, true); planeta(U - 30, 322, 8.5, pal.m, t, false);      // o de anel mora no vão entre os sensores do PC e o relógio
    }
    function meiaOrbita(cx, cy, r, t, frente) {
      x.save(); x.translate(cx, cy); x.rotate(-.38); x.strokeStyle = pal.y; x.lineWidth = 1.4; x.beginPath(); x.ellipse(0, 0, 2.4 * r, .6 * r, 0, frente ? 0 : Math.PI, frente ? Math.PI : TAU); x.stroke();
      var a = TAU * t / 16, my = .6 * r * Math.sin(a); if ((my > 0) === frente) pintar(circulo(2.4 * r * Math.cos(a), my, r * .18), pal.cr, 1.4);
      x.restore();
    }
    function planeta(cx, cy, r, cor, t, anel) {
      var c = circulo(cx, cy, r);
      if (anel) meiaOrbita(cx, cy, r, t, false);
      x.fillStyle = cor; x.fill(c);
      x.save(); x.clip(c); x.fillStyle = pont.media; x.fillRect(cx - r, cy - r, 2 * r, 2 * r); x.fillStyle = pont.forte; x.fillRect(cx - r, cy + r * .25, 2 * r, r);
      x.fillStyle = cor; x.beginPath(); x.arc(cx + r * .36, cy - r * .36, r * .98, 0, TAU); x.fill();
      x.strokeStyle = pal.tinta; x.lineWidth = 1.1; x.globalAlpha = .5; x.beginPath(); x.arc(cx + r * .1, cy - r * 1.7, r * 1.7, 1.25, 1.9); x.stroke(); x.beginPath(); x.arc(cx - r * .2, cy - r * 1.25, r * 1.75, 1.15, 1.75); x.stroke();
      x.restore();
      x.strokeStyle = pal.tinta; x.lineWidth = 2.4; x.stroke(c);
      if (anel) meiaOrbita(cx, cy, r, t, true);
    }
    function riscosVel(p, dt) {
      if (p.vel < .03) return; var a0 = Math.min(1, p.vel * 1.2), U = uiFr * W;      // os riscos quase somem ao chegar no lado dos números
      var cores = [pal.cr, pal.y, pal.cr, pal.m, pal.p2];
      riscos.forEach(function (r) { r.x -= r.v * dt * p.vel; if (r.x < -r.len) { r.x = W + rand() * 200; r.y = rand() * 360; } x.globalAlpha = a0 * (1 - .82 * suave(U - 70, U + 20, r.x + r.len * .5)); x.strokeStyle = cores[r.c]; x.lineWidth = r.w; x.beginPath(); x.moveTo(r.x, r.y); x.lineTo(r.x + r.len * (.4 + .6 * p.vel), r.y); x.stroke(); });
      x.globalAlpha = 1;
    }

    /* ---- nave ---- */
    var nivel = .72, tBafo = 0;
    function nave(p, t, nx, ny, nr) {
      x.save(); x.translate(nx, ny); x.rotate(nr);
      pintar(F.aletaE, pal.m, 2.4); pintar(F.aletaD, pal.m, 2.4); pintar(F.sino, pal.p2, 2.4);
      x.fillStyle = pal.nave; x.fill(F.corpo);
      x.save(); x.clip(F.corpo); x.fillStyle = pal.m; x.fill(F.nariz); x.fillStyle = pal.p1; x.fill(F.saia);
      x.fillStyle = pont.leve; x.fillRect(-36, -120, 32, 226); x.fillStyle = pont.media; x.fillRect(-36, -120, 20, 226); x.fillStyle = pont.forte; x.fillRect(-36, -120, 10, 226);
      x.restore();
      x.strokeStyle = pal.tinta; x.lineWidth = 1.6; x.stroke(F.linhas); x.lineWidth = 2.6; x.stroke(F.corpo);
      pintar(F.aletaM, pal.m, 2);
      // escotilha de serviço: aberta quando o Cosmo está trabalhando
      if (p.aberta > .5 || (p.dentro > .06 && p.dentro < .85)) {      // também abre enquanto ele entra ou sai para dormir
        pintar(F.escotilha, pal.visor, 1.8);
        x.lineWidth = 1.5; x.strokeStyle = pal.m; x.beginPath(); x.moveTo(13, 20); x.bezierCurveTo(22, 22, 12, 30, 25, 33); x.stroke();
        x.strokeStyle = pal.y; x.beginPath(); x.moveTo(14, 42); x.bezierCurveTo(20, 34, 24, 44, 27, 24); x.stroke();
        x.fillStyle = pal.cr; x.beginPath(); x.arc(14, 30, 1.6, 0, TAU); x.arc(25, 40, 1.6, 0, TAU); x.fill();
      } else { pintar(F.escotilha, pal.nave, 1.6); x.strokeStyle = pal.tinta; x.lineWidth = 1.6; x.beginPath(); x.moveTo(25, 27); x.lineTo(25, 35); x.stroke(); }
      // luz e medidor de combustível = o que resta da sessão
      var pisca = Math.floor(t * 2.5) % 2 === 0, baixo = p.alerta > .5, n = baixo ? Math.min(nivel, .08) : nivel;
      pintar(circulo(-17, 28, 4.2), baixo ? (pisca ? pal.m : pal.visor) : pal.y, 1.6);
      pintar(caixa(-27, 37, 20, 7.5, 2.5), pal.visor, 1.5); x.fillStyle = baixo ? pal.m : pal.y; x.fillRect(-25.3, 38.8, 16.6 * Math.max(.06, n), 3.9);
      // janela
      pintar(F.aro, pal.cr2, 2.4); pintar(F.vidro, pal.y, 2);
      x.save(); x.clip(F.vidro); x.fillStyle = pal.cr; x.beginPath(); x.arc(5, -31, 15, 0, TAU); x.fill(); x.fillStyle = pal.y; x.beginPath(); x.arc(1, -27.5, 15, 0, TAU); x.fill(); x.restore();
      x.fillStyle = pal.tinta; for (var i = 0; i < 8; i++) { var a = i * TAU / 8 + .39; x.beginPath(); x.arc(18.3 * Math.cos(a), -26 + 18.3 * Math.sin(a), 1, 0, TAU); x.fill(); }
      pintar(circulo(34, -2, 3.6), pal.y, 1.6);
      if (baixo) { tBafo -= 1 / 30; if (tBafo <= 0) { tBafo = 1.6 + rand() * 1.6; var m = mundo(0, 118); soltar(m.x, m.y, -8 + rand() * 16, 26 + rand() * 14, 2, pal.cr2, 4 + rand() * 3, 1.5); } }
      x.restore();
    }
    function janelaAcesa(p, t, nx, ny, nr) {            // depois que a luz baixa: só a janela e os Z ficam acesos
      var a = suave(.8, 1, p.dentro); if (a < .02) return;
      x.save(); x.translate(nx, ny); x.rotate(nr); x.globalAlpha = a;
      x.save(); x.beginPath(); x.arc(0, -26, 44, 0, TAU); x.arc(0, -26, 21.5, 0, TAU, true); x.clip(); x.fillStyle = pont.luz; x.fillRect(-46, -72, 92, 92);       // halo pontilhado: ralo por fora, denso junto do aro
      x.beginPath(); x.arc(0, -26, 30, 0, TAU); x.arc(0, -26, 21.5, 0, TAU, true); x.clip(); x.fillStyle = pont.luz2; x.fillRect(-46, -72, 92, 92); x.restore();
      x.fillStyle = pal.y; x.fill(F.vidro);
      x.save(); x.clip(F.vidro);
      x.globalAlpha = a * .6; x.fillStyle = pal.cr; x.beginPath(); x.arc(7, -34, 12, 0, TAU); x.fill(); x.globalAlpha = a;
      var r = .6 * sen(t, 4.6);
      // o Cosmo deitado de lado: capacete grande com o visor largo (redondo e pequeno parecia um olho), fone magenta e cobertor
      x.save(); x.translate(-1.5, -30.5 + r); x.rotate(-.42);
      pintar(caixa(-13.6, -3, 4.4, 6.5, 1.8), pal.m, 1.3); pintar(circulo(0, 0, 11), pal.traje, 1.6);
      var v = new Path2D(); v.ellipse(1.2, .6, 8, 6.3, 0, 0, TAU); pintar(v, pal.visor, 1.3);
      x.strokeStyle = pal.cr; x.lineWidth = 1.4; x.beginPath(); x.arc(1.2, .6, 5.2, 3.5, 4.5); x.stroke();
      x.strokeStyle = pal.m; x.lineWidth = 1.2; x.beginPath(); x.arc(1.2, .6, 5.2, .5, 1.1); x.stroke();
      x.restore();
      var c = new Path2D(); c.moveTo(-18, -17 + r); c.quadraticCurveTo(-4, -23 + r * 1.6, 5, -19 + r); c.quadraticCurveTo(12, -16, 18, -17); c.lineTo(18, -8); c.lineTo(-18, -8); c.closePath(); pintar(c, pal.m, 1.5);
      x.strokeStyle = pal.tinta; x.lineWidth = 1; x.beginPath(); x.moveTo(-8, -14.5); x.quadraticCurveTo(0, -17, 8, -13); x.stroke();
      x.restore();
      x.strokeStyle = pal.tinta; x.lineWidth = 2; x.stroke(F.vidro);
      x.restore();
      for (var i = 0; i < 3; i++) {                       // z z z
        var q = (t / 4.2 + i / 3) % 1, zx = nx + 44 + 50 * q + 6 * Math.sin(q * 7 + i * 2), zy = ny - 58 - 44 * q, s = 3.2 + 5 * q;
        x.globalAlpha = a * suave(0, .12, q) * (1 - suave(.72, .9, q));
        x.beginPath(); x.moveTo(zx - s, zy - s); x.lineTo(zx + s, zy - s); x.lineTo(zx - s, zy + s); x.lineTo(zx + s, zy + s);
        x.strokeStyle = pal.tinta; x.lineWidth = s * .5 + 2.6; x.stroke(); x.strokeStyle = pal.y; x.lineWidth = s * .3 + 1; x.stroke();
      }
      x.globalAlpha = 1;
    }

    /* ---- Cosmo ---- */
    var festa = -1, ponta = null, cauda = null, caudaDir = null, cabecaM = null, maoD = null, maoE = null, antM = null, rec = {};
    function perna(hx, s, a1, a2) {
      entra(hx, 38, s * a1); segmento(F.coxa, 32, 13, 0);
      entra(0, 32, -s * a2); segmento(F.canela, 28, 11, 0);
      pintar(caixa(-12.5 - 2.5 * s, 24, 25, 17, 7), pal.luva, 2.4);
      x.strokeStyle = pal.tinta; x.lineWidth = 1.3; x.beginPath(); x.moveTo(-11 - 2.5 * s, 36); x.lineTo(11 - 2.5 * s, 36); x.stroke();
      pintar(caixa(-12, 20.5, 24, 6.5, 3), pal.cr2, 1.6);
      sai(); sai();
    }
    function chaveBoca() {      // chave de boca, do cabo (0,0) até a cabeça (0,16)
      x.strokeStyle = pal.tinta; x.lineWidth = 5.4; x.beginPath(); x.moveTo(0, 0); x.lineTo(0, 14); x.stroke(); x.strokeStyle = pal.cr2; x.lineWidth = 2.6; x.stroke();
      pintar(circulo(0, 16, 4.2), pal.cr2, 1.6);
    }
    function braco(sx, s, a1, a2, esq, p) {
      var i;
      entra(sx, -22, s * a1); segmento(F.braco, 30, 11, 9);
      entra(0, 30, -s * a2); segmento(F.ante, 26, 9.5, 0);
      if (!esq && rec.pulso > .05) {      // telinha do pulso
        pintar(caixa(-6.5, 5, 13, 10, 2.5), pal.visor, 1.5);
        x.fillStyle = Math.floor(t * 4) % 2 ? pal.y : pal.p2; x.fillRect(-4.5, 7.2, 9 * (.4 + .6 * rec.pulso), 2.2); x.fillStyle = pal.cr; x.fillRect(-4.5, 10.8, 5, 1.6);
      }
      if (esq && p.chave > .5 && !(rec.chaveSolta && rec.chaveSolta.h > .02)) { x.save(); x.translate(0, 30); chaveBoca(); x.restore(); ponta = mundo(0, 50); }
      var f = esq ? 1 + .6 * p.punho : 1;      // o punho cresce quando ele bate no vidro (vem na direção da câmera)
      x.save(); x.translate(0, 31); x.scale(f, f); x.translate(0, -31);
      pintar(circulo(8 * s, 31, 4.2), pal.luva, 2); pintar(caixa(-8.5, 22, 17, 18, 8), pal.luva, 2.4);
      if (f > 1.06) { x.strokeStyle = pal.tinta; x.lineWidth = 1.2; x.beginPath(); for (i = -1; i <= 1; i++) { x.moveTo(i * 4.2, 33); x.lineTo(i * 4.2, 38.5); } x.stroke(); }
      x.restore();
      pintar(caixa(-10.5, 19, 21, 6.5, 3), pal.cr2, 1.6);
      if (esq) maoD = mundo(0, 34); else maoE = mundo(0, 34);
      sai(); sai();
    }
    function chama(w, L, cor, traco) {
      var c = new Path2D(); c.moveTo(-w, 24); c.bezierCurveTo(-w, 24 + L * .45, -w * .25, 24 + L * .8, 0, 24 + L); c.bezierCurveTo(w * .25, 24 + L * .8, w, 24 + L * .45, w, 24); c.closePath(); pintar(c, cor, traco);
    }
    function astronauta(p, t) {
      var alfa = 1 - suave(.45, .9, p.dentro); ponta = null; cauda = null; cabecaM = null; maoD = null; maoE = null; antM = null; if (alfa < .02) return;
      x.save(); x.globalAlpha = alfa; giro = 0; pilha.length = 0;
      entra(p.x, p.y - p.salto, p.rotT); x.scale(p.esc, p.esc);
      if (p.jato > .04) {
        var q = Math.floor(t * 14) % 6, f = [1, .82, 1.1, .9, 1.04, .76][q], g = [.9, 1.08, .8, 1, .86, 1.1][q];
        chama(13, 62 * f * p.jato, pal.m, 2.2); chama(8.5, 44 * g * p.jato, pal.y, 0); chama(4.6, 24 * f * p.jato, pal.cr, 0);
        cauda = mundo(0, 70); var c2 = mundo(0, 110); caudaDir = [c2.x - cauda.x, c2.y - cauda.y];
      }
      perna(-12, 1, p.pD1, p.pD2); perna(12, -1, p.pE1, p.pE2);
      // mochila e antena (a antena verga para trás quando ele se mexe)
      var ab = lim(-arr.x * .03 - arr.r * 5, 9);
      x.strokeStyle = pal.tinta; x.lineWidth = 2; x.beginPath(); x.moveTo(-22, -42); x.quadraticCurveTo(-25, -56, -28 + ab, -66); x.stroke();
      pintar(circulo(-28.5 + ab, -68, 3.2), p.ping > .5 && Math.floor(t * 3) % 2 ? pal.m : pal.y, 1.6); antM = mundo(-28.5 + ab, -68);
      x.fillStyle = pal.mochila; x.fill(F.mochila); x.save(); x.clip(F.mochila); sombraRet(-33, -43, 66, 67); x.restore(); x.strokeStyle = pal.tinta; x.lineWidth = 2.4; x.stroke(F.mochila);
      // quadril e tronco
      x.fillStyle = pal.traje; x.fill(F.quadril); x.save(); x.clip(F.quadril); sombraRet(-23, 16, 46, 28); x.restore(); x.strokeStyle = pal.tinta; x.lineWidth = 2.4; x.stroke(F.quadril);
      x.fillStyle = pal.traje; x.fill(F.tronco); x.save(); x.clip(F.tronco); sombraRet(-28, -34, 56, 62); x.restore(); x.strokeStyle = pal.tinta; x.lineWidth = 2.4; x.stroke(F.tronco);
      x.lineWidth = 1.4; x.beginPath(); x.moveTo(-27, 19); x.quadraticCurveTo(0, 25, 27, 19); x.moveTo(-20, -20); x.quadraticCurveTo(-17, -12, -21, -4); x.moveTo(20, -20); x.quadraticCurveTo(17, -12, 21, -4); x.stroke();
      // mangueiras e caixa do peito
      [-1, 1].forEach(function (l) { x.beginPath(); x.moveTo(15 * l, -5); x.bezierCurveTo(27 * l, -3, 29 * l, -16, 25 * l, -28); x.strokeStyle = pal.tinta; x.lineWidth = 5.2; x.stroke(); x.strokeStyle = pal.cr2; x.lineWidth = 2.4; x.stroke(); });
      pintar(F.peito, pal.p1, 2);
      var baixo = p.alerta > .5, pisca = Math.floor(t * 2.5) % 2 === 0, n = baixo ? Math.min(nivel, .08) : nivel;
      x.fillStyle = pal.visor; x.fillRect(-11.5, -11.5, 23, 6); x.fillStyle = baixo ? (pisca ? pal.m : pal.visor) : pal.y; x.fillRect(-10.5, -10.5, 21 * Math.max(.08, n), 4);
      var lig = p.aberta > .5 || p.tela > .5 ? Math.floor(t * 5) % 3 : -1;      // luzes do peito correm enquanto ele trabalha
      [[-8, pal.m], [0, pal.y], [8, pal.cr]].forEach(function (b, i) { pintar(circulo(b[0], 0, 2.3), i === lig ? pal.p2 : b[1], 1.1); });
      // gola e cabeça
      var gola = new Path2D(); gola.ellipse(0, -33, 16.5, 6.5, 0, 0, TAU); pintar(gola, pal.cr2, 2);
      entra(0, -57, p.cab);
      var ox = p.ox * 6.5, oy = 1.5 + p.oy * 5.5, aceso = p.ping > .5;
      pintar(caixa(-31.5 + ox * .35, -7, 7, 14, 3), aceso ? pal.y : pal.m, 1.8); pintar(caixa(24.5 + ox * .35, -7, 7, 14, 3), aceso ? pal.y : pal.m, 1.8);
      x.fillStyle = pal.traje; x.fill(F.capacete);
      var lx = Math.cos(giro) * LUZ[0] + Math.sin(giro) * LUZ[1], ly = -Math.sin(giro) * LUZ[0] + Math.cos(giro) * LUZ[1];
      x.save(); x.clip(F.capacete); x.fillStyle = pont.media; x.fillRect(-28, -28, 56, 56); x.fillStyle = pal.traje; x.beginPath(); x.arc(lx * 9, ly * 9, 26, 0, TAU); x.fill(); x.restore();
      x.strokeStyle = pal.tinta; x.lineWidth = 2.6; x.stroke(F.capacete);
      x.save(); x.clip(F.capaceteDentro);
      var v = new Path2D(); v.ellipse(ox, oy, 19.5, 17.5, 0, 0, TAU); x.fillStyle = pal.visor; x.fill(v);
      // reflexos: meia-lua na borda de baixo e, quando o console está aberto, a telinha refletida
      x.save(); x.clip(v); x.fillStyle = pal.p1; x.fillRect(ox - 21, oy - 19, 42, 38); x.fillStyle = pal.visor; x.beginPath(); x.arc(ox + 3.5, oy - 4, 18.6, 0, TAU); x.fill();
      if (p.tela > .2) { x.globalAlpha *= Math.min(1, p.tela); pintar(caixa(ox + 3, oy - 8, 9.5, 11, 2), pal.p2, 0); x.fillStyle = pal.visor; x.fillRect(ox + 5, oy - 5.5, 5.5, 1.3); x.fillRect(ox + 5, oy - 2.8, 3.5, 1.3); x.fillRect(ox + 5, oy - .1, 4.5, 1.3); }
      x.restore();
      x.lineWidth = 1.8; x.strokeStyle = pal.m; x.beginPath(); x.arc(ox, oy, 13.2, .35, 1.2); x.stroke(); x.strokeStyle = pal.y; x.beginPath(); x.arc(ox, oy, 13.2, 1.45, 1.8); x.stroke();
      x.strokeStyle = pal.cr; x.lineWidth = 2.8; x.beginPath(); x.arc(ox, oy, 13.5, 3.55, 4.35); x.stroke(); x.fillStyle = pal.cr; x.beginPath(); x.arc(ox + 7.5, oy - 9.5, 1.9, 0, TAU); x.fill();
      x.strokeStyle = pal.tinta; x.lineWidth = 2; x.stroke(v);
      x.restore();
      cabecaM = mundo(0, 0);
      sai();
      if (p.tela > .03) teclado(p);
      braco(-27, 1, p.bD1, p.bD2, true, p); braco(27, -1, p.bE1, p.bE2, false, p);
      sai(); x.restore();
    }

    /* ---- cabo: corda de verdade (Verlet), que balança e chicoteia com o movimento dele ---- */
    var corda = null, NC = 12;
    function cabo(p, dt, ax, ay) {
      var alfa = (1 - suave(.1, .5, p.nave)) * (1 - suave(.4, .75, p.dentro)), i, n; if (alfa < .02) { corda = null; return; }
      var bx = p.x + p.esc * 40 * Math.sin(p.rotT), by = p.y - p.salto - p.esc * 40 * Math.cos(p.rotT);
      var seg = (Math.hypot(bx - ax, by - ay) + p.fio * 46 + 3) / NC;
      if (!corda) { corda = []; for (i = 0; i <= NC; i++) { n = { x: ax + (bx - ax) * i / NC, y: ay + (by - ay) * i / NC + Math.sin(Math.PI * i / NC) * 22 * p.fio }; n.px = n.x; n.py = n.y; corda.push(n); } }
      var sub = Math.max(1, Math.min(6, Math.round(dt * 60))), h = dt / sub;
      for (var s = 0; s < sub; s++) {
        for (i = 1; i < NC; i++) { n = corda[i]; var vx = (n.x - n.px) * .97, vy = (n.y - n.py) * .97; n.px = n.x; n.py = n.y; n.x += vx; n.y += vy + 30 * h * h; }
        for (var it = 0; it < 5; it++) {
          corda[0].x = ax; corda[0].y = ay; corda[NC].x = bx; corda[NC].y = by;
          for (i = 0; i < NC; i++) {
            var a = corda[i], b = corda[i + 1], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || .001; if (d <= seg) continue;      // corda só puxa, não empurra
            var f = (d - seg) / d, fa = i === 0 ? 0 : (i + 1 === NC ? 1 : .5); a.x += dx * f * fa; a.y += dy * f * fa; b.x -= dx * f * (1 - fa); b.y -= dy * f * (1 - fa);
          }
        }
      }
      x.globalAlpha = alfa; x.strokeStyle = pal.y; x.lineWidth = 1.8; x.beginPath(); x.moveTo(corda[0].x, corda[0].y);
      for (i = 1; i < NC; i++) x.quadraticCurveTo(corda[i].x, corda[i].y, (corda[i].x + corda[i + 1].x) / 2, (corda[i].y + corda[i + 1].y) / 2);
      x.lineTo(bx, by); x.stroke();
      pintar(circulo(ax, ay, 2.4), pal.cr2, 1.3); x.globalAlpha = 1;
    }
    function aneis(p, t) {
      if (p.ping < .03 || !cabecaM) return;
      for (var i = 0; i < 3; i++) { var q = (t / 1.9 + i / 3) % 1; x.globalAlpha = p.ping * (1 - q) * suave(0, .12, q); x.strokeStyle = pal.y; x.lineWidth = 1.7; x.beginPath(); x.arc(cabecaM.x, cabecaM.y, (32 + 78 * q) * p.esc, 0, TAU); x.stroke(); }
      x.globalAlpha = 1;
    }

    /* ---- console holográfico: o Cosmo programando ---- */
    function linhaCod(i) { return { ind: [0, 1, 1, 2, 2, 1, 0, 1, 2, 1, 0][i % 11], len: 16 + (i * 37 + 11) % 41 }; }
    function teclado(p) {      // bandeja de teclado que sai da caixa do peito (desenhada no corpo, antes dos braços); as teclas acendem sob os dedos
      var a = Math.min(1, p.tela), tec = Math.floor(t * 11), ga = x.globalAlpha, i, lit;
      x.save(); x.translate(0, 21); x.scale(a, .4 + .6 * a);
      pintar(caixa(-35, 0, 70, 15, 3.5), pal.p1, 2);
      for (i = 0; i < 20; i++) { lit = (i * 7 + tec * 3) % 20 === 0 || (i * 3 + tec * 5) % 20 === 1; x.fillStyle = lit ? pal.y : pal.p2; x.globalAlpha = ga * (lit ? 1 : .55); x.fillRect(-31 + (i % 10) * 6.3, 3 + Math.floor(i / 10) * 5.2, 4.6, 3.4); }
      x.restore();
    }
    function consola(p) {
      var a = Math.min(1, p.tela); if (a < .03) return;
      var cx = p.x + 88, cy = p.y - 66, w = 98, h = 66, s = .5 + .5 * facil(a), i;
      x.save(); x.globalAlpha = a;
      // feixe pontilhado do peito até a tela
      x.save(); x.beginPath(); x.moveTo(p.x + 10, p.y - 8); x.lineTo(cx - w * .5 * s, cy + h * .5 * s - 3); x.lineTo(cx + w * .5 * s, cy + h * .5 * s - 3); x.closePath(); x.clip(); x.fillStyle = pont.luz; x.fillRect(p.x - 20, cy, 220, 110); x.restore();
      // tela
      x.translate(cx, cy); x.rotate(-.05 + .012 * sen(t, 5)); x.scale(s, s);
      var q = caixa(-w / 2, -h / 2, w, h, 6); pintar(q, pal.visor, 2.6);
      x.save(); x.clip(q);
      x.fillStyle = pal.p1; x.fillRect(-w / 2, -h / 2, w, 11.5);
      [pal.m, pal.y, pal.p2].forEach(function (c, j) { x.fillStyle = c; x.beginPath(); x.arc(-w / 2 + 8.5 + j * 7, -h / 2 + 5.8, 2.1, 0, TAU); x.fill(); });
      x.strokeStyle = pal.cr2; x.lineWidth = 1.6; x.globalAlpha = a * .7; x.beginPath(); x.moveTo(-6, -h / 2 + 5.8); x.lineTo(20, -h / 2 + 5.8); x.stroke(); x.globalAlpha = a;
      // linhas de código aparecendo; quando enche, a tela rola
      var U = Math.max(0, rec.digita || 0) * 36, cur = 0, L = linhaCod(0); while (U > L.len + 9) { U -= L.len + 9; cur++; L = linhaCod(cur); }
      var prim = Math.max(0, cur - 5), cores = [pal.m, pal.p2, pal.y], x0 = 0, y0 = 0, n = 0;
      x.lineWidth = 2.7;
      for (i = prim; i <= cur; i++) {
        L = linhaCod(i); y0 = -h / 2 + 20.5 + (i - prim) * 7.7; x0 = -w / 2 + 9 + L.ind * 7; n = i < cur ? L.len : Math.min(L.len, U);
        if (n > 0) { x.strokeStyle = cores[i % 3]; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + Math.min(n, 9), y0); x.stroke(); }
        if (n > 13) { x.strokeStyle = pal.cr; x.beginPath(); x.moveTo(x0 + 13, y0); x.lineTo(x0 + Math.min(n, 34), y0); x.stroke(); }
        if (n > 38) { x.strokeStyle = pal.cr2; x.beginPath(); x.moveTo(x0 + 38, y0); x.lineTo(x0 + n, y0); x.stroke(); }
      }
      if (Math.floor(t * 3.2) % 2) { x.fillStyle = pal.y; x.fillRect(x0 + n + 3, y0 - 3.2, 3.8, 6.4); }
      x.restore();
      x.strokeStyle = pal.p2; x.lineWidth = 1.2; x.stroke(caixa(-w / 2 - 3.5, -h / 2 - 3.5, w + 7, h + 7, 8));      // moldura fina de holograma
      x.restore();
    }

    /* ---- miudezas em volta dele: chave solta, estrelinha, tontura, exclamação, selo de tarefa concluída ---- */
    function extras(p) {
      var i, g, s;
      if (rec.chaveSolta && rec.chaveSolta.h > .02 && maoD) { var h = rec.chaveSolta.h; x.save(); x.translate(maoD.x + 5 * h, maoD.y - 12 - 48 * h); x.rotate(rec.chaveSolta.ang); x.scale(1.2, 1.2); x.translate(0, -9); chaveBoca(); x.restore(); }
      if (rec.estrela) { brilho4(rec.estrela.x, rec.estrela.y, rec.estrela.s + 2.4, pal.tinta); brilho4(rec.estrela.x, rec.estrela.y, rec.estrela.s, pal.y); }
      if (p.tonto > .05 && cabecaM) {      // estrelinhas rodando em cima do capacete
        var a = p.rotT + p.cab, cx = cabecaM.x + Math.sin(a) * 42 * p.esc, cy = cabecaM.y - Math.cos(a) * 42 * p.esc;
        for (i = 0; i < 3; i++) { g = t * 2.4 + i * TAU / 3; s = (6.4 + 2 * Math.sin(g)) * p.tonto; brilho4(cx + 25 * Math.cos(g), cy + 7 * Math.sin(g), s + 1.8, pal.tinta); brilho4(cx + 25 * Math.cos(g), cy + 7 * Math.sin(g), s, i === 1 ? pal.m : pal.y); }
      }
      if (p.ping > .5 && antM) {           // exclamação em cima da antena
        s = (1 + .14 * sen(t, .7)) * p.esc * .9; x.save(); x.translate(antM.x - 4, antM.y - 21 * p.esc); x.scale(s, s);
        var b = new Path2D(); for (i = 0; i < 16; i++) { var r = i % 2 ? 8 : 13; g = i * TAU / 16; if (i) b.lineTo(r * Math.cos(g), r * Math.sin(g)); else b.moveTo(r, 0); } b.closePath(); pintar(b, pal.y, 2);
        x.strokeStyle = pal.tinta; x.lineWidth = 3; x.beginPath(); x.moveTo(0, -5.5); x.lineTo(0, 1.2); x.stroke(); x.fillStyle = pal.tinta; x.beginPath(); x.arc(0, 5.4, 1.7, 0, TAU); x.fill(); x.restore();
      }
      if (festa >= 0) {                    // selo com o "feito"
        s = festa < .22 ? 1.25 * facil(festa / .22) : 1.25 - .25 * suave(.22, .36, festa);
        x.save(); x.globalAlpha = 1 - suave(.8, 1, festa); x.translate(p.x + 62, p.y - 84 - p.salto); x.rotate(-.18); x.scale(s, s);
        pintar(circulo(0, 0, 15), pal.p2, 2.4); x.beginPath(); x.moveTo(-7, .5); x.lineTo(-2, 5.5); x.lineTo(7.5, -5); x.strokeStyle = pal.tinta; x.lineWidth = 6; x.stroke(); x.strokeStyle = pal.cr; x.lineWidth = 3.2; x.stroke(); x.restore();
      }
    }
    function raiosFesta(p) {               // raios de pôster abrindo atrás dele
      if (festa < 0) return; var r = 165 * (1 - Math.pow(1 - Math.min(1, festa * 2.4), 3));
      x.save(); x.translate(p.x, p.y - 22 - p.salto); x.rotate(festa * 1.1); x.globalAlpha = 1 - suave(.55, .95, festa);
      for (var i = 0; i < 12; i++) { x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, r, i * TAU / 12, i * TAU / 12 + TAU / 24); x.closePath(); x.fillStyle = i % 2 ? pal.y : pont.luz2; x.fill(); }
      x.restore();
    }
    var ondas = [];
    function ondasToc(dt) {                // "toc toc": ondas no vidro onde o punho bateu
      for (var i = ondas.length - 1; i >= 0; i--) {
        var o = ondas[i]; o.q += dt / .6; if (o.q >= 1) { ondas.splice(i, 1); continue; }
        var r = 12 + 58 * (1 - Math.pow(1 - o.q, 2)), a = 1 - o.q;
        x.globalAlpha = a; x.strokeStyle = pal.cr; x.lineWidth = 2.6 * a + .8; x.beginPath(); x.arc(o.x, o.y, r, 0, TAU); x.stroke();
        x.strokeStyle = pal.y; x.lineWidth = 1.6 * a + .5; x.beginPath(); x.arc(o.x, o.y, r * .58, 0, TAU); x.stroke();
        x.lineWidth = 2.2;
        for (var j = 0; j < 8; j++) { var g = j * TAU / 8 + .2; x.strokeStyle = j % 2 ? pal.m : pal.y; x.beginPath(); x.moveTo(o.x + (r + 6) * Math.cos(g), o.y + (r + 6) * Math.sin(g)); x.lineTo(o.x + (r + 6 + 12 * a) * Math.cos(g), o.y + (r + 6 + 12 * a) * Math.sin(g)); x.stroke(); }
      }
      x.globalAlpha = 1;
    }

    /* ---- a todo vapor: anéis que ficam para trás e pedras passando ---- */
    var aneisV = [], rochas = [], PEDRA = [[1, .78, .96, .7, 1, .84, .74], [.9, 1, .72, .92, .8, 1, .7], [1, .7, .9, 1, .76, .88, .95]];
    function aneisVel(dt) {
      for (var i = aneisV.length - 1; i >= 0; i--) {
        var a = aneisV[i]; a.q += dt / .75; a.x -= 250 * dt; if (a.q >= 1) { aneisV.splice(i, 1); continue; }
        x.globalAlpha = (1 - a.q) * .9; x.strokeStyle = i % 2 ? pal.y : pal.cr; x.lineWidth = 2.2 * (1 - a.q) + .6; x.beginPath(); x.ellipse(a.x, a.y, 5 + 12 * a.q, 16 + 40 * a.q, .25, 0, TAU); x.stroke();
      }
      x.globalAlpha = 1;
    }
    function pedras(p, dt) {
      if (p.vel > .5 && rochas.length < 3 && rand() < dt * .8) { var cima = rand() < .5; rochas.push({ x: W + 40, y: cima ? 14 + rand() * 80 : 268 + rand() * 78, r: 6 + rand() * 12, v: 320 + rand() * 280, a: rand() * 6, w: (rand() - .5) * 3, f: PEDRA[(rand() * 3) | 0] }); }
      for (var i = rochas.length - 1; i >= 0; i--) {
        var r = rochas[i]; r.x -= r.v * dt * Math.max(.3, p.vel); r.a += r.w * dt; if (r.x < -50) { rochas.splice(i, 1); continue; }
        var c = new Path2D(); for (var j = 0; j < 7; j++) { var a = j * TAU / 7, q = r.r * r.f[j]; if (j) c.lineTo(q * Math.cos(a), q * Math.sin(a)); else c.moveTo(q, 0); } c.closePath();
        x.save(); x.translate(r.x, r.y); x.rotate(r.a); x.fillStyle = pal.cr2; x.fill(c);
        x.save(); x.clip(c); x.fillStyle = pont.media; x.fillRect(-r.r, 0, 2 * r.r, r.r); x.fillStyle = pont.forte; x.fillRect(-r.r, r.r * .45, 2 * r.r, r.r); x.restore();
        x.strokeStyle = pal.tinta; x.lineWidth = 2; x.stroke(c); x.lineWidth = 1.1; x.beginPath(); x.arc(-r.r * .2, -r.r * .15, r.r * .22, .3, 2.6); x.stroke(); x.restore();
      }
    }

    /* ---- vida no céu: estrela cadente, cometa e, bem de vez em quando, um disco voador ---- */
    var ceu = { cad: null, tCad: 6, com: null, tCom: 38, ufo: null, tUfo: 95 };
    function eventos(p, dt) {
      var c, i;
      ceu.tCad -= dt * (p.luz < .7 ? 1.8 : 1);
      if (ceu.tCad <= 0) { ceu.tCad = 7 + rand() * 10; ceu.cad = { x: (.22 + rand() * .7) * W, y: -8 + rand() * 80, q: 0, cor: rand() < .6 ? pal.cr : pal.y }; }
      c = ceu.cad;
      if (c) {
        c.q += dt / .65; if (c.q >= 1) ceu.cad = null; else {
          var hx = c.x - 230 * c.q, hy = c.y + 100 * c.q, L = 80 * Math.sin(Math.PI * c.q);      // o risco nasce, estica e some
          x.strokeStyle = c.cor; x.lineWidth = 2.2; x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx + L * .917, hy - L * .399); x.stroke();
          x.lineWidth = 1; x.beginPath(); x.moveTo(hx + 8, hy + 3); x.lineTo(hx + 8 + L * .55, hy + 3 - L * .24); x.stroke();
          brilho4(hx, hy, 5 - 2 * c.q, c.cor);
        }
      }
      ceu.tCom -= dt;
      if (ceu.tCom <= 0 && !ceu.com && p.vel < .2) { ceu.tCom = 55 + rand() * 40; ceu.com = { q: 0, y0: 26 + rand() * 40 }; }
      c = ceu.com;
      if (c) {                             // cometa: atravessa devagar, por trás da nave
        c.q += dt / 12; if (c.q >= 1) ceu.com = null; else {
          c.x = uiFr * W + 60 - (uiFr * W + 150) * c.q; c.y = c.y0 + 70 * c.q * c.q;
          x.save(); x.translate(c.x, c.y); x.rotate(-.2 - .25 * c.q);                              // +x = para onde a cauda aponta
          var cau = new Path2D(); cau.moveTo(0, -5.5); cau.quadraticCurveTo(40, -7, 84, -1); cau.quadraticCurveTo(40, 5, 0, 5.5); cau.closePath();
          x.save(); x.clip(cau); x.fillStyle = pont.luz2; x.fillRect(0, -9, 90, 18); x.restore();
          x.lineWidth = 1.5; x.strokeStyle = pal.y; x.beginPath(); x.moveTo(4, -5.5); x.quadraticCurveTo(34, -8, 62, -4); x.stroke();
          x.strokeStyle = pal.m; x.beginPath(); x.moveTo(4, 5.5); x.quadraticCurveTo(30, 6, 48, 3); x.stroke();
          var cab = circulo(0, 0, 6.2); pintar(cab, pal.cr, 0); x.save(); x.clip(cab); x.fillStyle = pont.media; x.fillRect(-7, 0, 14, 7); x.restore(); pintar(cab, null, 2);
          x.restore();
        }
      }
      ceu.tUfo -= dt;
      if (ceu.tUfo <= 0 && !ceu.ufo && p.vel < .2 && p.luz > .7) { ceu.tUfo = 130 + rand() * 90; ceu.ufo = { q: 0 }; }
      c = ceu.ufo;
      if (c) {                             // disco voador: chega, espia um pouco e some num zás
        c.q += dt / 13; if (c.q >= 1) ceu.ufo = null; else {
          var e1 = facil(Math.min(1, c.q / .4)), e2 = Math.pow(Math.max(0, (c.q - .72) / .28), 2), us = 1 - .7 * e2;
          x.save(); x.translate(-40 + (uiFr * W * .62 + 40) * e1 + 520 * e2, 44 + 6 * sen(t, 1.7) - 150 * e2); x.rotate(.1 * sen(t, 2.3) - .5 * e2); x.scale(us, us);
          var dom = new Path2D(); dom.arc(0, -2, 7.5, Math.PI, 0); dom.closePath(); pintar(dom, pal.p2, 1.6);
          var dis = new Path2D(); dis.ellipse(0, 0, 17, 5.2, 0, 0, TAU); pintar(dis, pal.cr2, 2);
          for (i = -1; i <= 1; i++) pintar(circulo(i * 8.5, 1.2, 1.7), (Math.floor(t * 4) + i + 3) % 3 === 0 ? pal.y : pal.m, 1);
          x.restore();
        }
      }
    }

    /* ---- quadro ---- */
    var estado = op.estado && POSES[op.estado] ? op.estado : 'ocioso', atual = POSES[estado](0, 0, {}), pausado = false, raf = 0, ultimo = 0, t = 0, tE = 0, tFluxo = 30, desX = 0, fpsN = 0, fpsT = 0, pula = 0;
    var vel = { x: 0, y: 0, rot: 0, esc: 0 }, arr = { x: 0, y: 0, r: 0 }, des = {}, MOLA = { x: [42, 9.5], y: [42, 9.5], rot: [50, 10.5], esc: [70, 12] };      // mola: [rigidez, freio]
    var acorda = 0, giroAnt = 0, bateAnt = false, tocAnt = 0, anelAnt = 0, estAnt = false, suspAnt = 0, tremor = 0;
    function lim(v, m) { return v < -m ? -m : v > m ? m : v; }
    function medir() {
      var w = alvo.clientWidth || 2, h = alvo.clientHeight || 1; if (w === larg && h === alt) return; larg = w; alt = h;
      cD.width = Math.round(w * dpr); cD.height = Math.round(h * dpr); if (fundo) fundo.tamanho(cD.width, cD.height); else { cF.width = 2; cF.height = 2; }
      k = Math.min(cD.height / 360, cD.width / 470); W = cD.width / k;      // em pé (ou janela estreita) a cena encolhe para caber na largura
    }
    function passo(dt) {
      t += dt; tE += dt; medir();
      rec = { cometa: ceu.com && ceu.com.x !== undefined ? ceu.com : null };
      var alvoP = POSES[estado](t, tE, rec), n, i;
      if (acorda > 0) { mist(alvoP, ESTICA, sino(1 - acorda / 1.7)); acorda -= dt; }      // saiu da nave: espreguiça antes de qualquer coisa
      if (festa >= 0) { festa += dt / 2.2; if (festa >= 1) festa = -1; else { alvoP.bD1 = alvoP.bE1 = 2.6; alvoP.bD2 = alvoP.bE2 = .2; alvoP.pD1 = alvoP.pE1 = .5; alvoP.pD2 = alvoP.pE2 = .9; } }
      for (n in alvoP) {
        if (MOLA[n]) { vel[n] += ((alvoP[n] - atual[n]) * MOLA[n][0] - vel[n] * MOLA[n][1]) * dt; atual[n] += vel[n] * dt; }      // corpo: mola, passa um pouco do ponto e assenta
        else atual[n] += (alvoP[n] - atual[n]) * (1 - Math.exp(-dt * (TAXA[n] || 6.5)));
      }
      // arrasto: braços, pernas, cabeça e antena atrasam em relação ao corpo
      var g = rec.giro || 0, vg = Math.abs(g - giroAnt) < 1 ? (g - giroAnt) / dt : 0, kf = 1 - Math.exp(-dt * 5.5); giroAnt = g;
      arr.x += (vel.x - arr.x) * kf; arr.y += (vel.y - arr.y) * kf; arr.r += (vel.rot + vg - arr.r) * kf;
      var p = des; for (n in atual) p[n] = atual[n];
      var fx = lim(arr.x * .0035, .5), fy = lim(arr.y * .0035, .5), fr = lim(arr.r * .2, .55);
      p.bD1 += fx + fy - fr; p.bE1 += -fx + fy + fr; p.pD1 += .6 * fx + .5 * fy - .6 * fr; p.pE1 += -.6 * fx + .5 * fy + .6 * fr; p.cab += -.45 * fr - .35 * fx;
      if (p.jato > .5) { p.x += 1.2 * sen(t, .11); p.y += sen(t, .13, .3); }               // trepidação do jato
      p.salto = festa >= 0 ? Math.sin(Math.PI * festa) * 26 : 0; p.rotT = p.rot + g + (festa >= 0 ? -TAU * facil(festa) : 0);
      tFluxo += dt * p.fluxo; desX += dt * p.vel * .22;
      if (uiFr !== uiAlvo) { uiFr += (uiAlvo - uiFr) * (1 - Math.exp(-dt * 7)); if (Math.abs(uiAlvo - uiFr) < .002) uiFr = uiAlvo; }      // a nebulosa desliza até o lugar novo
      if (fundo) fundo.desenhar({ t: tFluxo, tReal: t, des: desX, vel: p.vel, forca: pal.forca, luz: p.luz, ui: uiFr, px: dpr, cores: palGL });
      if (soEm >= 0 && t >= soEm) soFundo = true;
      if (soFundo) { if (!limpoD) { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cD.width, cD.height); limpoD = true; } return; }      // a página do Cosmo saiu da tela: não gasta desenho com ele
      limpoD = false;
      // primeiro plano
      x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cD.width, cD.height);
      if (!fundo || !fundo.ok()) { x.fillStyle = pal.fundo; x.fillRect(0, 0, cD.width, cD.height); }
      tremor *= Math.exp(-dt * 9);
      var z = 1 + .32 * p.zoom, cx = 118, cy = 150, tx = tremor * 2.4 * sen(t, .07), ty = tremor * 1.8 * sen(t, .055, .3);
      x.setTransform(k * z, 0, 0, k * z, k * (cx - cx * z + tx), k * (cy - cy * z + ty)); base = x.getTransform(); baseInv = base.inverse();
      x.lineJoin = x.lineCap = 'round';
      var nx = 108 - 330 * p.nave, ny = 176 + 3 * sen(t, 7), nr = .2 + .018 * sen(t, 9) + .03 * p.dentro * sen(t, 6);
      var ax = nx + 34 * Math.cos(nr) + 2 * Math.sin(nr), ay = ny + 34 * Math.sin(nr) - 2 * Math.cos(nr);
      x.setTransform(k, 0, 0, k, k * tx, k * ty); cenario(t); eventos(p, dt);      // o que está longe (órbita, planetas, cometas) não acompanha o zoom na nave, como a nebulosa
      x.setTransform(base); riscosVel(p, dt); pedras(p, dt); aneisVel(dt); raiosFesta(p);
      nave(p, t, nx, ny, nr); cabo(p, dt, ax, ay); consola(p); astronauta(p, t); aneis(p, t); extras(p);
      // faíscas da catraca, fagulhas e anéis do jato, toc toc, estouro da estrelinha, suspiro
      var cs = [pal.y, pal.cr, pal.y, pal.m];
      if (rec.bate && !bateAnt && ponta) for (i = 0; i < 7; i++) soltar(ponta.x, ponta.y, 20 + rand() * 170, -120 + rand() * 190, rand() < .55 ? 1 : 0, cs[(rand() * 4) | 0], rand() < .5 ? 2 + rand() * 1.6 : 4 + rand() * 4.5, .3 + rand() * .45);
      bateAnt = !!rec.bate;
      if (cauda && p.jato > .3) { var d = Math.hypot(caudaDir[0], caudaDir[1]) || 1, cj = [pal.m, pal.y, pal.cr];
        for (var j = 0; j < 2; j++) soltar(cauda.x, cauda.y, caudaDir[0] / d * (180 + rand() * 200) + (rand() - .5) * 90, caudaDir[1] / d * (180 + rand() * 200) + (rand() - .5) * 90, 0, cj[(rand() * 3) | 0], 1.4 + rand() * 2.2, .3 + rand() * .35); }
      if (rec.anel && rec.anel !== anelAnt && p.jato > .5) aneisV.push({ x: p.x - 50, y: p.y + 22, q: 0 });
      anelAnt = rec.anel || 0;
      if (rec.toc && rec.toc !== tocAnt && maoD) { ondas.push({ x: maoD.x, y: maoD.y, q: 0 }); tremor = 1; }
      tocAnt = rec.toc || 0;
      if (rec.estouro && !estAnt) for (i = 0; i < 16; i++) { var ae = rand() * TAU, ve = 40 + rand() * 150; soltar(rec.estouro.x, rec.estouro.y, Math.cos(ae) * ve, Math.sin(ae) * ve, i % 3 ? 1 : 0, cs[i % 4], i % 3 ? 3 + rand() * 4 : 1.5 + rand() * 1.5, .5 + rand() * .6); }
      estAnt = !!rec.estouro;
      if (rec.suspiro && rec.suspiro !== suspAnt && cabecaM) soltar(cabecaM.x + 22, cabecaM.y + 14, 16, 9, 2, pal.cr2, 4.5, 1.8);
      suspAnt = rec.suspiro || 0;
      particulas(dt); ondasToc(dt);
      if (p.luz < .98) { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-atop'; x.globalAlpha = Math.min(1, (1 - p.luz) * .84); x.fillStyle = pal.p1; x.fillRect(0, 0, cD.width, cD.height); x.restore(); }   // noite: só o que já está desenhado puxa para o roxo (o fundo escurece no shader)
      if (p.dentro > .5) janelaAcesa(p, t, nx, ny, nr);
    }
    function quadro(ms) {
      raf = requestAnimationFrame(quadro);
      if (pausado) return;
      var limite = estado === 'dormindo' && festa < 0 ? 1000 / 20 : 1000 / 30;
      if (ms - ultimo < limite - 3) return;
      var dt = Math.min(.1, (ms - ultimo) / 1000 || .033); ultimo = ms;
      passo(dt);
      fpsN++; if (ms - fpsT > 1000) { if (pula) pula--; else if (op.aoMedir) op.aoMedir(Math.round(fpsN * 1000 / (ms - fpsT))); fpsN = 0; fpsT = ms; }
    }

    paleta(temPaleta(op.paleta) ? op.paleta : 'houston');      // paleta C, a padrão
    raf = requestAnimationFrame(quadro);
    return {
      definir: function (nome) { if (POSES[nome] && nome !== estado) { if (estado === 'dormindo') acorda = 1.7; estado = nome; tE = 0; } },
      comemorar: function () {
        festa = 0; var cs = [pal.y, pal.m, pal.cr, pal.p2], cx = atual.x, cy = atual.y - 20;
        for (var i = 0; i < 70; i++) { var a = rand() * TAU, e = 70 + rand() * 230; soltar(cx, cy, Math.cos(a) * e, Math.sin(a) * e - 30, i % 3 ? 1 : 0, cs[i % 4], i % 3 ? 3.5 + rand() * 5 : 1.6 + rand() * 2, 1 + rand() * 1.2); }
      },
      nivel: function (v) { nivel = typeof v === 'number' ? Math.min(1, Math.max(0, v)) : .72; },
      pausar: function (sim) { pausado = !!sim; },
      largura: function (Wpx, uiX) { larg = 0; if (Wpx && typeof uiX === 'number') { uiBase = Math.min(.9, Math.max(.3, uiX / Wpx)); if (soEm < 0) uiFr = uiAlvo = uiBase; } },
      // aba(fr): o painel foi para uma aba; a nebulosa vai para a fração fr da largura e, meio segundo depois (a página já deslizou), o Cosmo deixa de ser desenhado. aba(null) volta ao normal.
      aba: function (fr) {
        if (typeof fr === 'number') { if (soEm < 0) { soFundo = false; soEm = t + .5; } uiAlvo = Math.min(.9, Math.max(.05, fr)); }
        else { uiAlvo = uiBase; soEm = -1; soFundo = false; }
      },
      paleta: paleta,
      avancar: function (seg) { for (var i = 0, n = Math.round((seg || 1) * 30); i < n; i++) passo(1 / 30); fpsN = 0; fpsT = 0; pula = 2; },    // para testes: adianta a cena
      destruir: function () { cancelAnimationFrame(raf); if (cF.parentNode) cF.parentNode.removeChild(cF); if (cD.parentNode) cD.parentNode.removeChild(cD); }
    };
  }

  window.CosmoPoster = { criar: criar, ESTADOS: ESTADOS, PALETAS: PALETAS };
})();
