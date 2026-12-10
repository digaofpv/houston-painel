'use strict';
// Resolve: troca o espaço de trabalho do DaVinci Resolve (Video Clean Feed, Dual Screen e Full Screen
// Timeline) pelo menu Workspace. Quem mexe no menu é um helper pequeno (resolve-menu.exe), pela
// automação de interface do Windows: nenhuma tecla é enviada, então não depende de onde está o foco
// do teclado, e o helper lê o estado de verdade antes e depois de cada troca.
// A lista de comandos é fechada aqui e de novo no helper. Quem chama: o controle do PC e as teclas do Deck (deck.js).
// O marcador também vai pelo menu (Mark > Add Marker > cor), porque é o único caminho que funciona com a timeline tocando.
// Proxy, Render Cache e resolução de reprodução (menu Playback) também são trocados pelo menu, pelo mesmo motivo; quem lê o que
// está escolhido é a API de scripts (o "estado" do resolve-api.lua), sem abrir menu.
//
// Páginas, salvar, cópia da timeline, quadro, render e layouts vão por outro caminho, a API de scripts do Resolve: um script pequeno
// (resolve-api.lua) rodado pelo fuscript.exe que vem com o próprio Resolve. Também é uma lista fechada, aqui e no script.
// Não mexe em menu nem em foco. Com o Resolve fechado o fuscript leva uns 8 s para desistir: quem chama (deck.js) confere
// antes se ele está aberto.
// Prova de vida (medido no Resolve 21.1.1): com a timeline tocando, toda chamada da API fica esperando a reprodução parar.
// O script escreve uma linha assim que a primeira leitura volta; sem ela em PROVA ms a chamada é encerrada (nada foi pedido
// ainda) e a resposta diz que o Resolve está tocando ou ocupado.
// Render (medido em 09/12/2026): durante um render a API responde, mas o menu não: o submenu do Workspace não abre e o marcador não
// entra. Por isso um comando do menu que falha com o Resolve aberto faz uma pergunta curta à API; se ele estiver renderizando, a
// resposta passa a dizer isso (motivo "rendendo").
const fs = require('fs');
const path = require('path');
const { log, pastaValida } = require('./config');
const { rodarHelper, rodarComProva } = require('./helper');

const EXE = path.join(__dirname, 'resolve-menu.exe');
const ALVOS = ['cleanfeed', 'dual', 'timeline'];
const VALORES = ['on', 'off'];
// cor do marcador → nome do item no menu do Resolve (em inglês). As mesmas oito estão na lista do helper.
const CORES = { blue: 'Blue', cyan: 'Cyan', green: 'Green', yellow: 'Yellow', red: 'Red', pink: 'Pink', purple: 'Purple', fuchsia: 'Fuchsia' };
const PRAZO = 30000;                 // o helper desiste sozinho em 25 s; isto é só a rede de segurança
const PRAZO_MARCA = 12000;           // marcador: 0,2 s parado, 0,8 s tocando; passa disso se o menu não abrir
// Escolhas do menu Playback (as mesmas do helper). Os dois primeiros valores de cada grupo são os do "alternar".
const OPCOES = { proxy: ['proxies', 'originais', 'off'], cache: ['none', 'smart', 'user'], res: ['full', 'half', 'quarter'] };
const PRAZO_OPCAO = 20000;           // medido: 0,9 s parado, 2,3 s tocando; passa disso se o menu não abrir
// O fuscript fica na pasta do Resolve, a mesma que o abrir-app.exe usa para abrir o programa.
const FUSCRIPT = 'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\fuscript.exe';
const SCRIPT = path.join(__dirname, 'resolve-api.lua');
const PAGINAS = ['media', 'photo', 'cut', 'edit', 'fusion', 'color', 'fairlight', 'deliver'];
const COPIAS = ['seguranca', 'versao'];
const FORMATOS = ['png', 'jpg'];
const COMANDOS_API = ['estado', 'pagina', 'salvar', 'copia', 'render', 'render-parar', 'layouts'];      // quadro e layout têm método próprio, por causa da pasta e do nome
const ALVOS_API = { pagina: PAGINAS, copia: COPIAS, estado: ['', 'fila'] };      // o que cada comando aceita depois dele; os outros, nada
const SO_LEITURA = ['estado', 'layouts'];
const A_RENDERIZAR = ['Ready', 'Cancelled'];      // estados da fila que o "render" manda (pronto e parado), como no script
const MAX_LAYOUT = 60;               // tamanho do nome de um layout, em bytes (o mesmo limite do script)
const RENDENDO = 'O Resolve está renderizando.';
const PRAZO_API = 10000;             // o comum é menos de 1 s; passa disso com uma janela aberta no Resolve ou com ele fechando
const PRAZO_COPIA = 30000;           // duplicar uma timeline longa demora mais do que trocar de página
const PROVA = 2500;                  // sem sinal de vida do script neste tempo, o Resolve está tocando ou ocupado
const OCUPADO = 'O Resolve está tocando ou ocupado: pare e tente de novo.';
const FORA = 'Comando fora da lista.';

