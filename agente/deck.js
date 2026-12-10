'use strict';
// Deck: as teclas de atalho que aparecem no painel. O celular só diz "apertei a tecla N": o que cada
// tecla faz está guardado aqui, no PC, e passa pelos mesmos módulos do controle (resolve.js, apps.js e
// midia.js), que conferem o comando de novo. O painel recebe só o que precisa para desenhar a tecla
// (nome, ícone, ligada ou não), nunca o comando nem o caminho de um programa.
//
// A lista de teclas é editável, mas só pelo controle do PC: fica em dados\deck.json (sem o arquivo valem
// as cinco teclas de sempre) e cada gravação guarda a versão anterior em dados\deck.anterior.json.
// O que uma tecla pode fazer continua sendo uma lista fechada (ACOES): quem edita escolhe uma ação da
// lista e dá nome e ícone; a única coisa livre é o caminho do programa em "Outro programa…".
//
// Pastas: uma tecla com a ação "pasta" guarda outra lista de grupos (t.grupos), com os mesmos limites do Deck.
// Só existe um nível: dentro de uma pasta não entra outra. A tecla-pasta não faz nada no PC: é o painel que troca
// as teclas na tela (a forma de abrir é um ajuste, "pastas", em config.js). As teclas de dentro são teclas comuns:
// têm número próprio (um só para o Deck inteiro) e chegam aqui pelo mesmo "apertei a tecla N".
//
// Páginas do Resolve, Salvar, cópia da timeline e quadro falam com ele pela API de scripts (resolve.js, api e quadro): não mexem
// em menu nem dependem do foco. A tecla da página em que o Resolve está fica acesa; para isso a página é relida de tempos em
// tempos, mas só enquanto algum painel está com o Deck na tela e a lista tem tecla de página.
// Com a timeline tocando a API do Resolve não responde (medido no 21.1.1): essas teclas desistem em 2,5 s e dizem por quê, e a
// releitura da página descansa. Por isso o marcador não usa a API: vai pelo menu Mark (resolve.js, marcar), que funciona tocando.
//
// Render (medido no 21.1.1, em 09/12/2026): a tecla Render manda renderizar o que está pronto ou parado na fila da página Deliver
// (nunca a fila inteira: ver resolve-api.lua) e passa a mostrar o andamento. Durante um render a API responde, então ele é relido
// de tempos em tempos enquanto durar: mais depressa com o Deck na tela, mais devagar sem ninguém olhando, só para avisar o fim.
// Também é acompanhado um render que começou no próprio Resolve, se for visto com o Deck na tela. Só existe acompanhamento se a
// lista tem tecla de render. A porcentagem do Resolve só muda a cada ~10 s; o painel conta sozinho os segundos que faltam.
// A tecla Parar pede um segundo toque. Um layout carregado mexe em Dual Screen, Timeline cheia e Clean Feed: as luzes das chaves
// voltam a "não sei" até serem lidas de novo.
//
// Proxy, Render Cache e resolução de reprodução (medido no 21.1.1, em 10/12/2026): quem troca é o menu Playback (resolve.js, opcao),
// que funciona com a timeline tocando; quem acende a luz é a API, que traz as três escolhas na leitura de estado, sem abrir menu.
// A mesma leitura traz o projeto e a timeline: é a linha de estado "projeto · timeline · página" do painel.
//
// Sobras do Deck (10/12/2026): tecla que abre uma pasta ou um arquivo do PC (apps.js), tecla que manda um atalho de teclado
// (atalho.js) e imagem própria no lugar do ícone. O caminho, o atalho e para que janela ele vai ficam só aqui: o celular recebe
// o desenho de sempre. A imagem é um PNG pequeno que o controle manda já reduzido; fica em dados\deck-img, com o nome tirado do
// conteúdo, e o painel a pede por esse nome.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { DADOS, lerJson, gravarJson, log } = require('./config');
const crypto = require('crypto');
const { APPS, caminhoValido, destinoValido, motivoDestino } = require('./apps');
const { JANELAS, atalhoValido, atalhoBonito } = require('./atalho');
const { PAGINAS, CORES, OPCOES, OCUPADO, RENDENDO, A_RENDERIZAR, MAX_LAYOUT, nomeLayout } = require('./resolve');

