# Pasta de animações do mascote

Cada estado tem uma pasta: `ocioso`, `trabalhando`, `intenso`, `aguardando`, `cansado`, `dormindo`.

- **Pasta vazia:** o painel usa o Cosmo, a animação embutida. Com `"mascotePadrao": "nenhum"` em `dados\config.json`, aparece só um ícone neutro com o nome do estado.
- **Pasta com imagens:** o painel toca a sua arte naquele estado, no lugar do Cosmo.
- **Mudou a pasta, o painel recarrega sozinho.** Não precisa reiniciar o agente nem mexer no celular.

## Formato 1: quadros soltos

Ponha os quadros na pasta. Eles tocam em ordem de nome, então numere: `001.png`, `002.png`, ... Aceita PNG, WebP, GIF (só o primeiro quadro) e JPG. Use fundo transparente ou preto.

## Formato 2: sprite sheet

Uma imagem só, com os quadros em grade, da esquerda para a direita e de cima para baixo. Precisa de `config.json` dizendo o tamanho da grade.

## config.json (opcional)

```json
{
  "fps": 12,
  "loop": true,
  "escala": 1,
  "sprite": "folha.png",
  "colunas": 6,
  "linhas": 2,
  "quadros": 11
}
```

| Campo | Padrão | Para que serve |
| --- | --- | --- |
| `fps` | 12 | Quadros por segundo |
| `loop` | true | `false` para tocar uma vez e parar no último quadro |
| `escala` | 1 | Tamanho em relação à área do mascote (0.1 a 4) |
| `sprite` | — | Nome do arquivo do sprite sheet |
| `colunas`, `linhas` | 1 | Grade do sprite sheet |
| `quadros` | colunas × linhas | Quantos quadros a grade tem de verdade |

## Estados extras

Uma pasta com outro nome (por exemplo `comemorando`) já entra no catálogo do painel. Ligar um estado extra a um evento ainda não está disponível nesta fase.

## Entrada e saída

Cada estado pode ter duas subpastas com quadros soltos (PNG, WebP ou JPG, numerados como os da arte):

- `entrada\`: toca **uma vez** quando o painel chega neste estado, antes da arte em laço;
- `saida\`: toca **uma vez** quando o painel sai deste estado, antes da arte (ou do Cosmo) do estado seguinte.

Exemplo: `mascote\ocioso\001.png ... 008.png` (laço), `mascote\ocioso\entrada\001.png ... 006.png`, `mascote\ocioso\saida\001.png ... 006.png`.

- Velocidade: `fpsEntrada` e `fpsSaida` no `config.json` do estado; sem eles vale o `fps`.
- Só valem nos estados que têm a arte principal (uma pasta com só `entrada\` ou só `saida\` não entra).
- Sprite sheet não vale na entrada nem na saída: só quadros soltos (até 240 por subpasta).
- Se o estado mudar no meio de uma entrada ou saída, o painel vai direto para o estado novo (a saída não se repete).
- Ao abrir o painel, a entrada do estado atual também toca.