function tem(obj, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k); }
function espera(ms) { return new Promise(r => setTimeout(r, ms)); }
// Nome de um layout salvo do Resolve, como vem do controle do PC: uma linha de texto, de até MAX_LAYOUT bytes. Devolve '' se não serve.
// Os espaços de dentro ficam como estão: o nome tem de ser igual ao que está no Resolve.
function nomeLayout(v) {
  if (typeof v !== 'string') return '';
  const n = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return n && Buffer.byteLength(n, 'utf8') <= MAX_LAYOUT ? n : '';
}

class Resolve {
  // opc.exe e opc.antes existem para o teste automático trocar o helper por um de mentira.
  constructor(opc) {
    opc = opc || {};
    this.exe = opc.exe || EXE;
    this.antes = opc.antes || [];
    this.ocupado = false;
    this.ultimo = null;              // { quando, comando, resposta }: o que o controle mostra sem chamar o helper
    // API de scripts. opc.fuscript, opc.script, opc.antesApi, opc.prazoApi, opc.prazoCopia e opc.prova existem para o teste automático.
    this.fuscript = opc.fuscript || FUSCRIPT;
    this.script = opc.script || SCRIPT;
    this.antesApi = opc.antesApi || null;
    this.prazoApi = opc.prazoApi || PRAZO_API;
    this.prazoCopia = opc.prazoCopia || PRAZO_COPIA;
    this.prova = opc.prova || PROVA;
    this.filaApi = Promise.resolve();      // as chamadas da API andam em fila, uma atrás da outra
    this.carimboBase = ''; this.carimboN = 0;
  }

  motivo() { return fs.existsSync(this.exe) ? '' : 'Helper do Resolve não compilado. Rode: node instalar.js --bandeja'; }
  disponivel() { return !this.motivo(); }
  // Não chama o helper: ler o estado abre o menu do Resolve por um instante, então só sob pedido.
  resumo() { return { disponivel: this.disponivel(), motivo: this.motivo(), ocupado: this.ocupado, ultimo: this.ultimo }; }

  rodar(args, prazo) {
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    if (this.ocupado) return Promise.resolve({ ok: false, erro: 'Outro comando do Resolve ainda está em andamento.' });
    this.ocupado = true;
    return rodarHelper(this.exe, this.antes.concat(args), prazo || PRAZO, { prazo: 'O Resolve não respondeu a tempo.', nada: 'O helper do Resolve não respondeu.' }).then(r => this.seRenderiza(r)).then(r => {
      this.ocupado = false;
      this.ultimo = { quando: Date.now(), comando: args.filter(a => a[0] !== '-').join(' '), resposta: r };
      return r;
    });
  }

  // Comando do menu que falhou com o Resolve aberto: se ele estiver renderizando, o motivo é esse. É uma leitura só, e só na falha.
  async seRenderiza(r) {
    if (!r || r.ok || r.aberto !== true || !this.temApi()) return r;
    const e = await this.chamar(['estado'], true, this.prazoApi, 'estado');
    return e && e.ok && e.rend === true ? Object.assign({}, r, { erro: RENDENDO, motivo: 'rendendo' }) : r;
  }

  motivoApi() {
    if (!fs.existsSync(this.fuscript)) return 'Não achei o programa de scripts do Resolve (fuscript.exe).';
    if (!this.antesApi && !fs.existsSync(this.script)) return 'Falta o arquivo resolve-api.lua na pasta do agente.';
    return '';
  }
  temApi() { return !this.motivoApi(); }

