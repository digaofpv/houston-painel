'use strict';
// Caminhos, configuração legível em dados/config.json e utilitários de arquivo.
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const DADOS = process.env.PAINEL_S10_DADOS || path.join(RAIZ, 'dados');   // a variável serve só para os testes
const PAINEL = process.env.PAINEL_S10_PAINEL || path.join(RAIZ, 'painel');   // idem: para testar uma cópia do painel antes de gravar no de verdade
const MASCOTE = path.join(RAIZ, 'mascote');
// Só existe na versão instalada pelo pacote de compartilhar (empacotar.js): { "conta": false, "nomeInicio": "Houston" }.
// conta false = sem o login da conta da Anthropic (o uso fica pela estimativa dos logs locais).
const PACOTE = (function () { try { return JSON.parse(fs.readFileSync(path.join(RAIZ, 'pacote.json'), 'utf8')) || {}; } catch (e) { return {}; } })();
const ESTADOS = ['ocioso', 'trabalhando', 'intenso', 'aguardando', 'cansado', 'dormindo'];
// Temas do painel (id → nome que aparece no controle). Hoje um tema é uma paleta da cena do Cosmo:
// cada id daqui tem a sua em PALETAS, no painel\cosmo-poster.js (o teste confere). Um tema novo é uma linha aqui e a paleta lá;
// se um dia ele trouxer mais do que cores (cena, mascote, números), o painel já recebe o id e marca data-tema no <html>.
const TEMAS = { poster: 'Pôster', noite: 'Meia-noite', houston: 'Cores do painel' };
function temTema(id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TEMAS, id); }
// Visual das abas Uso e Mixer (id → nome que aparece no controle). Cada id tem o seu bloco [data-abas=id] no painel\painel.css
// e está na lista ABAS do painel\painel.js (o teste confere os dois). No Pôster e no Console as cores vêm do tema; o Limpo usa as cores fixas do painel.
const ABAS = { poster: 'Pôster', console: 'Console', limpo: 'Limpo' };
function temAbas(id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(ABAS, id); }
// Como uma pasta do Deck abre no painel (id → nome que aparece no controle). Cada id está na lista PASTAS do painel\painel.js (o teste confere):
// pagina = a pasta toma a página do Deck; popup = abre por cima do Deck escurecido; gaveta = a primeira fileira do Deck fica e a pasta abre embaixo
// (só cabem 2 grupos: pasta com 3 grupos abre como página).
const PASTAS = { pagina: 'Página', popup: 'Popup', gaveta: 'Gaveta' };
function temPastas(id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(PASTAS, id); }

