/* Desenhos dos ícones das teclas do Deck: 48×48, traço na cor do texto ("ch" = área cheia, "fi" = traço fino).
   Usado pelo painel (painel.js) e pelo controle do PC (admin.html).
   Quais ícones uma tecla pode ter é o agente que diz (agente\deck.js, ICONES): cada id de lá tem o desenho aqui, e o teste confere. */
window.DeckIcones = {
  cleanfeed: '<rect x="5" y="8" width="38" height="25" rx="3"/><path d="M24 33v6M15 40h18"/><rect class="ch" x="11" y="14" width="26" height="13" rx="1.2"/>',
  dual: '<rect x="3" y="12" width="19" height="15" rx="2.5"/><rect x="26" y="12" width="19" height="15" rx="2.5"/><path d="M12.5 27v6M7.5 34h10M35.5 27v6M30.5 34h10"/>',
  timeline: '<rect x="5" y="8" width="38" height="25" rx="3"/><path d="M24 33v6M15 40h18"/><path class="fi" d="M11 15.5h9M24 15.5h13M11 20.5h16M31 20.5h6M11 25.5h6M21 25.5h16"/>',
  resolve: '<rect x="6" y="20" width="36" height="20" rx="3"/><rect x="6" y="8" width="36" height="8" rx="2"/><path class="fi" d="M15 8l-4 8M24 8l-4 8M33 8l-4 8"/><path class="ch" d="M21 25.5l8.5 4.5-8.5 4.5z"/>',
  claude: '<path d="M10 7h28a5 5 0 0 1 5 5v15a5 5 0 0 1-5 5H24l-9.5 8.5V32H10a5 5 0 0 1-5-5V12a5 5 0 0 1 5-5z"/><path class="ch" d="M24 11l2.3 6.2 6.2 2.3-6.2 2.3L24 28l-2.3-6.2-6.2-2.3 6.2-2.3z"/>',
  app: '<rect x="6" y="9" width="36" height="30" rx="4"/><path d="M6 18h36"/><circle class="ch" cx="12" cy="13.5" r="1.5"/><circle class="ch" cx="17.5" cy="13.5" r="1.5"/>',
  pasta: '<path d="M5 14a3 3 0 0 1 3-3h10l4 5h18a3 3 0 0 1 3 3v17a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z"/>',
  navegador: '<circle cx="24" cy="24" r="17"/><path class="fi" d="M7 24h34M24 7c-7 5-7 29 0 34M24 7c7 5 7 29 0 34"/>',
  camera: '<rect x="5" y="14" width="38" height="24" rx="4"/><path d="M17 14l3-5h8l3 5"/><circle cx="24" cy="26" r="7"/>',
  giro: '<circle cx="24" cy="24" r="16"/><ellipse class="fi" cx="24" cy="24" rx="16" ry="6"/><circle class="ch" cx="24" cy="24" r="3"/>',
  mixer: '<path d="M12 8v32M24 8v32M36 8v32"/><rect class="ch" x="8" y="14" width="8" height="6" rx="1.5"/><rect class="ch" x="20" y="27" width="8" height="6" rx="1.5"/><rect class="ch" x="32" y="18" width="8" height="6" rx="1.5"/>',
  terminal: '<rect x="5" y="9" width="38" height="30" rx="4"/><path d="M13 19l6 5-6 5M24 30h10"/>',
  play: '<path class="ch" d="M8 9.5v29L25 24z"/><path d="M32 11v26M40 11v26"/>',
  proxima: '<path class="ch" d="M7 11v26l15-13z"/><path class="ch" d="M22 11v26l15-13z"/><path d="M41 11v26"/>',
  anterior: '<path class="ch" d="M41 11v26L26 24z"/><path class="ch" d="M26 11v26L11 24z"/><path d="M7 11v26"/>',
  mudo: '<path d="M6 19h7l10-8v26l-10-8H6z"/><path d="M31 18l11 12M42 18L31 30"/>',
  volmais: '<path d="M6 19h7l10-8v26l-10-8H6z"/><path d="M31 24h12M37 18v12"/>',
  volmenos: '<path d="M6 19h7l10-8v26l-10-8H6z"/><path d="M31 24h12"/>',
  outro: '<rect x="8" y="8" width="32" height="32" rx="7"/><path class="ch" d="M24 15l2.4 6.6 6.6 2.4-6.6 2.4L24 33l-2.4-6.6-6.6-2.4 6.6-2.4z"/>',
  /* páginas do Resolve e salvar */
  pgmedia: '<rect x="5" y="9" width="38" height="30" rx="3"/><path class="fi" d="M5 17h38M5 31h38M13 9v8M21 9v8M29 9v8M37 9v8M13 31v8M21 31v8M29 31v8M37 31v8"/>',
  pgcut: '<circle cx="12" cy="13" r="5"/><circle cx="12" cy="35" r="5"/><path d="M16 16l26 19M16 32l26-19"/>',
  pgedit: '<path d="M6 8v32"/><rect class="ch" x="11" y="10" width="18" height="7" rx="1.5"/><rect x="11" y="20.5" width="30" height="7" rx="1.5"/><rect class="ch" x="20" y="31" width="14" height="7" rx="1.5"/>',
  pgfusion: '<rect x="5" y="8" width="13" height="10" rx="2"/><rect x="5" y="30" width="13" height="10" rx="2"/><rect class="ch" x="30" y="19" width="13" height="10" rx="2"/><path class="fi" d="M18 13c7 0 5 11 12 11M18 35c7 0 5-11 12-11"/>',
  pgcolor: '<circle cx="24" cy="24" r="17"/><circle class="ch" cx="24" cy="15" r="3.6"/><circle class="ch" cx="16.4" cy="28.6" r="3.6"/><circle class="ch" cx="31.6" cy="28.6" r="3.6"/>',
  pgfairlight: '<path d="M18 34V11l20-4v23"/><circle class="ch" cx="13" cy="35" r="5.5"/><circle class="ch" cx="33" cy="31" r="5.5"/>',
  pgdeliver: '<path d="M24 5c8 6 10 16 7 26H17c-3-10-1-20 7-26z"/><circle class="ch" cx="24" cy="18" r="3.4"/><path d="M17 26l-7 8 8 1M31 26l7 8-8 1M21 36v6M27 36v6"/>',
  salvar: '<path d="M10 7h24l7 7v24a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V10a3 3 0 0 1 3-3z"/><rect class="ch" x="14" y="7" width="15" height="10" rx="1"/><rect x="13" y="26" width="22" height="15" rx="1.5"/>',
  /* cópia da timeline (folha cheia na frente), nova versão (folha com um +) e quadro exportado */
  copia: '<path d="M12 32h-2a3 3 0 0 1-3-3V10a3 3 0 0 1 3-3h19a3 3 0 0 1 3 3v2"/><rect class="ch" x="16" y="16" width="25" height="25" rx="3"/>',
  versao: '<path d="M12 32h-2a3 3 0 0 1-3-3V10a3 3 0 0 1 3-3h19a3 3 0 0 1 3 3v2"/><rect x="16" y="16" width="25" height="25" rx="3"/><path d="M28.5 22.5v12M22.5 28.5h12"/>',
  quadro: '<rect x="5" y="9" width="38" height="30" rx="3"/><path class="fi" d="M5 32l10-10 8 8 6-5 14 12"/><circle class="ch" cx="33" cy="18" r="3.2"/>',
  /* render e layouts do Resolve: o monitor com o "tocar", o "parar" e a janela dividida em painéis */
  render: '<rect x="5" y="7" width="38" height="27" rx="3"/><path class="ch" d="M19.5 13.5v14l12-7z"/><path d="M8 42h32"/>',
  parar: '<circle cx="24" cy="24" r="18"/><rect class="ch" x="16.5" y="16.5" width="15" height="15" rx="2"/>',
  layout: '<rect x="5" y="8" width="38" height="32" rx="3"/><path d="M5 17h38M19 17v23M19 28h24"/>',
  /* abrir uma pasta ou um arquivo do PC, e o atalho de teclado */
  explorer: '<path d="M5 37V13a3 3 0 0 1 3-3h9l4 5h16a3 3 0 0 1 3 3v3"/><path d="M5 37l5-14a2.5 2.5 0 0 1 2.4-1.7H42a2 2 0 0 1 1.9 2.7l-4.3 12a3 3 0 0 1-2.8 2H7a2 2 0 0 1-2-1z"/>',
  arquivo: '<path d="M12 5h17l9 9v26a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z"/><path d="M29 5v9h9"/><path class="fi" d="M15 24h18M15 30h18M15 36h11"/>',
  teclado: '<rect x="4" y="11" width="40" height="26" rx="4"/><path class="fi" d="M11 19h2M18 19h2M25 19h2M32 19h2M11 25h2M18 25h2M25 25h2M32 25h2"/><path d="M15 31h18"/>',
  /* menu Playback do Resolve: proxy (o quadro grande e a cópia pequena), cache (o disco) e resolução de reprodução (o quadro em quartos, um cheio) */
  proxy: '<rect x="4" y="7" width="33" height="24" rx="3"/><rect class="ch" x="24" y="24" width="20" height="16" rx="2.5"/>',
  cache: '<ellipse cx="24" cy="12" rx="15" ry="5.5"/><path d="M9 12v24c0 3 6.7 5.5 15 5.5s15-2.5 15-5.5V12"/><path class="fi" d="M9 24c0 3 6.7 5.5 15 5.5s15-2.5 15-5.5"/>',
  res: '<rect x="5" y="8" width="38" height="32" rx="3"/><path class="fi" d="M24 8v32M5 24h38"/><rect class="ch" x="9" y="12" width="11" height="8" rx="1"/>',
  /* marcadores do Resolve: a etiqueta de ponta para baixo, cheia na cor do marcador (as oito cores de agente\resolve.js) */
  marcablue: '<path style="fill:#3b82f6" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcacyan: '<path style="fill:#22d3ee" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcagreen: '<path style="fill:#34c759" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcayellow: '<path style="fill:#f5d90a" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcared: '<path style="fill:#ef4444" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcapink: '<path style="fill:#f472b6" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcapurple: '<path style="fill:#a855f7" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>',
  marcafuchsia: '<path style="fill:#d946ef" d="M13 6h22a3 3 0 0 1 3 3v20L24 42 10 29V9a3 3 0 0 1 3-3z"/>'
};