  // Uma chamada ao script. pedido = os argumentos, já conferidos por quem chama; le = só leitura (pode correr junto com um
  // comando do menu); nome = como a chamada aparece no registro (o pedido do quadro leva a pasta, que não vai para o log).
  chamar(pedido, le, prazo, nome) {
    if (!this.temApi()) return Promise.resolve({ ok: false, erro: this.motivoApi() });
    if (!le && this.ocupado) return Promise.resolve({ ok: false, erro: 'Outro comando do Resolve ainda está em andamento.' });
    if (!le) this.ocupado = true;
    const args = this.antesApi ? this.antesApi.concat(pedido) : ['-l', 'lua', this.script].concat(pedido);
    const textos = { prova: OCUPADO, prazo: 'O Resolve não respondeu a tempo: veja se há uma janela aberta nele.', nada: 'O Resolve não respondeu.' };
    const rodar = () => rodarComProva(this.fuscript, args, { prova: Math.min(this.prova, prazo), prazo }, textos);
    const p = this.filaApi.then(rodar, rodar).then(r => {
      if (le) return r;
      this.ocupado = false;
      this.ultimo = { quando: Date.now(), comando: nome, resposta: r };
      log('resolve: ' + nome + ' -> ' + (r.ok ? 'ok' : 'falhou: ' + (r.erro || '?')));
      return r;
    });
    this.filaApi = p.then(() => {}, () => {});
    return p;
  }

  // Pela API de scripts: 'estado' (só lê; com 'fila' traz também a fila de render), 'pagina' <nome>, 'salvar', 'copia' <seguranca|versao>,
  // 'render' (o que está pronto ou parado na fila), 'render-parar' e 'layouts' (só lê os nomes).
  // As chamadas esperam a anterior terminar; tirando as de leitura, contam como comando em andamento, como os do menu.
  api(cmd, alvo) {
    cmd = typeof cmd === 'string' ? cmd : ''; alvo = alvo === undefined ? '' : alvo;
    const lista = tem(ALVOS_API, cmd) ? ALVOS_API[cmd] : [''];
    if (COMANDOS_API.indexOf(cmd) < 0 || typeof alvo !== 'string' || lista.indexOf(alvo) < 0) return Promise.resolve({ ok: false, erro: FORA });
    const pedido = alvo ? [cmd, alvo] : [cmd];
    return this.chamar(pedido, SO_LEITURA.indexOf(cmd) >= 0, cmd === 'copia' ? this.prazoCopia : this.prazoApi, pedido.join(' '));
  }

  // Carrega um layout salvo do Resolve pelo nome (vai em hexadecimal, como a pasta do quadro). O script só carrega se o nome
  // existir, igual, na lista de layouts do Resolve.
  layout(nome) {
    const n = nomeLayout(nome);
    if (!n) return Promise.resolve({ ok: false, erro: 'A tecla está sem o nome do layout: acerte no controle do PC.' });
    return this.chamar(['layout', Buffer.from(n, 'utf8').toString('hex')], false, this.prazoApi, 'layout');
  }