// Pasta escolhida no controle do PC (hoje, a dos quadros que as teclas do Deck exportam do Resolve): caminho completo de uma pasta num
// disco deste PC ("F:\Pasta\Sub"). Nada de rede (\\servidor), de ".." nem de caractere que o Windows não aceita em nome; curto o bastante
// para o nome do arquivo ainda caber. Devolve o caminho limpo, ou '' se não serve. Não confere se a pasta existe: quem usa cria.
const RESERVADOS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
function pastaValida(p) {
  if (typeof p !== 'string') return '';
  p = p.trim().replace(/^"(.*)"$/, '$1').trim().replace(/\//g, '\\').replace(/\\+$/, '');      // quem cola do Explorer costuma trazer aspas
  if (p.length < 4 || p.length > 120) return '';
  if (!/^[A-Za-z]:(?:\\[^\\/:*?"<>|\x00-\x1f]+)+$/.test(p)) return '';
  if (p.split('\\').slice(1).some(parte => parte === '..' || parte === '.' || /[ .]$/.test(parte) || /^ /.test(parte) || RESERVADOS.test(parte))) return '';
  return p[0].toUpperCase() + p.slice(1);
}
// Onde os quadros exportados vão parar: a pasta escolhida no controle ou, sem escolha, dados\quadros.
const QUADROS_PADRAO = path.join(DADOS, 'quadros');
function pastaQuadros(cfg) { return pastaValida(cfg && cfg.pastaQuadros) || QUADROS_PADRAO; }

const PADRAO = {
  nome: 'Houston',            // nome do app, aparece no painel e na bandeja
  porta: 4810,
  limiteCansado: 80,          // % de uso (sessão ou semana) a partir do qual o mascote cansa
  cansadoIgnorar: [],         // ids de limites que NÃO deixam o mascote cansado (ex.: 'semana-fable'); continuam no painel e avisam
  minutosDormir: 10,          // sem atividade por esse tempo, ele dorme
  intensoFerramentas: 8,      // ferramentas dentro da janela abaixo para virar "intenso"
  intensoJanelaSeg: 60,
  privacidade: false,         // true esconde nomes de arquivo e comandos no balão
  mascotePadrao: 'cosmo',     // 'cosmo' usa a animação embutida; 'nenhum' mostra só o placeholder
  tema: 'houston',            // um dos TEMAS acima; muda no controle, em Ajustes
  abas: 'poster',             // desenho das abas Uso e Mixer: um dos visuais de ABAS acima; muda no controle, em Ajustes
  pastas: 'pagina',           // como uma pasta do Deck abre no painel: uma das formas de PASTAS acima; muda no controle, em Ajustes
  pastaQuadros: '',           // pasta dos quadros exportados do Resolve pelas teclas do Deck; vazio = dados\quadros. Muda no controle, em Ajustes
  brilho: 100,                // brilho do painel (%) com o Claude trabalhando; o painel escurece sozinho,
  brilhoOcioso: 75,           //   então o brilho automático do celular pode ficar desligado
  brilhoDormindo: 40,
  sensoresUrl: 'http://127.0.0.1:8085/data.json',  // servidor web do LibreHardwareMonitor (uso e temperatura do PC)
  clima: null,                // cidade do clima { nome, lat, lon }, escolhida no controle (Ajustes → Clima); null = clima desligado
  pcParadoMin: 15,            // minutos sem mexer no teclado e no mouse do PC para o painel cair para brilhoPcParado; 0 = nunca
  brilhoPcParado: 10,         //   (não vale com o Claude esperando resposta, nem por 1 min depois de um toque no painel)
  fonteTitulo: '',            // fontes próprias (arquivos em dados\fontes), escolhidas no controle; '' = a fonte padrão do painel
  fonteTexto: '',
  fonteMono: ''
};

function lerJson(arq, padrao) {
  try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { return padrao; }
}
function gravarJson(arq, obj) {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const tmp = arq + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, arq);
}

function carregar() {
  const arq = path.join(DADOS, 'config.json');
  const salvo = lerJson(arq, null);
  const cfg = Object.assign({}, PADRAO, salvo || {});
  if (!temTema(cfg.tema)) cfg.tema = PADRAO.tema;      // tema apagado ou digitado errado no arquivo: volta ao padrão
  if (!temAbas(cfg.abas)) cfg.abas = PADRAO.abas;      // idem para o visual das abas
  if (!temPastas(cfg.pastas)) cfg.pastas = PADRAO.pastas;      // e para a forma de abrir as pastas do Deck
  cfg.pastaQuadros = pastaValida(cfg.pastaQuadros);            // caminho estragado no arquivo: volta à pasta padrão
  if (!salvo || Object.keys(PADRAO).some(k => !(k in salvo))) gravarJson(arq, cfg);
  return cfg;
}
function salvar(cfg) {
  const limpo = {};
  for (const k of Object.keys(PADRAO)) limpo[k] = cfg[k];
  gravarJson(path.join(DADOS, 'config.json'), limpo);
}

const ARQ_LOG = path.join(DADOS, 'agente.log');
function log(...partes) {
  const linha = new Date().toISOString() + ' ' + partes.map(p => typeof p === 'string' ? p : JSON.stringify(p)).join(' ');
  try {
    fs.mkdirSync(DADOS, { recursive: true });
    try { if (fs.statSync(ARQ_LOG).size > 1e6) fs.renameSync(ARQ_LOG, ARQ_LOG + '.1'); } catch (e) { /* ainda não existe */ }
    fs.appendFileSync(ARQ_LOG, linha + '\n');
  } catch (e) { /* log nunca derruba o agente */ }
  if (process.stdout.isTTY) console.log(linha);
}

module.exports = { RAIZ, DADOS, PAINEL, MASCOTE, PACOTE, ESTADOS, TEMAS, temTema, ABAS, temAbas, PASTAS, temPastas, pastaValida, pastaQuadros, QUADROS_PADRAO, PADRAO, lerJson, gravarJson, carregar, salvar, log };