const ARQ = path.join(DADOS, 'deck.json');
const LIMITE = { grupos: 3, porGrupo: 5, nome: 18, nomeGrupo: 12, pastas: 6, layout: MAX_LAYOUT, atalho: 40, imgLado: 128, imgBytes: 120 * 1024 };      // grupos e porGrupo valem para o Deck e para cada pasta
// Imagens próprias das teclas: PNG quadrado de até imgLado pontos de lado e até imgBytes; no máximo MAX_IMGS guardadas.
const PASTA_IMG = path.join(DADOS, 'deck-img');
const RE_IMG = /^[0-9a-f]{16}$/;
const MAX_IMGS = 150;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Catálogo de ações. tipo = como a tecla se comporta no painel:
//   "chave": liga e desliga um modo do Resolve, com luz (o helper lê o estado de verdade e inverte);
//   "app":   abre o programa ou traz a janela dele para a frente, com luz de aberto/fechado;
//   "toque": aperta e pronto, sem estado (teclas de mídia);
//   "pagina": vai para uma página do Resolve e traz a janela dele para a frente; fica acesa a da página atual;
//   "feito": aperta, o Resolve faz e a tecla confirma por um instante (salvar, marcador, cópia da timeline, quadro). Só o marcador
//            traz a janela do Resolve para a frente (o menu dele não marca com a janela atrás);
//   "render": manda renderizar a fila do Resolve e mostra o andamento na própria tecla; no fim fica em "Pronto" até um toque;
//   "parar": para o render em andamento, no segundo toque (o primeiro só arma, por PEDE ms);
//   "opcao": escolhe um item do menu Playback do Resolve (proxy, cache, resolução); fica acesa a do item escolhido agora, como a página.
//            As três de liga/desliga do mesmo menu são do tipo "chave" com o campo "op" (o grupo que alternam);
//   "pasta": abre outras teclas no próprio painel (nada chega ao PC).
// grupo e rotulo são só para o seletor do controle; nome e ico são a sugestão para uma tecla nova.
const ACOES = {
  'resolve:cleanfeed': { tipo: 'chave', grupo: 'Resolve · tela', rotulo: 'Clean Feed (liga/desliga)', nome: 'Clean Feed', ico: 'cleanfeed', alvo: 'cleanfeed' },
  'resolve:dual': { tipo: 'chave', grupo: 'Resolve · tela', rotulo: 'Dual Screen (liga/desliga)', nome: 'Dual Screen', ico: 'dual', alvo: 'dual' },
  'resolve:timeline': { tipo: 'chave', grupo: 'Resolve · tela', rotulo: 'Timeline cheia (liga/desliga)', nome: 'Timeline cheia', ico: 'timeline', alvo: 'timeline' },
  // layout = a tecla guarda o nome de um layout salvo do Resolve (t.layout), escrito ou escolhido no controle do PC
  'resolve:layout': { tipo: 'feito', grupo: 'Resolve · tela', rotulo: 'Carregar um layout salvo…', nome: 'Layout', ico: 'layout', layout: true, fazendo: 'Carregando…', feito: 'Carregado', dito: 'Layout', ditoPrivado: 'Layout carregado' },
  // op = grupo do menu Playback (OPCOES de resolve.js); valor = o item que a tecla escolhe (sem valor = alterna entre os dois de uso comum)
  'resolve:proxy': { tipo: 'chave', grupo: 'Resolve · reprodução', rotulo: 'Proxies (liga/desliga)', nome: 'Proxies', ico: 'proxy', op: 'proxy' },
  'resolve:cache': { tipo: 'chave', grupo: 'Resolve · reprodução', rotulo: 'Render Cache Smart (liga/desliga)', nome: 'Cache', ico: 'cache', op: 'cache' },
  'resolve:res': { tipo: 'chave', grupo: 'Resolve · reprodução', rotulo: 'Meia resolução na reprodução (liga/desliga)', nome: 'Meia resolução', ico: 'res', op: 'res' },
  'resolve:proxy:proxies': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Proxy: preferir proxies', nome: 'Usar proxies', ico: 'proxy', op: 'proxy', valor: 'proxies' },
  'resolve:proxy:originais': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Proxy: preferir os originais da câmera', nome: 'Originais', ico: 'proxy', op: 'proxy', valor: 'originais' },
  'resolve:proxy:off': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Proxy: desligar todos', nome: 'Sem proxies', ico: 'proxy', op: 'proxy', valor: 'off' },
  'resolve:cache:none': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Render Cache: None (desligado)', nome: 'Sem cache', ico: 'cache', op: 'cache', valor: 'none' },
  'resolve:cache:smart': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Render Cache: Smart', nome: 'Cache Smart', ico: 'cache', op: 'cache', valor: 'smart' },
  'resolve:cache:user': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Render Cache: User', nome: 'Cache User', ico: 'cache', op: 'cache', valor: 'user' },
  'resolve:res:full': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Reprodução em resolução cheia (Full)', nome: 'Res. cheia', ico: 'res', op: 'res', valor: 'full' },
  'resolve:res:half': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Reprodução em meia resolução (Half)', nome: 'Res. 1/2', ico: 'res', op: 'res', valor: 'half' },
  'resolve:res:quarter': { tipo: 'opcao', grupo: 'Resolve · reprodução', rotulo: 'Reprodução em um quarto (Quarter)', nome: 'Res. 1/4', ico: 'res', op: 'res', valor: 'quarter' },
  'resolve:pg:media': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Media', nome: 'Media', ico: 'pgmedia', pg: 'media' },
  'resolve:pg:photo': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Photo', nome: 'Photo', ico: 'camera', pg: 'photo' },
  'resolve:pg:cut': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Cut', nome: 'Cut', ico: 'pgcut', pg: 'cut' },
  'resolve:pg:edit': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Edit', nome: 'Edit', ico: 'pgedit', pg: 'edit' },
  'resolve:pg:fusion': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Fusion', nome: 'Fusion', ico: 'pgfusion', pg: 'fusion' },
  'resolve:pg:color': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Color', nome: 'Color', ico: 'pgcolor', pg: 'color' },
  'resolve:pg:fairlight': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Fairlight', nome: 'Fairlight', ico: 'pgfairlight', pg: 'fairlight' },
  'resolve:pg:deliver': { tipo: 'pagina', grupo: 'Resolve · páginas', rotulo: 'Página Deliver', nome: 'Deliver', ico: 'pgdeliver', pg: 'deliver' },
  // fazendo = etiqueta enquanto o Resolve trabalha; feito = etiqueta de confirmação; dito = o que a linha de estado do painel diz
  'resolve:salvar': { tipo: 'feito', grupo: 'Resolve · projeto', rotulo: 'Salvar o projeto', nome: 'Salvar', ico: 'salvar', api: 'salvar', fazendo: 'Salvando…', feito: 'Salvo', dito: 'Projeto salvo' },
  'resolve:render': { tipo: 'render', grupo: 'Resolve · render', rotulo: 'Renderizar a fila (com andamento)', nome: 'Render', ico: 'render' },
  'resolve:render:parar': { tipo: 'parar', grupo: 'Resolve · render', rotulo: 'Parar o render (pede o segundo toque)', nome: 'Parar', ico: 'parar' },
  // marca = cor do marcador (uma das CORES de resolve.js); entra no ponto atual, como a tecla M do Resolve
  'resolve:marca:blue': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador azul', nome: 'Azul', ico: 'marcablue', marca: 'blue', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador azul' },
  'resolve:marca:cyan': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador ciano', nome: 'Ciano', ico: 'marcacyan', marca: 'cyan', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador ciano' },
  'resolve:marca:green': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador verde', nome: 'Verde', ico: 'marcagreen', marca: 'green', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador verde' },
  'resolve:marca:yellow': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador amarelo', nome: 'Amarelo', ico: 'marcayellow', marca: 'yellow', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador amarelo' },
  'resolve:marca:red': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador vermelho', nome: 'Vermelho', ico: 'marcared', marca: 'red', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador vermelho' },
  'resolve:marca:pink': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador rosa', nome: 'Rosa', ico: 'marcapink', marca: 'pink', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador rosa' },
  'resolve:marca:purple': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador roxo', nome: 'Roxo', ico: 'marcapurple', marca: 'purple', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador roxo' },
  'resolve:marca:fuchsia': { tipo: 'feito', grupo: 'Resolve · marcador', rotulo: 'Marcador fúcsia', nome: 'Fúcsia', ico: 'marcafuchsia', marca: 'fuchsia', fazendo: 'Marcando…', feito: 'Marcado', dito: 'Marcador fúcsia' },
  // api + alvo = comando do resolve-api.lua; ditoPrivado = o que a linha de estado diz com a privacidade ligada (sem o nome da timeline)
  'resolve:copia': { tipo: 'feito', grupo: 'Resolve · timeline', rotulo: 'Cópia de segurança da timeline', nome: 'Cópia', ico: 'copia', api: 'copia', alvo: 'seguranca', fazendo: 'Copiando…', feito: 'Copiada', dito: 'Cópia', ditoPrivado: 'Cópia criada' },
  'resolve:versao': { tipo: 'feito', grupo: 'Resolve · timeline', rotulo: 'Nova versão da timeline', nome: 'Nova versão', ico: 'versao', api: 'copia', alvo: 'versao', fazendo: 'Copiando…', feito: 'Criada', dito: 'Nova versão', ditoPrivado: 'Nova versão criada' },
  // quadro = formato do arquivo; a pasta é a dos ajustes (config.js, pastaQuadros)
  'resolve:quadro:png': { tipo: 'feito', grupo: 'Resolve · timeline', rotulo: 'Exportar o quadro em PNG', nome: 'Quadro PNG', ico: 'quadro', quadro: 'png', fazendo: 'Exportando…', feito: 'Exportado' },
  'resolve:quadro:jpg': { tipo: 'feito', grupo: 'Resolve · timeline', rotulo: 'Exportar o quadro em JPG', nome: 'Quadro JPG', ico: 'quadro', quadro: 'jpg', fazendo: 'Exportando…', feito: 'Exportado' },
  'app:resolve': { tipo: 'app', grupo: 'Abrir', rotulo: 'DaVinci Resolve', nome: 'DaVinci Resolve', ico: 'resolve', app: 'resolve' },
  'app:claude': { tipo: 'app', grupo: 'Abrir', rotulo: 'Claude', nome: 'Claude', ico: 'claude', app: 'claude' },
  'programa': { tipo: 'app', grupo: 'Abrir', rotulo: 'Outro programa…', nome: 'Programa', ico: 'app', caminho: true },
  // destino = o que a tecla abre (o caminho fica no campo "destino" da tecla); atalho = a tecla manda um atalho de teclado
  'abrir:pasta': { tipo: 'toque', grupo: 'Abrir', rotulo: 'Uma pasta do PC…', nome: 'Pasta', ico: 'explorer', destino: 'pasta' },
  'abrir:arquivo': { tipo: 'toque', grupo: 'Abrir', rotulo: 'Um arquivo do PC…', nome: 'Arquivo', ico: 'arquivo', destino: 'arquivo' },
  'atalho': { tipo: 'toque', grupo: 'Teclado', rotulo: 'Atalho de teclado…', nome: 'Atalho', ico: 'teclado', atalho: true },
  'midia:play': { tipo: 'toque', grupo: 'Mídia', rotulo: 'Tocar / pausar', nome: 'Tocar', ico: 'play', midia: 'play' },
  'midia:anterior': { tipo: 'toque', grupo: 'Mídia', rotulo: 'Faixa anterior', nome: 'Anterior', ico: 'anterior', midia: 'anterior' },
  'midia:proxima': { tipo: 'toque', grupo: 'Mídia', rotulo: 'Próxima faixa', nome: 'Próxima', ico: 'proxima', midia: 'proxima' },
  'midia:mudo': { tipo: 'toque', grupo: 'Mídia', rotulo: 'Mudo', nome: 'Mudo', ico: 'mudo', midia: 'mudo' },
  'midia:volmenos': { tipo: 'toque', grupo: 'Mídia', rotulo: 'Volume −', nome: 'Volume −', ico: 'volmenos', midia: 'volmenos' },
  'midia:volmais': { tipo: 'toque', grupo: 'Mídia', rotulo: 'Volume +', nome: 'Volume +', ico: 'volmais', midia: 'volmais' },
  'pasta': { tipo: 'pasta', grupo: 'Pasta', rotulo: 'Pasta (abre outras teclas)', nome: 'Pasta', ico: 'pasta', pasta: true }
};
// Ícones que uma tecla pode ter (id → nome no controle). O desenho de cada um está em painel\deck-icones.js (o teste confere).
const ICONES = {
  cleanfeed: 'Monitor cheio', dual: 'Dois monitores', timeline: 'Timeline', resolve: 'Claquete', claude: 'Balão', app: 'Janela', pasta: 'Pasta',
  navegador: 'Globo', camera: 'Câmera', giro: 'Giroscópio', mixer: 'Faders', terminal: 'Terminal', play: 'Tocar', proxima: 'Próxima',
  anterior: 'Anterior', mudo: 'Mudo', volmais: 'Volume +', volmenos: 'Volume −', outro: 'Estrela',
  pgmedia: 'Película', pgcut: 'Tesoura', pgedit: 'Clipes', pgfusion: 'Nós', pgcolor: 'Rodas de cor', pgfairlight: 'Nota', pgdeliver: 'Foguete', salvar: 'Disquete',
  copia: 'Cópia', versao: 'Nova versão', quadro: 'Quadro', render: 'Render', parar: 'Parar', layout: 'Layout',
  proxy: 'Proxy', cache: 'Cache', res: 'Resolução', explorer: 'Pasta aberta', arquivo: 'Arquivo', teclado: 'Teclado',
  marcablue: 'Marcador azul', marcacyan: 'Marcador ciano', marcagreen: 'Marcador verde', marcayellow: 'Marcador amarelo',
  marcared: 'Marcador vermelho', marcapink: 'Marcador rosa', marcapurple: 'Marcador roxo', marcafuchsia: 'Marcador fúcsia'
};
// As cinco teclas de sempre: é o que vale sem o arquivo e o que "Voltar ao padrão" grava.
const PADRAO = [
  { nome: 'Resolve', teclas: [
    { id: 1, nome: 'Clean Feed', ico: 'cleanfeed', acao: 'resolve:cleanfeed' },
    { id: 2, nome: 'Dual Screen', ico: 'dual', acao: 'resolve:dual' },
    { id: 3, nome: 'Timeline cheia', ico: 'timeline', acao: 'resolve:timeline' }] },
  { nome: 'Abrir', teclas: [
    { id: 4, nome: 'DaVinci Resolve', ico: 'resolve', acao: 'app:resolve' },
    { id: 5, nome: 'Claude', ico: 'claude', acao: 'app:claude' }] }
];
const VALIDADE = 15000;       // uma leitura do estado mais nova do que isto não é repetida
const FOLGA = 400;            // intervalo mínimo entre uma tecla e a seguinte (as de toque não esperam)
const VIGIA = 4000;           // de quanto em quanto tempo a página do Resolve é relida, com o Deck na tela de algum painel
const CONFIRMA = 2000;        // quanto tempo a confirmação de uma tecla ("Salvo") fica na etiqueta
const SEM_API = 15000;        // a API não atendeu com o Resolve aberto (ainda carregando, ou tocando): tempo até a releitura tentar de novo
const HA_POUCO = 600;         // uma leitura que acabou há menos do que isto sem resposta do Resolve vale para a tecla que esperava por ela
const RD_PERTO = 2000;        // de quanto em quanto tempo um render em andamento é relido, com o Deck na tela de algum painel
const RD_LONGE = 5000;        // e sem ninguém olhando (só para avisar o fim)
const PEDE = 3000;            // quanto tempo a tecla Parar espera o segundo toque
const PARADO = 3000;          // quanto tempo a tecla Render diz "Parado"
const SURDO = 1500;           // depois de parar pela tecla, por quanto tempo um "ainda renderizando" do Resolve é ignorado (ele leva uns 0,3 s para parar)
// Tecla de liga/desliga do menu Playback: quando a luz fica acesa. "Proxies" = preferindo proxies; "Cache" = qualquer cache ligado;
// "Meia resolução" = reprodução abaixo da resolução cheia.
const OP_LIGADA = { proxy: v => v === 'proxies', cache: v => v !== 'none', res: v => v !== 'full' };
// O que a linha de estado diz depois de uma troca
const OP_DITO = {
  proxy: { proxies: 'Proxy: preferindo proxies', originais: 'Proxy: preferindo os originais da câmera', off: 'Proxy: todos desligados' },
  cache: { none: 'Render Cache desligado', smart: 'Render Cache: Smart', user: 'Render Cache: User' },
  res: { full: 'Reprodução em resolução cheia', half: 'Reprodução em meia resolução', quarter: 'Reprodução em um quarto da resolução' }
};
const MAX_LINHA = 40;         // tamanho do nome do projeto e do da timeline na linha de estado do painel