  // Carimbo do nome do quadro: data e hora até o segundo e, se sair mais de um no mesmo segundo, um número. Nunca repete,
  // que é o que garante que um quadro não grava por cima de outro (o Resolve não pergunta).
  carimbo() {
    const d = new Date(), z = n => String(n).padStart(2, '0');
    const base = '' + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds());
    if (base === this.carimboBase) this.carimboN++; else { this.carimboBase = base; this.carimboN = 1; }
    return this.carimboN > 1 ? base + '-' + Math.min(this.carimboN, 99) : base;
  }

  // Exporta o quadro do visor para a pasta (png ou jpg). A pasta é conferida e criada aqui; o nome do arquivo é o script que
  // monta (projeto, timeline, timecode e o carimbo). Só diz que deu certo depois de ver o arquivo no disco.
  async quadro(fmt, pasta) {
    if (FORMATOS.indexOf(fmt) < 0) return { ok: false, erro: FORA };
    const p = pastaValida(pasta);
    if (!p) return { ok: false, erro: 'A pasta dos quadros não é um caminho válido: acerte no controle do PC.' };
    if (!this.temApi()) return { ok: false, erro: this.motivoApi() };
    if (this.ocupado) return { ok: false, erro: 'Outro comando do Resolve ainda está em andamento.' };
    try { fs.mkdirSync(p, { recursive: true }); }
    catch (e) { log('resolve: não consegui criar a pasta dos quadros', e && e.message || String(e)); return { ok: false, erro: 'Não consegui criar a pasta dos quadros: confira no controle do PC.' }; }
    const r = await this.chamar(['quadro', fmt, Buffer.from(p, 'utf8').toString('hex'), this.carimbo()], false, this.prazoApi, 'quadro ' + fmt);
    if (!r.ok) return r;
    // o nome vem do script: só serve se for um nome simples (sem pasta) com a extensão pedida
    const nome = typeof r.arquivo === 'string' ? r.arquivo : '';
    let tam = 0;
    if (nome && !/[\\/:*?"<>|\x00-\x1f]/.test(nome) && nome.toLowerCase().endsWith('.' + fmt)) {
      for (let k = 0; k < 6 && !tam; k++) {
        if (k) await espera(150);
        try { tam = fs.statSync(path.join(p, nome)).size; } catch (e) { tam = 0; }
      }
    }
    if (!tam) {
      log('resolve: quadro ' + fmt + ' sem arquivo no disco');
      return Object.assign({}, r, { ok: false, erro: 'O Resolve disse que exportou, mas o arquivo não apareceu na pasta dos quadros.' });
    }
    return Object.assign({}, r, { bytes: tam });
  }

  // Só lê. Devolve o foco à janela que estava na frente.
  estado() { return this.rodar(['estado', '--voltar']); }

  // Troca um modo. O Resolve fica na frente, que é o que uma tecla do Deck quer.
  definir(alvo, valor) {
    alvo = String(alvo || ''); valor = String(valor || '');
    if (ALVOS.indexOf(alvo) < 0 || VALORES.indexOf(valor) < 0) return Promise.resolve({ ok: false, erro: FORA });
    return this.rodar(['definir', alvo, valor]).then(r => {
      log('resolve: ' + alvo + ' ' + valor + ' -> ' + (r.ok ? 'ok' + (r.aberto === false ? ' (Resolve fechado)' : ' [' + (r.mudou || []).join(', ') + ']') : 'falhou: ' + (r.erro || '?')));
      return r;
    });
  }

  // Lê o estado e inverte um modo, numa passada só do helper: é o que uma tecla do Deck faz.
  alternar(alvo) {
    alvo = String(alvo || '');
    if (ALVOS.indexOf(alvo) < 0) return Promise.resolve({ ok: false, erro: FORA });
    return this.rodar(['alternar', alvo]).then(r => {
      log('resolve: alternar ' + alvo + ' -> ' + (r.ok ? 'ok [' + (r.mudou || []).join(', ') + ']' : 'falhou: ' + (r.erro || '?')));
      return r;
    });
  }

  // Escolhe um item de Playback > Proxy Handling, Render Cache ou Timeline Playback Resolution; "alternar" troca entre os dois de
  // uso comum (proxies ↔ originais, none ↔ smart, full ↔ half). O helper lê antes, só aciona se for preciso e confere depois.
  // O Resolve vem para a frente e fica. Funciona com a timeline tocando.
  opcao(grupo, valor) {
    if (!tem(OPCOES, grupo) || (valor !== 'alternar' && OPCOES[grupo].indexOf(valor) < 0)) return Promise.resolve({ ok: false, erro: FORA });
    return this.rodar(['opcao', grupo, valor], PRAZO_OPCAO).then(r => {
      log('resolve: ' + grupo + ' ' + valor + ' -> ' + (r.ok ? 'ok [' + (r.valor || '?') + (r.mudou ? '' : ', já estava') + ']' + (typeof r.ms === 'number' ? ' (' + r.ms + ' ms)' : '') : 'falhou: ' + (r.erro || '?')));
      return r;
    });
  }

  // Marcador da cor pedida no ponto atual, pelo menu Mark > Add Marker (o mesmo que a tecla M faz). O Resolve vem para a
  // frente e fica: atrás de outra janela o item do menu não cria o marcador. Funciona com a timeline tocando.
  marcar(cor) {
    if (!tem(CORES, cor)) return Promise.resolve({ ok: false, erro: FORA });
    return this.rodar(['marcar', CORES[cor]], PRAZO_MARCA).then(r => {
      log('resolve: marcar ' + cor + ' -> ' + (r.ok ? 'ok' + (typeof r.ms === 'number' ? ' (' + r.ms + ' ms)' : '') : 'falhou: ' + (r.erro || '?')));
      return r;
    });
  }
}

module.exports = { Resolve, ALVOS, VALORES, PAGINAS, CORES, COPIAS, FORMATOS, OPCOES, OCUPADO, RENDENDO, A_RENDERIZAR, MAX_LAYOUT, nomeLayout };
