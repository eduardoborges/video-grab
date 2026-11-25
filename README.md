# Video Grab

Extensão do Chrome para uso pessoal que baixa vídeos e fotos. No Instagram, no Threads e nos reels do Facebook ela põe um botão de download na barra de ações do próprio site. Em qualquer outro site, lista os `<video>` comuns da página.

## Instalar

1. Abra `chrome://extensions` e ligue o Modo do desenvolvedor.
2. Clique em "Carregar sem compactação" e escolha esta pasta.
3. Quando mudar o código, clique em recarregar no card da extensão e recarregue a aba do site.

## Usar

O botão de download aparece junto de curtir, comentar e compartilhar, com o mesmo ícone e a mesma cor dos botões do site:

| Onde | Posição do botão |
|---|---|
| Instagram: feed, página do post e post aberto em cima do perfil | depois de compartilhar |
| Instagram: reels | na coluna da direita, antes de mais opções |
| Instagram: stories | ao lado de curtir e compartilhar, embaixo do story |
| Threads: feed, perfil e página do post | no fim da barra do post |
| Facebook: reels | na coluna da direita, antes de mais opções |

Ele baixa o que está na tela naquele post. Num carrossel do Instagram, é o slide que aparece. No Threads, o carrossel mostra vários itens lado a lado, e o botão baixa todos os que estão visíveis.

Nos stories do Facebook e quando a barra não é encontrada, aparece um botão pequeno e redondo no canto do vídeo. O feed do Facebook não tem botão.

Em qualquer site, o número no ícone da extensão mostra quantos vídeos ela achou na aba. Clique no ícone para ver a lista e baixar. O story ou reel aberto, ou o vídeo do Threads que está na tela, aparece no topo. Fotos não entram nessa lista.

Os arquivos vão para a pasta de downloads com nomes como `instagram_usuario_ID.mp4`, `threads_usuario_ID.jpg` e `facebook_Nome_ID.mp4`.

## Como funciona

No Instagram, no Facebook e no feed do Threads o `<video>` toca uma URL `blob:` (DASH, com áudio e vídeo em faixas separadas), então o que está no player não serve para baixar. O `page-hook.js` roda no contexto da página e lê o JSON que os três sites já carregam: respostas de GraphQL e o JSON embutido no HTML. É ali que estão as URLs do MP4 completo, já com áudio, e da foto no maior tamanho.

| Site | Campos usados |
|---|---|
| Instagram e Threads | `video_versions` para vídeo, `image_versions2` para foto |
| Facebook | `browser_native_hd_url`, `browser_native_sd_url`, `progressive_urls` |

Para ligar o que está na tela a um item desse JSON:

- No Instagram e no Threads, o player guarda o ID da mídia nas props do React (`videoFBID`).
- Nos reels do Facebook, o ID está no `data-video-id` acima do `<video>`. No story, o card tem um `data-id` que também aparece no JSON.
- Uma foto se acha pelo nome do arquivo, que é o mesmo em todos os tamanhos dela.

Para achar a barra de ações, o `content.js` procura ícones de 18 a 32 px alinhados numa linha ou coluna, perto de uma foto ou de um vídeo e sem outra barra no meio. O botão é uma cópia de um dos botões do site, com o ícone trocado, por isso fica com o mesmo tamanho, cor e efeito de hover.

Nos outros sites, o `content.js` pega o `src` das tags `<video>` e o `background.js` observa respostas com `Content-Type: video/*`.

## Limitações

- Streaming em HLS ou DASH fora do Instagram e do Facebook (YouTube, X) não aparece na lista. Baixar isso exigiria juntar segmentos e a faixa de áudio.
- O feed do Facebook não ganha botão. Lá curtir, comentar e compartilhar são botões largos com texto, e a busca por ícones confundiria o cabeçalho e os controles do vídeo com uma barra.
- Instagram, Facebook e Threads mudam o front sem aviso. Se o botão disser que não achou o vídeo, o mais provável é que um dos nomes de campo usados em `page-hook.js` tenha mudado. Se o botão sumir de uma barra, foi o desenho da barra que mudou.
- As URLs do CDN expiram. Se um download falhar, recarregue a página.
- No Threads a lista não mostra a resolução, porque o JSON de lá não traz largura nem altura.

Testado em 25/11/2026 no Chrome for Testing 154: Threads sem login; Instagram e reels do Facebook com login. Stories do Facebook e o feed do Threads logado não foram testados nessa versão.