function tem(obj, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k); }
function copia(o) { return JSON.parse(JSON.stringify(o)); }
function texto(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
function quantos(n) { return n === 1 ? '1 item' : n + ' itens'; }
function relogio(ms) { const seg = Math.max(0, Math.round(ms / 1000)); return Math.floor(seg / 60) + ':' + String(seg % 60).padStart(2, '0'); }

// Confere uma lista de grupos e teclas, venha do arquivo ou do controle, e devolve uma cópia limpa: só os
// campos conhecidos, ações do catálogo, textos cortados no tamanho, caminho com forma de programa.
// O que não serve fica de fora e entra em "erros". Tecla nova (ou com número repetido) sai com id 0.
function normalizar(entrada) {
  const erros = [], ids = new Set(), conta = { pastas: 0 };
  const lista = entrada && typeof entrada === 'object' && Array.isArray(entrada.grupos) ? entrada.grupos : null;
  if (!lista) return { grupos: [], erros: ['A lista do Deck veio sem grupos.'] };
  const grupos = conferirGrupos(lista, '', erros, ids, conta);
  if (!grupos.length && !erros.length) erros.push('O Deck precisa de pelo menos uma tecla.');
  return { grupos, erros };
}
// Confere uma lista de grupos: a do Deck (pasta = '') ou a de dentro de uma pasta (pasta = o nome dela).
// ids e conta são os mesmos para o Deck inteiro: nenhum número de tecla se repete, nem entre pastas.
function conferirGrupos(lista, pasta, erros, ids, conta) {
  const grupos = [], onde = pasta ? ' da pasta "' + pasta + '"' : '';
  if (lista.length > LIMITE.grupos) erros.push((pasta ? 'A pasta "' + pasta + '"' : 'O Deck') + ' aceita até ' + LIMITE.grupos + ' grupos.');
  lista.slice(0, LIMITE.grupos).forEach((g, gi) => {
    const nomeG = texto(g && g.nome, LIMITE.nomeGrupo), brutas = g && Array.isArray(g.teclas) ? g.teclas : [];
    const rot = (nomeG ? '"' + nomeG + '"' : String(gi + 1)) + onde;
    if (!nomeG) erros.push('O grupo ' + (gi + 1) + onde + ' está sem nome.');
    if (brutas.length > LIMITE.porGrupo) erros.push('O grupo ' + rot + ' passou de ' + LIMITE.porGrupo + ' teclas.');
    const teclas = [];
    brutas.slice(0, LIMITE.porGrupo).forEach(b => {
      b = b && typeof b === 'object' ? b : {};
      const nome = texto(b.nome, LIMITE.nome);
      if (!tem(ACOES, b.acao)) { erros.push('A tecla ' + (nome ? '"' + nome + '" ' : '') + 'do grupo ' + rot + ' tem uma ação fora da lista.'); return; }
      const a = ACOES[b.acao];
      if (a.pasta && pasta) { erros.push('A tecla ' + (nome ? '"' + nome + '" ' : '') + 'do grupo ' + rot + ' é uma pasta dentro de outra pasta, e isso não existe.'); return; }
      if (a.pasta && conta.pastas >= LIMITE.pastas) { erros.push('O Deck aceita até ' + LIMITE.pastas + ' pastas.'); return; }
      if (!nome) erros.push('Há uma tecla sem nome no grupo ' + rot + '.');
      const t = { id: 0, nome: nome || a.nome, ico: tem(ICONES, b.ico) ? b.ico : a.ico, acao: b.acao };
      if (a.caminho) {
        t.caminho = caminhoValido(b.caminho);
        if (!t.caminho) { erros.push('A tecla "' + t.nome + '" precisa do caminho completo de um programa (.exe) deste PC.'); return; }
      }
      if (a.layout) {
        t.layout = nomeLayout(b.layout);
        if (!t.layout) { erros.push('A tecla "' + t.nome + '" precisa do nome de um layout salvo no Resolve (até ' + MAX_LAYOUT + ' letras).'); return; }
      }
      if (a.destino) {
        t.destino = destinoValido(a.destino, b.destino);
        if (!t.destino) { erros.push('Tecla "' + t.nome + '": ' + motivoDestino(a.destino, b.destino)); return; }
      }
      if (a.atalho) {
        t.teclas = atalhoValido(b.teclas);
        if (!t.teclas) { erros.push('A tecla "' + t.nome + '" precisa de um atalho: até três de Ctrl, Shift e Alt, mais uma tecla (por exemplo Ctrl+Shift+S).'); return; }
        t.para = typeof b.para === 'string' && JANELAS.indexOf(b.para) >= 0 ? b.para : '';
      }
      // imagem própria no lugar do ícone: só o nome dela (se o arquivo existe, quem confere é o Deck, ao gravar e ao desenhar)
      if (typeof b.img === 'string' && RE_IMG.test(b.img)) t.img = b.img;
      const id = b.id;
      if (typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= 99999 && !ids.has(id)) { t.id = id; ids.add(id); }
      if (a.pasta) {
        t.grupos = conferirGrupos(Array.isArray(b.grupos) ? b.grupos : [], t.nome, erros, ids, conta);
        if (!t.grupos.length) { erros.push('A pasta "' + t.nome + '" está sem teclas.'); return; }
        conta.pastas++;
      }
      teclas.push(t);
    });
    if (!teclas.length) { erros.push('O grupo ' + rot + ' está sem teclas.'); return; }
    grupos.push({ nome: nomeG || 'Grupo ' + (gi + 1), teclas });
  });
  return grupos;
}
// Todas as teclas de uma lista de grupos, na ordem: cada tecla-pasta é seguida pelas teclas de dentro dela.
function todasAs(grupos) {
  const l = [];
  for (const g of grupos) for (const t of g.teclas) { l.push(t); if (t.grupos) for (const x of todasAs(t.grupos)) l.push(x); }
  return l;
}
// Dá número às teclas novas, sempre acima de qualquer número já usado. Devolve o próximo número livre.
function numerar(grupos, proximo) {
  const todas = todasAs(grupos);
  let n = Number.isInteger(proximo) && proximo > 0 ? proximo : 1;
  for (const t of todas) if (t.id >= n) n = t.id + 1;
  for (const t of todas) if (!t.id) t.id = n++;
  return n;
}

class Deck extends EventEmitter {
  // opc.arq, opc.vigiaMs, opc.rdPerto e opc.rdLonge existem para o teste automático (gravar a lista em outro arquivo, reler mais depressa).
  // opc.privado = função que diz se o ajuste de privacidade está ligado (aí o nome do projeto não vai para o painel).
  // opc.pastaQuadros = função que diz a pasta dos quadros exportados (um ajuste do controle do PC).
  constructor(resolve, apps, midia, opc) {
    super();
    opc = opc || {};
    this.modResolve = resolve || null; this.modApps = apps || null; this.modMidia = midia || null; this.modAtalho = opc.atalho || null;
    // as imagens ficam ao lado do arquivo da lista (com opc.arq, do teste automático, elas vão para a pasta dele e nunca tocam nas de verdade)
    this.pastaImg = opc.arq ? path.join(path.dirname(opc.arq), 'deck-img') : PASTA_IMG;
    this.arq = opc.arq || ARQ; this.arqAntes = this.arq.replace(/\.json$/i, '') + '.anterior.json';
    this.resolve = '?';         // 'aberto' (com projeto) | 'gerente' (gerenciador de projetos) | 'fechado' | '?' (ainda não sei)
    this.chaves = { cleanfeed: null, dual: null, timeline: null };      // null = ainda não li
    this.apps = { resolve: null, claude: null };
    this.progs = {};            // "outro programa": número da tecla → aberto ou não (sem entrada = ainda não li)
    this.ocupada = 0; this.lendo = false; this.lidoEm = 0; this.fimEm = 0;
    this.aviso = ''; this.avisoEm = 0; this.avisoBom = false;      // avisoBom = o aviso é uma confirmação, não um problema
    this.pagina = null;         // página do Resolve lida pela API ('edit', 'color'…); null = não sei ou não há projeto na tela
    this.opcoes = { proxy: null, cache: null, res: null };      // escolhas do menu Playback, como a API ou o helper contaram; null = ainda não li
    this.linha = null;          // { projeto, tl }: nomes do projeto e da timeline na tela, para a linha de estado; null = não sei ou não há projeto
    this.fazendo = '';          // etiqueta da tecla ocupada, quando o tipo dela não tem uma fixa
    this.feito = null;          // { n, tx }: tecla que acabou de confirmar ("Salvo"); some sozinha depois de CONFIRMA
    this.tFeito = null;
    this.semApiAte = 0;         // até quando as leituras de página ficam suspensas (ver SEM_API)
    this.semProvaEm = 0;        // última vez em que a API não deu sinal de vida (Resolve tocando ou ocupado)
    this.vivoEm = 0;            // última vez em que a API respondeu com o Resolve aberto
    this.abrindo = false;       // uma leitura de abertura (ler) em andamento, do começo ao fim
    this.devoLer = false;       // a leitura das chaves deu lugar a uma tecla e fica para quando ela acabar
    this.vendo = 0; this.vigia = null; this.pulo = 0; this.lendoPg = null; this.vigiaMs = opc.vigiaMs || VIGIA;
    // render em andamento, como a API contou: { ids, n, i, pct, faltaMs, baseEm, nome, tl, atual, vistos }. ids = os itens que a tecla Render
    // mandou (null = começou no próprio Resolve, e aí n = 0: não sei quantos são); atual = o item que está renderizando; vistos = os que já
    // foram vistos renderizando; baseEm = quando o Resolve deu a porcentagem e o tempo que falta pela última vez.
    this.rd = null;
    this.rdFim = null;          // como o último render acabou: { tipo: 'pronto' | 'parado' | 'falha' }. "Parado" some sozinho; os outros, com um toque na tecla Render
    this.prontos = null;        // quantos itens da fila a tecla Render mandaria agora (prontos e parados); null = ainda não li
    this.naFila = null;         // quantos itens a fila de render do Resolve tem ao todo; null = ainda não li
    this.pede = 0;              // número da tecla Parar que espera o segundo toque (0 = nenhuma)
    this.rendEm = 0;            // última vez em que a API disse que o Resolve está renderizando (vale mesmo sem tecla de render na lista)
    this.rdSurdoAte = 0;        // ver SURDO
    this.tRd = null; this.rdMs = 0; this.lendoRd = null; this.tPede = null; this.tParado = null;
    this.rdPerto = opc.rdPerto || RD_PERTO; this.rdLonge = opc.rdLonge || RD_LONGE;
    this.privado = typeof opc.privado === 'function' ? opc.privado : () => false;
    this.pastaQuadros = typeof opc.pastaQuadros === 'function' ? opc.pastaQuadros : () => '';
    this.grupos = copia(PADRAO); this.rev = 1; this.proximo = 6; this.problema = '';
    this.carregar();
  }

  // Lê dados\deck.json. Arquivo ausente: teclas padrão. Arquivo estragado: teclas padrão e o controle avisa
  // (o arquivo fica como está, para dar para consertar à mão). Item inválido dentro dele: fica de fora.
  carregar() {
    let bruto;
    try { bruto = JSON.parse(fs.readFileSync(this.arq, 'utf8')); }
    catch (e) {
      if (e.code !== 'ENOENT') { this.problema = 'Não consegui ler o arquivo do Deck (deck.json). Estou usando as teclas padrão.'; log('deck: ' + this.problema, e.message); }
      return;
    }
    const r = normalizar(bruto);
    if (!r.grupos.length) { this.problema = 'O arquivo do Deck (deck.json) não tem nenhuma tecla válida. Estou usando as teclas padrão.'; log('deck: ' + this.problema, r.erros.join(' | ')); return; }
    if (r.erros.length) { this.problema = 'Itens do arquivo do Deck que ficaram de fora: ' + r.erros.join(' '); log('deck: ' + this.problema); }
    this.proximo = numerar(r.grupos, bruto.proximo);
    this.grupos = r.grupos;
    this.rev = Number.isInteger(bruto.rev) && bruto.rev > 0 ? bruto.rev : 1;
  }

  teclas() { return todasAs(this.grupos); }      // todas, inclusive as de dentro das pastas
  tecla(id) { return this.teclas().find(t => t.id === id) || null; }

  motivo() {
    if (!this.modResolve || !this.modApps) return 'Deck não disponível neste agente.';
    return this.modResolve.motivo() || this.modApps.motivo();
  }
  disponivel() { return !this.motivo(); }

  luz(t) {
    const a = ACOES[t.acao];
    if (a.op) { const v = this.opcoes[a.op]; return v == null ? null : a.valor ? v === a.valor : OP_LIGADA[a.op](v); }
    if (a.tipo === 'chave') return this.chaves[a.alvo];
    if (a.tipo === 'pagina') return this.pagina ? this.pagina === a.pg : null;
    if (a.tipo === 'toque' || a.tipo === 'pasta' || a.tipo === 'feito' || a.tipo === 'render' || a.tipo === 'parar') return null;
    if (a.caminho) return tem(this.progs, String(t.id)) ? this.progs[t.id] : null;
    return this.apps[a.app];
  }
  // O que o painel recebe: só o desenho das teclas. rev é a versão da lista: o painel devolve junto com cada toque.
  // pastas = para cada tecla-pasta (pelo número dela), os grupos de teclas que ela abre, no mesmo formato de "grupos".
  estado() {
    const imgs = this.imagens();
    const fila = gs => gs.map(g => ({ nome: g.nome, teclas: g.teclas.map(t => {
      const k = { n: t.id, tipo: ACOES[t.acao].tipo, nome: t.nome, ico: t.ico, lig: this.luz(t) };
      if (t.img && imgs.has(t.img)) k.img = t.img;      // imagem que sumiu do disco: a tecla volta ao ícone
      return k;
    }) }));
    const pastas = {};
    for (const g of this.grupos) for (const t of g.teclas) if (t.grupos) pastas[t.id] = fila(t.grupos);
    return {
      disponivel: this.disponivel(), motivo: this.motivo(), ocupada: this.ocupada, resolve: this.resolve,
      aviso: this.aviso, avisoEm: this.avisoEm, avisoBom: this.avisoBom, rev: this.rev,
      fazendo: this.ocupada ? this.fazendo : '', feito: this.feito ? { n: this.feito.n, tx: this.feito.tx } : null,
      render: this.temRender() ? this.estadoRender() : null,
      linha: this.estadoLinha(),
      grupos: fila(this.grupos), pastas
    };
  }
  // O que o painel desenha nas teclas Render e Parar (null quando a lista não tem nenhuma das duas).
  // prontos = quantos itens a tecla mandaria agora; total = quantos a fila tem ao todo (a tecla distingue fila vazia de fila já feita).
  // falta = segundos que faltam no item atual, já descontado o tempo desde que o Resolve deu o número (o painel continua a contagem
  // sozinho); null = ainda sem estimativa. n = 0 quando o render começou no Resolve e não dá para saber quantos itens são.
  // Com a privacidade ligada, o nome do item e o da timeline não saem daqui.
  estadoRender() {
    const rd = this.rd, priv = this.privado();
    return {
      rodando: !!rd, i: rd ? rd.i : 0, n: rd ? rd.n : 0, pct: rd ? rd.pct : 0,
      falta: rd && rd.faltaMs !== null ? Math.max(0, Math.round((rd.faltaMs - (Date.now() - rd.baseEm)) / 1000)) : null,
      nome: rd && !priv ? rd.nome : '', tl: rd && !priv ? rd.tl : '',
      fim: this.rdFim ? this.rdFim.tipo : '', prontos: this.prontos, total: this.naFila, pede: this.pede
    };
  }
  // Linha de estado do painel: "projeto · timeline · página", só com um projeto na tela. Com a privacidade ligada vai só a página.
  estadoLinha() {
    if (this.resolve !== 'aberto' || !this.linha) return null;
    const priv = this.privado();
    return { projeto: priv ? '' : this.linha.projeto, tl: priv ? '' : this.linha.tl, pagina: this.pagina || '' };
  }
  // O que o controle do PC recebe para editar: a lista inteira, com ações e caminhos, e o catálogo.
  definicao() {
    return {
      rev: this.rev, grupos: copia(this.grupos), padrao: JSON.stringify(this.grupos) === JSON.stringify(PADRAO),
      temAnterior: fs.existsSync(this.arqAntes), problema: this.problema, limite: LIMITE, icones: ICONES,
      janelas: JANELAS.map(j => ({ id: j, nome: j ? APPS[j] : 'A janela que estiver na frente' })), imagens: Array.from(this.imagens()),
      acoes: Object.keys(ACOES).map(id => ({ id, tipo: ACOES[id].tipo, grupo: ACOES[id].grupo, rotulo: ACOES[id].rotulo, nome: ACOES[id].nome, ico: ACOES[id].ico, caminho: !!ACOES[id].caminho, pasta: !!ACOES[id].pasta, layout: !!ACOES[id].layout, destino: ACOES[id].destino || '', atalho: !!ACOES[id].atalho }))
    };
  }
  // bom = o aviso é uma confirmação ("Projeto salvo"): o painel mostra sem a cor de problema.
  avisar(texto, bom) { this.aviso = String(texto || '').slice(0, 140); this.avisoEm = Date.now(); this.avisoBom = !!bom; }
  contar() { this.emit('estado', this.estado()); }

  // Troca a lista em uso: guarda a que sai, numera as teclas novas, grava e avisa o painel.
  trocar(grupos, como) {
    const proximo = numerar(grupos, this.proximo), rev = this.rev + 1;
    try {
      gravarJson(this.arqAntes, { rev: this.rev, proximo: this.proximo, grupos: this.grupos });
      gravarJson(this.arq, { rev, proximo, grupos });
    } catch (e) {
      log('deck: não consegui gravar a lista', e && e.message || String(e));
      return { ok: false, erro: 'Não consegui gravar o Deck no disco.' };
    }
    this.grupos = grupos; this.rev = rev; this.proximo = proximo; this.problema = '';
    this.progs = {}; this.lidoEm = 0;        // uma tecla pode ter mudado de programa: as luzes dos programas são lidas de novo
    this.feito = null; this.regularVigia();  // a lista pode ter ganhado ou perdido teclas de página
    this.limparImagens();                    // imagem que nem esta lista nem a anterior usam sai do disco
    if (!this.temRender()) this.esquecerRender();      // sem tecla de render não há o que acompanhar
    log('deck: lista ' + como + ' (versão ' + rev + ', ' + this.teclas().length + ' teclas, ' + this.teclas().filter(t => t.grupos).length + ' pastas)');
    this.contar();
    this.ler();
    return { ok: true, deck: this.definicao() };
  }
  // Gravação pedida pelo controle. Qualquer problema recusa a lista inteira e nada muda.
  async gravar(entrada) {
    const r = normalizar(entrada);
    if (r.erros.length) return { ok: false, erro: r.erros[0], erros: r.erros };
    // "outro programa": o helper confere se o arquivo existe, é .exe e está em disco deste PC
    const progs = todasAs(r.grupos).filter(t => t.caminho);
    if (progs.length) {
      if (!this.modApps) return { ok: false, erro: 'Abrir programas não está disponível neste agente.' };
      const vistos = await Promise.all(progs.map(t => this.modApps.verCaminho(t.caminho)));
      const erros = [];
      vistos.forEach((v, i) => { if (!v || !v.ok) erros.push('Tecla "' + progs[i].nome + '": ' + (v && v.erro || 'não consegui conferir o programa.')); });
      if (erros.length) return { ok: false, erro: erros[0], erros };
    }
    // pasta ou arquivo: o helper confere se existe, se está em disco deste PC e, no arquivo, se o tipo pode
    const dests = todasAs(r.grupos).filter(t => t.destino);
    if (dests.length) {
      if (!this.modApps || typeof this.modApps.verDestino !== 'function') return { ok: false, erro: 'Abrir pastas e arquivos não está disponível neste agente.' };
      const vistos = await Promise.all(dests.map(t => this.modApps.verDestino(ACOES[t.acao].destino, t.destino)));
      const erros = [];
      vistos.forEach((v, i) => { if (!v || !v.ok) erros.push('Tecla "' + dests[i].nome + '": ' + (v && v.erro || 'não consegui conferir o caminho.')); });
      if (erros.length) return { ok: false, erro: erros[0], erros };
    }
    // atalho: o helper confere se a tecla existe neste teclado (um sinal que peça Shift ou AltGr não serve)
    const atalhos = todasAs(r.grupos).filter(t => t.teclas);
    if (atalhos.length) {
      if (!this.modAtalho) return { ok: false, erro: 'Atalhos de teclado não estão disponíveis neste agente.' };
      const vistos = await Promise.all(atalhos.map(t => this.modAtalho.ver(t.teclas)));
      const erros = [];
      vistos.forEach((v, i) => { if (!v || !v.ok) erros.push('Tecla "' + atalhos[i].nome + '" (' + atalhoBonito(atalhos[i].teclas) + '): ' + (v && v.erro || 'não consegui conferir o atalho.')); });
      if (erros.length) return { ok: false, erro: erros[0], erros };
    }
    // imagem própria: tem de estar guardada
    const imgs = this.imagens(), semImg = todasAs(r.grupos).filter(t => t.img && !imgs.has(t.img));
    if (semImg.length) return { ok: false, erro: 'A imagem da tecla "' + semImg[0].nome + '" não está mais guardada: escolha a imagem de novo.', erros: semImg.map(t => 'A imagem da tecla "' + t.nome + '" não está mais guardada: escolha a imagem de novo.') };
    return this.trocar(r.grupos, 'gravada pelo controle');
  }

  /* ---------- imagens próprias das teclas ---------- */
  // Os nomes das imagens guardadas (sem a extensão).
  imagens() {
    try { return new Set(fs.readdirSync(this.pastaImg).filter(f => /^[0-9a-f]{16}\.png$/.test(f)).map(f => f.slice(0, 16))); }
    catch (e) { return new Set(); }
  }
  // O arquivo de uma imagem pedida pelo painel (/deck-img/<nome>.png), ou '' se o pedido não tem a forma certa.
  arquivoImagem(caminho) {
    const m = /^\/deck-img\/([0-9a-f]{16})\.png$/.exec(String(caminho || ''));
    return m ? path.join(this.pastaImg, m[1] + '.png') : '';
  }
  // Guarda uma imagem mandada pelo controle (PNG em base64, já reduzido lá). Confere que é mesmo um PNG, quadrado e pequeno;
  // o nome sai do conteúdo, então a mesma imagem mandada duas vezes é um arquivo só. Devolve { ok, img }.
  guardarImagem(base64) {
    if (typeof base64 !== 'string' || base64.length > LIMITE.imgBytes * 1.4 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) return { ok: false, erro: 'Imagem inválida ou grande demais.' };
    const b = Buffer.from(base64, 'base64');
    if (b.length < 67 || b.length > LIMITE.imgBytes || !b.slice(0, 8).equals(PNG) || b.toString('latin1', 12, 16) !== 'IHDR' || b.toString('latin1', b.length - 8, b.length - 4) !== 'IEND') return { ok: false, erro: 'A imagem precisa ser um PNG pequeno.' };
    const larg = b.readUInt32BE(16), alt = b.readUInt32BE(20);
    if (larg !== alt || larg < 16 || larg > LIMITE.imgLado) return { ok: false, erro: 'A imagem precisa ser quadrada, com até ' + LIMITE.imgLado + ' pontos de lado.' };
    const nome = crypto.createHash('sha256').update(b).digest('hex').slice(0, 16), arq = path.join(this.pastaImg, nome + '.png');
    try {
      fs.mkdirSync(this.pastaImg, { recursive: true });
      if (!fs.existsSync(arq)) {
        if (this.imagens().size >= MAX_IMGS) { this.limparImagens(); if (this.imagens().size >= MAX_IMGS) return { ok: false, erro: 'Há imagens demais guardadas: salve o Deck (as que não estão em uso saem) e tente de novo.' }; }
        fs.writeFileSync(arq, b);
        log('deck: imagem de tecla guardada (' + b.length + ' bytes)');
      }
    } catch (e) { log('deck: não consegui guardar a imagem', e && e.message || String(e)); return { ok: false, erro: 'Não consegui guardar a imagem no disco.' }; }
    return { ok: true, img: nome };
  }
  // Apaga as imagens que nem a lista em uso nem a anterior usam. Uma imagem recém-mandada e ainda não salva numa tecla fica
  // por uma hora (é o tempo de quem está editando no controle).
  limparImagens() {
    const usadas = new Set(), junta = gs => { for (const t of todasAs(gs || [])) if (t.img) usadas.add(t.img); };
    junta(this.grupos);
    try { junta(normalizar(lerJson(this.arqAntes, null)).grupos); } catch (e) { /* sem lista anterior */ }
    let saiu = 0;
    for (const nome of this.imagens()) {
      if (usadas.has(nome)) continue;
      const arq = path.join(this.pastaImg, nome + '.png');
      try { if (Date.now() - fs.statSync(arq).mtimeMs > 3600000) { fs.unlinkSync(arq); saiu++; } } catch (e) { /* fica para a próxima */ }
    }
    if (saiu) log('deck: ' + saiu + ' imagem(ns) de tecla sem uso saíram do disco');
  }
  padrao() { return this.trocar(copia(PADRAO), 'de volta ao padrão'); }
  anterior() {
    const r = normalizar(lerJson(this.arqAntes, null));
    if (!r.grupos.length) return { ok: false, erro: 'Não há versão anterior guardada.' };
    return this.trocar(r.grupos, 'de volta à versão anterior');
  }

  // Guarda o que uma resposta do helper do Resolve conta sobre o estado dele.
  absorver(r) {
    if (!r || typeof r !== 'object') return;
    if (r.aberto === false) {
      this.resolve = 'fechado'; this.apps.resolve = false; this.chaves = { cleanfeed: false, dual: false, timeline: false }; this.pagina = null; this.lidoEm = Date.now();
      this.opcoes = { proxy: null, cache: null, res: null }; this.linha = null;
      if (this.rd) { this.rdFim = { tipo: 'falha' }; this.avisar('O Resolve fechou durante o render.'); log('deck: o Resolve fechou durante o render'); }
      this.rd = null; this.prontos = null; this.naFila = null; this.pede = 0; this.regularRender();
      return;
    }
    const e = r.ok ? r : r.estado && typeof r.estado === 'object' ? r.estado : null;      // troca que falhou ainda traz o estado lido
    if (e && typeof e.dual === 'boolean') {
      this.resolve = 'aberto'; this.apps.resolve = true; this.lidoEm = Date.now();
      this.chaves = { cleanfeed: !!e.cleanFeed, dual: !!e.dual, timeline: !!e.timeline };
    } else if (r.aberto === true && /gerenciador de projetos/i.test(r.erro || '')) {
      this.resolve = 'gerente'; this.apps.resolve = true; this.chaves = { cleanfeed: null, dual: null, timeline: null }; this.pagina = null; this.lidoEm = Date.now();
      this.prontos = null; this.naFila = null; this.opcoes = { proxy: null, cache: null, res: null }; this.linha = null;
    }
  }

  /* ---------- teclas que falam com o Resolve pela API de scripts: páginas, salvar, cópia da timeline, quadro, render e layout ---------- */
  apiPronta() { return !!this.modResolve && typeof this.modResolve.api === 'function' && this.modResolve.temApi(); }
  temTipo(tipos) { return this.teclas().some(t => tipos.indexOf(ACOES[t.acao].tipo) >= 0); }
  // a lista tem tecla que usa a API? (o marcador é do tipo "feito", mas vai pelo menu)
  // (as teclas do menu Playback trocam pelo menu, mas a luz delas vem da API)
  usaApi() { return this.teclas().some(t => { const a = ACOES[t.acao]; return a.tipo === 'pagina' || a.tipo === 'render' || a.tipo === 'parar' || !!a.op || (a.tipo === 'feito' && !a.marca); }); }
  // chaves cuja luz vem do menu Workspace (Clean Feed, Dual Screen, Timeline cheia): as do menu Playback não entram
  temChaveMenu() { return this.teclas().some(t => ACOES[t.acao].tipo === 'chave' && !ACOES[t.acao].op); }
  // teclas cuja luz acompanha o que muda no próprio Resolve: página atual, render e as escolhas do menu Playback
  temLuzDaApi() { return this.teclas().some(t => { const a = ACOES[t.acao]; return a.tipo === 'pagina' || a.tipo === 'render' || a.tipo === 'parar' || !!a.op; }); }
  temRender() { return this.temTipo(['render', 'parar']); }
  // o que a leitura de estado pede à API: com tecla de render na lista, a fila vem junto
  lerEstado() { return this.temRender() ? this.modResolve.api('estado', 'fila') : this.modResolve.api('estado'); }
  // Guarda o que uma resposta do resolve-api.lua conta. Página só vale se for uma das oito; sem página = sem projeto na tela.
  absorverApi(r) {
    if (!r || typeof r !== 'object') return;
    // Se o Resolve está aberto ou fechado, quem diz é o abrir-app (conferido antes de toda chamada). A API dizer que não achou o
    // Resolve com a janela dele na tela quer dizer que ele ainda está carregando: cada tentativa leva 8 s, então as leituras esperam.
    if (r.aberto === false) { this.pagina = null; this.semApiAte = Date.now() + SEM_API; return; }
    // sem sinal de vida: o Resolve está tocando ou ocupado. Fica tudo como estava (a página não mudou) e a releitura descansa,
    // em vez de pendurar uma chamada nova a cada volta.
    if (r.motivo === 'sem-prova') { this.semProvaEm = Date.now(); this.semApiAte = this.semProvaEm + SEM_API; return; }
    if (r.aberto !== true) return;                       // prazo estourado ou resposta estragada: fica como estava
    this.apps.resolve = true; this.semApiAte = 0; this.vivoEm = Date.now();
    if (r.rend === true) this.rendEm = this.vivoEm;
    // durante um render não há página atual (medido), mas o Resolve está na Deliver: foi para lá sozinho ao começar
    this.pagina = PAGINAS.indexOf(r.pagina) >= 0 ? r.pagina : r.rend === true ? 'deliver' : null;
    // projeto e timeline na tela (a timeline só vem na leitura de estado: as outras respostas deixam a que estava)
    if (!this.pagina) { if (r.rend !== true) this.linha = null; }
    else {
      const antes = this.linha || { projeto: '', tl: '' };
      this.linha = { projeto: typeof r.projeto === 'string' ? texto(r.projeto, MAX_LINHA) : antes.projeto, tl: typeof r.timeline === 'string' && !tem(r, 'copia') ? texto(r.timeline, MAX_LINHA) : r.timeline === null ? '' : antes.tl };
    }
    // escolhas do menu Playback: só o que veio, e só valor conhecido
    for (const g of Object.keys(OPCOES)) if (typeof r[g] === 'string' && OPCOES[g].indexOf(r[g]) >= 0) this.opcoes[g] = r[g];
    this.absorverRender(r);
    if (!this.pagina || this.resolve === 'aberto') return;
    // há um projeto na tela. As chaves do menu só valem depois de lidas: se o estado vinha de "fechado", elas voltam a "não sei".
    if (this.resolve === 'fechado' || this.resolve === 'gerente') this.chaves = { cleanfeed: null, dual: null, timeline: null };
    this.resolve = 'aberto';
  }
  // Antes de uma tecla chamar a API: confere, sem custo, se o Resolve está aberto e fora do gerenciador de projetos. Fechado, a
  // chamada levaria 8 s para desistir; no gerenciador, salvar abriria uma janela e trocar de página abriria um projeto vazio (o
  // script também recusa, mas aqui a resposta é na hora). Devolve o que o abrir-app viu, ou null (e o aviso já foi dado).
  async resolveNaTela() {
    if (!this.apiPronta()) { this.avisar(this.modResolve && this.modResolve.motivoApi ? this.modResolve.motivoApi() : 'Esta tecla não está disponível neste agente.'); return null; }
    if (this.lendoPg) {
      await this.lendoPg;                                 // uma leitura da página em andamento termina antes
      // se ela acabou de dar com o Resolve tocando, a tecla não espera tudo de novo para dizer a mesma coisa
      if (Date.now() - this.semProvaEm < HA_POUCO) { this.avisar(OCUPADO); return null; }
    }
    const vr = await this.modApps.ver('resolve');
    if (!vr || !vr.ok) { this.avisar(vr && vr.erro || 'Não consegui ver se o Resolve está aberto.'); return null; }
    if (!vr.rodando) { this.absorver({ aberto: false }); this.avisar('O Resolve está fechado.'); return null; }
    if (!vr.janela) { this.avisar('O Resolve ainda está abrindo.'); return null; }
    if (/^Project Manager/i.test(vr.titulo || '')) { this.absorver({ ok: false, aberto: true, erro: 'gerenciador de projetos' }); this.avisar('Abra um projeto no Resolve primeiro.'); return null; }
    return vr;
  }
  // Tecla de página ou de "feito" (salvar, cópia, quadro, layout).
  async pelaApi(t, a) {
    const vr = await this.resolveNaTela();
    if (!vr) return;
    let r;
    if (a.tipo === 'pagina') r = await this.modResolve.api('pagina', a.pg);
    else if (a.quadro) r = await this.modResolve.quadro(a.quadro, this.pastaQuadros());
    else if (a.layout) r = await this.modResolve.layout(t.layout);
    else r = await this.modResolve.api(a.api, a.alvo);
    this.absorverApi(r);
    if (r.aberto === false) { this.avisar('O Resolve ainda não está pronto: tente de novo em instantes.'); return; }
    if (!r.ok) {
      // sem página atual com a janela de um projeto na tela: o mais comum é uma janela de diálogo aberta por cima
      this.avisar(r.motivo === 'sem-projeto' ? 'O Resolve não aceitou agora: veja se há uma janela aberta nele.' : r.erro || 'O Resolve não respondeu.');
      return;
    }
    if (a.tipo === 'pagina') {
      if (vr.naFrente) return;
      const f = await this.modApps.abrir('resolve');      // ele já está aberto: a janela só vem para a frente
      if (!f.ok) this.avisar('A página trocou, mas o Resolve não veio para a frente.');
      return;
    }
    this.confirmar(t, a.feito, this.dito(a, r, t));
    // um layout devolve junto Dual Screen, Timeline cheia e Clean Feed (medido): as luzes das chaves só valem depois de lidas de novo
    // (no fim desta tecla, se o Deck estiver na tela; o menu só é aberto com o Resolve na frente, como sempre)
    if (a.layout && this.temChaveMenu()) { this.chaves = { cleanfeed: null, dual: null, timeline: null }; this.adiarChaves(); }
    // a cópia mudou de timeline (nova versão, ou cópia de segurança que não voltou): a linha de estado acompanha
    if (a.api === 'copia' && this.linha && typeof r.copia === 'string' && (a.alvo === 'versao' || r.voltou === false)) this.linha.tl = texto(r.copia, MAX_LINHA);
    // cópia de segurança que não voltou para a original: a cópia existe, mas a linha de estado não pode dizer que está tudo certo
    if (a.api === 'copia' && a.alvo === 'seguranca' && r.voltou === false) this.avisar('A cópia foi criada, mas o Resolve ficou nela: volte para a timeline original.');
  }
  // O que a linha de estado diz depois de uma tecla "feito" da API. Com a privacidade ligada, sem nome de projeto, de timeline nem timecode.
  dito(a, r, t) {
    const priv = this.privado();
    if (a.layout) return priv ? a.ditoPrivado : a.dito + ': ' + texto(t.layout, MAX_LAYOUT);
    if (a.quadro) return priv || typeof r.timecode !== 'string' ? 'Quadro exportado' : 'Quadro ' + a.quadro.toUpperCase() + ' de ' + texto(r.timecode, 14) + ' exportado';
    if (a.api === 'copia') return priv || typeof r.copia !== 'string' ? a.ditoPrivado : a.dito + ': ' + texto(r.copia, 100);
    const nome = !priv && typeof r.projeto === 'string' ? texto(r.projeto, 60) : '';
    return a.dito + (nome ? ': ' + nome : '');
  }
  // Tecla de marcador: vai pelo menu Mark do Resolve (resolve.js, marcar), não pela API, e por isso funciona com a timeline tocando.
  // O helper confere sozinho se o Resolve está aberto, num projeto e sem janela de diálogo, e traz a janela dele para a frente.
  async peloMenu(t, a) {
    if (typeof this.modResolve.marcar !== 'function') { this.avisar('Esta tecla não está disponível neste agente.'); return; }
    if (await this.aindaRenderiza()) { this.avisar(RENDENDO); return; }
    const r = await this.modResolve.marcar(a.marca);
    this.absorver(r);
    if (r && r.motivo === 'rendendo') this.verRender();
    if (!r || !r.ok) { this.avisar(this.resolve === 'gerente' ? 'Abra um projeto no Resolve primeiro.' : r && r.erro || 'O Resolve não respondeu.'); return; }
    this.apps.resolve = true;
    this.confirmar(t, a.feito, a.dito);
  }
  // Tecla do menu Playback (proxy, cache, resolução de reprodução): escolhe um item ou alterna, pelo menu, e por isso funciona com a
  // timeline tocando. O helper lê antes, só aciona se for preciso, confere depois e conta como ficou: é o que acende a luz na hora
  // (a leitura seguinte da API confirma).
  async pelaOpcao(a) {
    if (typeof this.modResolve.opcao !== 'function') { this.avisar('Esta tecla não está disponível neste agente.'); return; }
    if (this.lendoPg) await this.lendoPg;                  // uma leitura em andamento traria a escolha antiga por cima da nova
    if (await this.aindaRenderiza()) { this.avisar(RENDENDO); return; }
    const r = await this.modResolve.opcao(a.op, a.valor || 'alternar');
    this.absorver(r);
    if (r && r.motivo === 'rendendo') this.verRender();
    if (!r || !r.ok) {
      const erro = r && r.erro || 'O Resolve não respondeu.';
      // medido: o Render Cache só se troca nas páginas Edit e Color
      this.avisar(this.resolve === 'gerente' ? 'Abra um projeto no Resolve primeiro.' : a.op === 'cache' && /^Nesta página/.test(erro) ? 'Nesta página o Resolve não troca o Render Cache: use Edit ou Color.' : erro);
      return;
    }
    this.apps.resolve = true;
    // o menu respondeu: há um projeto na tela. Se o estado vinha de "fechado", as luzes das chaves voltam a "não sei" até serem lidas.
    if (this.resolve !== 'aberto') { this.resolve = 'aberto'; this.chaves = { cleanfeed: null, dual: null, timeline: null }; this.lidoEm = 0; }
    if (OPCOES[a.op].indexOf(r.valor) < 0) { this.avisar('O Resolve não disse como ficou.'); return; }
    this.opcoes[a.op] = r.valor;
    this.avisar(OP_DITO[a.op][r.valor], true);
  }
  // Tecla de atalho: manda um atalho de teclado. Com um programa escolhido (o Resolve), a janela dele vem para a frente
  // antes e o helper só manda se ela chegou lá; com o programa fechado a tecla avisa e não abre nada.
  // A janela do Claude nunca recebe atalho (ver atalho.js).
  async peloAtalho(t) {
    if (!this.modAtalho) { this.avisar('Atalhos de teclado não estão disponíveis neste agente.'); return; }
    if (t.para) {
      const v = await this.modApps.ver(t.para);
      if (!v || !v.ok) { this.avisar(v && v.erro || 'Não consegui ver se o programa está aberto.'); return; }
      if (!v.janela) { this.avisar((t.para === 'resolve' ? 'O Resolve' : 'O ' + APPS[t.para]) + ' está fechado: o atalho não foi enviado.'); return; }
      if (!v.naFrente) {
        const f = await this.modApps.abrir(t.para);
        if (!f || !f.ok) { this.avisar(f && f.erro || 'Não consegui trazer a janela para a frente.'); return; }
      }
    }
    const r = await this.modAtalho.enviar(t.teclas, t.para || '');
    if (!r || !r.ok) this.avisar(r && r.erro || 'O atalho não foi enviado.');
  }
  // Tecla de chave (Clean Feed, Dual Screen, Timeline cheia): o helper lê o estado de verdade no menu Workspace e inverte.
  async pelaChave(a) {
    if (await this.aindaRenderiza()) { this.avisar(RENDENDO); return; }
    const r = await this.modResolve.alternar(a.alvo);
    this.absorver(r);
    if (!r.ok) this.avisar(r.erro || 'O Resolve não respondeu.');
    if (r.motivo === 'rendendo') this.verRender();
  }

  /* ---------- render: a tecla que manda renderizar, o andamento e a tecla que para ---------- */
  // O que uma resposta da API conta sobre o render: se o Resolve está renderizando e, quando a fila veio junto, qual é o item atual
  // e quanto há para renderizar. Só acompanha se a lista tem tecla de render.
  absorverRender(r) {
    if (typeof r.rend !== 'boolean' || !this.temRender()) return;
    const fila = Array.isArray(r.fila) ? r.fila.filter(j => j && typeof j === 'object' && typeof j.id === 'string') : null;
    if (fila) { this.prontos = fila.filter(j => A_RENDERIZAR.indexOf(j.st) >= 0).length; this.naFila = fila.length; }
    if (r.rend) {
      if (!this.rd) {
        if (Date.now() < this.rdSurdoAte) return;        // acabou de ser parado pela tecla: o Resolve ainda está parando
        this.rd = { ids: null, n: 0, i: 0, pct: 0, faltaMs: null, baseEm: Date.now(), nome: '', tl: '', atual: '', vistos: [] };
        this.rdFim = null; clearTimeout(this.tParado);
        log('deck: o Resolve está renderizando (não começou por uma tecla daqui)');
      }
      this.rd.duvida = false;
      if (fila) this.acompanhar(fila);
      this.regularRender();
    } else if (this.rd) {
      if (fila) this.fimDoRender(fila); else this.verRender();      // acabou; se esta resposta veio sem a fila, uma leitura com ela diz como
    }
  }
  // Atualiza o item em andamento a partir da fila. O Resolve só muda a porcentagem e o tempo que falta a cada ~10 s (medido): a base
  // da contagem (baseEm) só anda quando o número muda, para o painel poder contar os segundos no intervalo.
  acompanhar(fila) {
    const rd = this.rd, j = fila.find(x => x.st === 'Rendering');
    if (!j) return;                                      // entre um item e o seguinte: fica o que estava
    if (rd.ids && rd.ids.indexOf(j.id) < 0) { rd.ids = null; rd.n = 0; rd.vistos = []; }      // já não é o render que a tecla mandou (alguém parou e começou outro no Resolve)
    if (rd.vistos.indexOf(j.id) < 0) rd.vistos.push(j.id);
    const pct = Math.max(0, Math.min(100, Math.round(Number(j.pct) || 0)));
    const falta = pct > 0 && typeof j.falta === 'number' && j.falta >= 0 ? j.falta : null;      // em 0% o Resolve ainda não tem estimativa
    if (j.id !== rd.atual || pct !== rd.pct || falta !== rd.faltaMs) rd.baseEm = Date.now();
    rd.atual = j.id; rd.pct = pct; rd.faltaMs = falta;
    rd.i = rd.ids ? rd.ids.indexOf(j.id) + 1 : rd.vistos.length;
    rd.nome = texto(j.nome, 40); rd.tl = texto(j.tl, 40);
  }
  // O render acabou (a API disse que o Resolve não está mais renderizando). Como acabou, quem diz é a fila: os itens que a tecla
  // mandou ou, num render começado no Resolve, os que foram vistos renderizando. Sem nenhum item visto, não há o que afirmar.
  fimDoRender(fila) {
    const rd = this.rd; if (!rd) return;
    const ids = rd.ids || rd.vistos, meus = fila.filter(j => ids.indexOf(j.id) >= 0);
    const falhas = meus.filter(j => j.st === 'Failed').length, feitos = meus.filter(j => j.st === 'Complete');
    // ainda há item sem estado final (pronto para renderizar, ou "renderizando"): pode ser o intervalo entre um item e o seguinte.
    // A leitura seguinte confirma antes de dizer que parou.
    if (meus.some(j => ['Complete', 'Failed', 'Cancelled'].indexOf(j.st) < 0) && !rd.duvida) { rd.duvida = true; return; }
    this.rd = null; this.pede = 0; clearTimeout(this.tPede); this.regularRender();
    if (!meus.length) log('deck: o render acabou sem nenhum item acompanhado');
    else if (falhas) {
      this.rdFim = { tipo: 'falha' };
      this.avisar('O render falhou' + (meus.length > 1 ? ' em ' + quantos(falhas) + ' de ' + meus.length : '') + ': veja a fila na página Deliver do Resolve.');
      log('deck: render com falha (' + falhas + ' de ' + meus.length + ')');
    } else if (feitos.length < meus.length) {
      this.marcarParado('O render foi parado no Resolve.');
      log('deck: render parado no Resolve (' + feitos.length + ' de ' + meus.length + ' concluídos)');
    } else {
      const ms = feitos.reduce((soma, j) => soma + (typeof j.ms === 'number' && j.ms > 0 ? j.ms : 0), 0);
      this.rdFim = { tipo: 'pronto' };
      this.avisar('Render concluído: ' + quantos(feitos.length) + (ms ? ' em ' + relogio(ms) : ''), true);
      log('deck: render concluído (' + quantos(feitos.length) + (ms ? ', ' + relogio(ms) : '') + ')');
      this.emit('comemorar');                            // servidor.js repassa ao painel: o Cosmo comemora, com o Deck na tela ou não
    }
    this.contar();
  }
  marcarParado(recado) {
    this.rdFim = { tipo: 'parado' }; this.avisar(recado, true);
    clearTimeout(this.tParado);
    this.tParado = setTimeout(() => { if (this.rdFim && this.rdFim.tipo === 'parado') { this.rdFim = null; this.contar(); } }, PARADO);
    if (this.tParado.unref) this.tParado.unref();
  }
  esquecerRender() {
    clearTimeout(this.tPede); clearTimeout(this.tParado);
    this.rd = null; this.rdFim = null; this.prontos = null; this.naFila = null; this.pede = 0; this.regularRender();
  }
  // Enquanto há um render conhecido em andamento, ele é relido de tempos em tempos (ver RD_PERTO e RD_LONGE). Sem render, nada roda.
  regularRender() {
    const ms = !this.rd || !this.apiPronta() ? 0 : this.vendo > 0 ? this.rdPerto : this.rdLonge;
    if (ms === this.rdMs) return;
    clearInterval(this.tRd); this.tRd = null; this.rdMs = ms;
    if (ms) { this.tRd = setInterval(() => this.verRender(), ms); if (this.tRd.unref) this.tRd.unref(); }
  }
  // Relê o render e a fila. Não pergunta antes se o Resolve está aberto: se ele fechar no meio do render, a API diz (leva uns 8 s,
  // uma vez só) e o acompanhamento acaba.
  verRender() {
    if (this.lendoRd) return this.lendoRd;
    if (!this.apiPronta() || !this.temRender()) return Promise.resolve(false);
    const retrato = () => JSON.stringify([this.rd && [this.rd.i, this.rd.n, this.rd.pct, this.rd.faltaMs, this.rd.atual], this.rdFim, this.prontos, this.naFila, this.pagina, this.avisoEm]), antes = retrato();
    this.lendoRd = this.modResolve.api('estado', 'fila').then(r => {
      this.lendoRd = null;
      if (r && r.aberto === false && this.rd) this.absorver({ aberto: false });      // o Resolve fechou no meio do render
      else this.absorverApi(r);
      if (retrato() !== antes) this.contar();
      return true;
    }).catch(e => { this.lendoRd = null; log('deck: erro ao reler o render', e && e.message || String(e)); return false; });
    return this.lendoRd;
  }
  // Com um render conhecido em andamento, uma pergunta curta à API confirma se ele continua (pode ter acabado há instantes).
  // É o que as teclas do menu (chaves e marcador) perguntam antes de tentar: durante o render o menu não atende e levaria 3 s para falhar.
  async aindaRenderiza() {
    if (!this.rd) return false;
    await this.verRender();
    return !!this.rd;
  }
  // Toque que se resolve na hora, sem chamar o Resolve: dispensar o "Pronto", avisar que já está renderizando, armar o Parar.
  // Devolve false quando a tecla precisa mesmo falar com o Resolve.
  toqueDeRender(t, a) {
    if (a.tipo === 'render') {
      if (this.rd) { this.avisar('Já está renderizando: ' + this.rd.pct + '%.'); return true; }
      if (this.rdFim) { clearTimeout(this.tParado); this.rdFim = null; return true; }
      return false;
    }
    if (a.tipo !== 'parar' || !this.rd || this.pede === t.id) return false;
    this.armar(t);
    return true;
  }
  armar(t) {
    this.pede = t.id; clearTimeout(this.tPede);
    this.tPede = setTimeout(() => { if (this.pede) { this.pede = 0; this.contar(); } }, PEDE);
    if (this.tPede.unref) this.tPede.unref();
  }
  // Tecla Render, sem render em andamento: manda o que está pronto ou parado na fila. Quem escolhe os itens é o script, que nunca
  // manda a fila inteira nem uma lista vazia.
  async pelaRender() {
    const vr = await this.resolveNaTela();
    if (!vr) return;
    const r = await this.modResolve.api('render');
    const ids = r.ok && Array.isArray(r.iniciados) ? r.iniciados.filter(x => typeof x === 'string' && x) : [];
    if (ids.length) {
      this.rd = { ids, n: ids.length, i: 1, pct: 0, faltaMs: null, baseEm: Date.now(), nome: '', tl: '', atual: '', vistos: [] };
      this.rdFim = null; this.rdSurdoAte = 0; clearTimeout(this.tParado);
    }
    this.absorverApi(r);
    if (r.aberto === false) { this.avisar('O Resolve ainda não está pronto: tente de novo em instantes.'); return; }
    if (!r.ok) {
      if (r.motivo === 'fila-vazia') { this.prontos = 0; if (typeof r.total === 'number') this.naFila = r.total; }
      if (r.motivo === 'rendendo') { await this.verRender(); this.avisar(this.rd ? 'Já está renderizando: ' + this.rd.pct + '%.' : RENDENDO); return; }
      this.avisar(r.motivo === 'sem-projeto' ? 'O Resolve não aceitou agora: veja se há uma janela aberta nele.' : r.erro || 'O Resolve não respondeu.');
      return;
    }
    if (!ids.length) { this.avisar('O Resolve não disse o que começou a renderizar.'); return; }
    this.regularRender();
    this.avisar('Render iniciado (' + quantos(ids.length) + '): o Resolve foi para a página Deliver', true);
    log('deck: render iniciado pela tecla (' + quantos(ids.length) + ')');
  }
  // Tecla Parar. Com um render conhecido, o primeiro toque só arma (toqueDeRender) e é o segundo que chega aqui. Sem render conhecido,
  // pode haver um que começou no Resolve e ainda não foi visto: uma leitura diz, e aí a tecla arma.
  async pelaParar(t) {
    const armada = this.pede === t.id;
    this.pede = 0; clearTimeout(this.tPede);
    const vr = await this.resolveNaTela();
    if (!vr) return;
    if (!armada) {
      const e = await this.modResolve.api('estado', 'fila');
      this.absorverApi(e);
      if (e.motivo === 'sem-prova') { this.avisar(OCUPADO); return; }
      if (!this.rd) { this.avisar('Não há render em andamento.'); return; }
      this.armar(t);
      return;
    }
    const rd = this.rd;
    const r = await this.modResolve.api('render-parar');
    if (!r.ok) {
      this.absorverApi(r);
      if (r.motivo !== 'sem-render') this.avisar(r.erro || 'O Resolve não respondeu.');      // se já tinha acabado, a leitura que absorverApi pediu diz como
      return;
    }
    const fila = Array.isArray(r.fila) ? r.fila : [], j = rd ? fila.find(x => x && x.id === rd.atual) : null;
    const pct = j && typeof j.pct === 'number' ? Math.max(0, Math.min(100, Math.round(j.pct))) : rd ? rd.pct : 0;
    this.rd = null; this.rdSurdoAte = Date.now() + SURDO; this.regularRender();
    this.absorverApi(r);                                   // a fila que veio junto acerta quantos itens ficaram para renderizar
    this.marcarParado('Render parado em ' + pct + '%' + (rd && rd.n > 1 ? ' (item ' + rd.i + ' de ' + rd.n + ')' : '') + '. O arquivo incompleto fica na pasta.');
    log('deck: render parado pela tecla em ' + pct + '%');
  }
  // Para o controle do PC: os nomes dos layouts salvos no Resolve, para escolher sem digitar. Só lê.
  async layouts() {
    if (!this.apiPronta()) return { ok: false, erro: this.modResolve && this.modResolve.motivoApi ? this.modResolve.motivoApi() : 'Resolve não disponível neste agente.' };
    const vr = await this.modApps.ver('resolve');
    if (!vr || !vr.ok) return { ok: false, erro: vr && vr.erro || 'Não consegui ver se o Resolve está aberto.' };
    if (!vr.rodando) return { ok: false, erro: 'O Resolve está fechado: abra um projeto nele e leia de novo.' };
    if (!vr.janela) return { ok: false, erro: 'O Resolve ainda está abrindo.' };
    if (/^Project Manager/i.test(vr.titulo || '')) return { ok: false, erro: 'Abra um projeto no Resolve primeiro.' };
    const r = await this.modResolve.api('layouts');
    if (!r.ok) return { ok: false, erro: r.erro || 'O Resolve não respondeu.' };
    // nome que a tecla não conseguiria guardar (comprido demais, ou com espaço nas pontas) fica de fora
    return { ok: true, layouts: (Array.isArray(r.layouts) ? r.layouts : []).filter(n => typeof n === 'string' && nomeLayout(n) === n).slice(0, 40) };
  }

  // Confirmação de uma tecla "feito": a etiqueta dela mostra o texto por um instante e a linha de estado diz o que foi feito.
  confirmar(t, tx, dito) {
    clearTimeout(this.tFeito);
    this.feito = { n: t.id, tx: texto(tx, 12) || 'Feito' };
    if (dito) this.avisar(dito, true);
    this.tFeito = setTimeout(() => { this.feito = null; this.contar(); }, CONFIRMA);
    if (this.tFeito.unref) this.tFeito.unref();
  }
  // Um painel pôs o Deck na tela (+1) ou tirou (-1): servidor.js conta por conexão. Enquanto alguém olha e a lista tem
  // tecla de página, a página do Resolve é relida a cada VIGIA, para a luz acompanhar quem troca de página no próprio Resolve.
  assistir(delta) { this.vendo = Math.max(0, this.vendo + (delta > 0 ? 1 : -1)); this.regularVigia(); this.regularRender(); }
  regularVigia() {
    const quer = this.vendo > 0 && this.disponivel() && this.apiPronta() && this.temLuzDaApi();
    // com o Resolve fechado não há página para ler: só uma em cada quatro voltas confere se ele abriu.
    // com um render em andamento quem lê é o acompanhamento do render (verRender), que traz a página junto
    if (quer && !this.vigia) { this.vigia = setInterval(() => { if (this.rd || (this.resolve === 'fechado' && ++this.pulo % 4)) return; this.lerPagina(); }, this.vigiaMs); if (this.vigia.unref) this.vigia.unref(); }
    else if (!quer && this.vigia) { clearInterval(this.vigia); this.vigia = null; }
  }
  // Relê só a página. Não abre menu nem mexe em janela: são duas chamadas curtas (o Resolve está aberto? em que página?).
  // visto = o que o abrir-app acabou de dizer do Resolve (para não perguntar de novo); mesmoAssim = pergunta à API mesmo dentro do
  // descanso de SEM_API (é a pergunta de lerChaves, feita só quando o Deck entra na tela).
  lerPagina(visto, mesmoAssim) {
    if (this.lendoPg || this.lendo || this.ocupada || !this.disponivel() || !this.apiPronta()) return Promise.resolve(false);
    const retrato = () => JSON.stringify([this.pagina, this.resolve, this.apps.resolve, this.chaves, this.prontos, this.naFila, this.rd && [this.rd.i, this.rd.pct, this.rd.faltaMs], this.rdFim, this.opcoes, this.linha]), antes = retrato(), lido = this.lidoEm;
    this.lendoPg = (async () => {
      try {
        const vr = visto || await this.modApps.ver('resolve');
        if (vr && vr.ok) {
          if (!vr.rodando) this.absorver({ aberto: false });
          else if (!vr.janela) this.pagina = null;
          else if (/^Project Manager/i.test(vr.titulo || '')) this.absorver({ ok: false, aberto: true, erro: 'gerenciador de projetos' });
          else if (mesmoAssim || Date.now() >= this.semApiAte) this.absorverApi(await this.lerEstado());
        }
      } catch (e) { log('deck: erro ao ler a página do Resolve', e && e.message || String(e)); }
      this.lidoEm = lido;                                  // esta leitura é só da página: a leitura completa (ler) continua com o prazo dela
      this.lendoPg = null;
      if (retrato() !== antes) this.contar();
      return true;
    })();
    return this.lendoPg;
  }

  // Tecla apertada no painel. De fora vêm só dois números: o da tecla e o da versão da lista que o painel
  // está mostrando. Se a lista mudou desde então, o toque não vale (a tecla pode ter virado outra coisa)
  // e o painel recebe a lista nova.
  apertar(n, quem, rev) {
    const t = typeof n === 'number' && Number.isInteger(n) ? this.tecla(n) : null;
    if (!t || typeof rev !== 'number') return Promise.resolve(false);
    if (rev !== this.rev) { this.contar(); return Promise.resolve(false); }
    const a = ACOES[t.acao];
    if (a.tipo === 'pasta') return Promise.resolve(false);      // pasta abre no próprio painel: aqui não há o que fazer
    if (!this.disponivel()) { this.avisar(this.motivo()); this.contar(); return Promise.resolve(false); }
    if (this.ocupada) return Promise.resolve(false);                                                       // uma tecla por vez
    if (a.tipo !== 'toque' && Date.now() - this.fimEm < FOLGA) return Promise.resolve(false);
    if (this.toqueDeRender(t, a)) {
      log('deck: tecla ' + t.id + ' (' + t.nome + ') apertada por ' + String(quem || '?').slice(0, 12) + (this.pede === t.id ? ' (espera o segundo toque)' : ''));
      this.fimEm = Date.now(); this.contar();
      return Promise.resolve(true);
    }
    // O Deck acabou de entrar na tela e o estado ainda está sendo lido (com chaves na lista, isso abre o menu do Resolve por um
    // instante): o toque não se perde. A tecla já aparece ocupada no painel e age quando a leitura acabar, se a lista ainda for a
    // mesma. Enquanto ela espera, as outras são ignoradas, como com qualquer tecla em andamento.
    const espera = a.tipo !== 'toque' && this.lendo ? this.fimLer : null;
    this.ocupada = t.id; this.aviso = ''; this.avisoBom = false; this.feito = null;
    this.fazendo = a.tipo === 'pagina' ? 'Indo…' : a.tipo === 'render' ? 'Iniciando…' : a.tipo === 'parar' ? (this.pede === t.id ? 'Parando…' : '') : a.fazendo || '';
    this.contar();
    log('deck: tecla ' + t.id + ' (' + t.nome + ') apertada por ' + String(quem || '?').slice(0, 12) + (espera ? ' (espera a leitura do estado)' : ''));
    const agir = () => {
      if (a.op) return this.pelaOpcao(a);
      if (a.tipo === 'chave') return this.pelaChave(a);
      if (a.tipo === 'render') return this.pelaRender();
      if (a.tipo === 'parar') return this.pelaParar(t);
      if (a.marca) return this.peloMenu(t, a);
      if (a.tipo === 'pagina' || a.tipo === 'feito') return this.pelaApi(t, a);
      if (a.midia) {
        return this.modMidia ? this.modMidia.tocar(a.midia).then(r => { if (!r.ok) this.avisar(r.erro || 'A tecla de mídia não funcionou.'); })
          : Promise.resolve().then(() => this.avisar('Teclas de mídia não disponíveis neste agente.'));
      }
      if (a.atalho) return this.peloAtalho(t);
      if (a.destino) {
        return this.modApps.abrirDestino(a.destino, t.destino).then(r => {
          if (!r.ok) this.avisar(r.erro || 'Não consegui abrir.');
          // "chamou": o Windows aceitou o pedido, mas nenhuma janela nova apareceu a tempo
          else if (r.acao === 'chamou') this.avisar(a.destino === 'pasta' ? 'Pedi ao Windows para abrir a pasta.' : 'Pedi ao Windows para abrir o arquivo.', true);
        });
      }
      if (a.caminho) {
        return this.modApps.abrirCaminho(t.caminho).then(r => {
          if (!r.ok) { this.avisar(r.erro || 'Não consegui abrir.'); return; }
          // "chamou": o programa foi chamado, mas a janela dele não apareceu (abre por outro processo, demora ou fica na bandeja)
          this.progs[t.id] = r.acao === 'chamou' ? r.rodando === true : true;
        });
      }
      return this.modApps.abrir(a.app).then(r => {
        if (!r.ok) { this.avisar(r.erro || 'Não consegui abrir.'); return; }
        this.apps[a.app] = true;
        if (a.app !== 'resolve') return;
        // o Resolve acabou de abrir ou de vir para a frente: as chaves só valem depois de lidas de novo
        const gerente = /^Project Manager/i.test(r.titulo || '');
        if (gerente || r.acao === 'abriu' || this.resolve !== 'aberto') { this.resolve = gerente ? 'gerente' : '?'; this.chaves = { cleanfeed: null, dual: null, timeline: null }; this.pagina = null; this.lidoEm = 0; }
      });
    };
    // depois da espera a lista pode ter sido trocada pelo controle (a tecla pode ter virado outra coisa): aí o toque não vale
    let valeu = true;
    const feito = !espera ? agir() : espera.then(() => {
      if (rev === this.rev && this.disponivel()) return agir();
      valeu = false;
      log('deck: tecla ' + t.id + ' não agiu: a lista mudou durante a leitura do estado');
    });
    return feito.catch(e => { this.avisar('O comando falhou.'); log('deck: erro na tecla ' + t.id, e && e.message || String(e)); })
      .then(() => {
        this.ocupada = 0; this.fazendo = ''; if (a.tipo !== 'toque' && valeu) this.fimEm = Date.now(); this.contar();
        // a leitura das chaves que deu lugar a esta tecla é retomada agora (se a própria tecla já trouxe o estado, ler() não repete)
        if (this.devoLer) { this.devoLer = false; if (this.vendo > 0) this.ler(); }
        return valeu;
      });
  }

  // O painel abriu a página do Deck: confere o que dá para conferir sem atrapalhar, e só o que a lista usa.
  // Ver se os apps estão abertos não mexe em janela nenhuma. Já ler as chaves abre o menu Workspace do Resolve
  // por um instante, então isso só acontece com o Resolve na frente (se ele está atrás, ninguém mexeu nele agora
  // e trazê-lo para a frente roubaria o foco do que você está usando). A tecla em si sempre lê antes de trocar.
  async ler() {
    if (this.abrindo || this.lendo || this.ocupada || !this.disponivel()) return false;
    if (Date.now() - this.lidoEm < VALIDADE) return false;
    this.abrindo = true;
    let comMenu = null, querPagina = false;
    const soltar = this.segurar();      // primeiro trecho: só conferências rápidas, que não mexem em janela nenhuma
    try {
      const todas = this.teclas(), usa = id => todas.some(t => t.acao === id), temChave = this.temChaveMenu();
      const temApi = this.apiPronta() && this.usaApi();      // teclas que falam com o Resolve pela API de scripts
      if (usa('app:claude')) {
        const vc = await this.modApps.ver('claude');
        if (vc && vc.ok) this.apps.claude = !!vc.rodando;
      }
      if (usa('app:resolve') || temChave || temApi) {
        const vr = await this.modApps.ver('resolve');
        if (vr && vr.ok) {
          this.apps.resolve = !!vr.rodando;
          if (!vr.rodando) this.absorver({ aberto: false });
          else if (!vr.janela) { if (this.resolve === 'fechado') this.resolve = '?'; this.pagina = null; }
          else if (/^Project Manager/i.test(vr.titulo || '')) this.absorver({ ok: false, aberto: true, erro: 'gerenciador de projetos' });
          else {
            if (this.resolve === 'fechado' || this.resolve === 'gerente') { this.resolve = '?'; this.chaves = { cleanfeed: null, dual: null, timeline: null }; }
            // as chaves (menu Workspace) e a página atual (API) são lidas logo abaixo, já fora deste trecho: com o Resolve tocando
            // a API leva 2,5 s para desistir e o menu, uns 6 s, e enquanto um trecho destes corre as teclas esperam
            if (vr.naFrente && temChave) comMenu = vr;
            else querPagina = temApi && Date.now() >= this.semApiAte;
          }
        }
      }
      const progs = todas.filter(t => t.caminho);
      if (progs.length) {
        const rodando = await this.modApps.rodando(progs.map(t => t.caminho));
        if (rodando) progs.forEach((t, i) => { this.progs[t.id] = rodando[i] === true; });
      }
      this.lidoEm = Date.now();
    } catch (e) { log('deck: erro ao ler o estado', e && e.message || String(e)); }
    soltar();
    try {
      // com uma tecla esperando, nenhuma das duas começa: a tecla passa na frente
      if (comMenu) await this.lerChaves(comMenu);
      else if (querPagina) await this.lerPagina();
    } catch (e) { log('deck: erro ao ler as chaves ou a página', e && e.message || String(e)); }
    this.abrindo = false;
    return true;
  }

  // Começa um trecho da leitura em que as teclas esperam (ver apertar) e devolve a função que o encerra.
  segurar() {
    let solta;
    this.lendo = true; this.fimLer = new Promise(ok => { solta = ok; });
    return () => { this.lendo = false; solta(); this.contar(); };
  }

  // As luzes das chaves vêm do menu Workspace do Resolve. Abrir esse menu com a timeline tocando leva uns 6 s (medido em 09/12/2026),
  // com o menu aberto por cima da reprodução e as teclas esperando. Por isso, antes, uma pergunta curta à API de scripts (a mesma
  // leitura da página, que não segura as teclas): se o Resolve não der sinal de vida (tocando ou ocupado), o menu não é aberto e as
  // luzes ficam como estavam. Sem a API neste agente, o menu é lido direto, como sempre foi.
  async lerChaves(vr) {
    if (this.apiPronta()) {
      const t0 = Date.now();
      await (this.lendoPg || this.lerPagina(vr, true));
      if (this.ocupada) { this.adiarChaves(); return; }      // uma tecla chegou nesse meio-tempo: ela passa na frente
      if (this.vivoEm < t0) {
        log('deck: o Resolve não respondeu (tocando ou ocupado): o menu das chaves não foi aberto');
        this.lidoEm = 0;                                     // a próxima vez que o Deck entrar na tela tenta de novo
        return;
      }
      // renderizando, o submenu do Workspace não abre (medido: 3 s até desistir, com as teclas esperando): as luzes ficam como estavam
      if (this.rendEm >= t0) { this.lidoEm = 0; return; }
    }
    if (this.lendo || this.ocupada) { this.adiarChaves(); return; }
    const soltar = this.segurar();
    try { this.absorver(await this.modResolve.estado()); } catch (e) { log('deck: erro ao ler as chaves', e && e.message || String(e)); }
    soltar();
  }
  // A leitura das chaves deu lugar a uma tecla: fica para quando a tecla acabar (ver o fim de apertar), se o Deck ainda estiver na tela.
  adiarChaves() { this.lidoEm = 0; this.devoLer = true; }
}

// (o nome de um layout cabe no limite que o controle mostra)
if (LIMITE.layout !== MAX_LAYOUT) throw new Error('deck: limite do nome de layout fora de passo');
// tecla que abre pasta ou arquivo, ou que manda atalho, é sempre de toque (sem luz): o painel não tem estado para mostrar
for (const id of Object.keys(ACOES)) {
  const a = ACOES[id];
  if ((a.destino || a.atalho) && a.tipo !== 'toque') throw new Error('deck: tipo errado na tecla ' + id);
  if (a.destino && ['pasta', 'arquivo'].indexOf(a.destino) < 0) throw new Error('deck: destino fora da lista em ' + id);
}
// toda tecla do menu Playback aponta para um grupo e um valor que o resolve.js conhece, e tem o que dizer depois da troca
for (const id of Object.keys(ACOES)) {
  const a = ACOES[id];
  if (!a.op) continue;
  if (!tem(OPCOES, a.op) || !tem(OP_LIGADA, a.op) || !tem(OP_DITO, a.op) || (a.valor !== undefined && OPCOES[a.op].indexOf(a.valor) < 0)) throw new Error('deck: tecla do menu Playback fora da lista em ' + id);
  if (OPCOES[a.op].some(v => !tem(OP_DITO[a.op], v))) throw new Error('deck: falta o recado de um valor de ' + a.op);
  if ((a.valor === undefined) !== (a.tipo === 'chave')) throw new Error('deck: tipo errado na tecla ' + id);
}
// toda cor de marcador do catálogo existe no resolve.js (que confere de novo antes de chamar o helper)
for (const id of Object.keys(ACOES)) if (ACOES[id].marca && !tem(CORES, ACOES[id].marca)) throw new Error('deck: cor de marcador fora da lista em ' + id);

module.exports = { Deck, ACOES, ICONES, PADRAO, LIMITE, normalizar, todasAs };
