# Video Grab

Extensão do Chrome para uso pessoal que encontra vídeos na página e baixa. Funciona com `<video>` comum em qualquer site e com os stories do Instagram e do Facebook.

## Instalar

1. Abra `chrome://extensions` e ligue o Modo do desenvolvedor.
2. Clique em "Carregar sem compactação" e escolha esta pasta.
3. Quando mudar o código, clique em recarregar no card da extensão e recarregue a aba do site.

## Usar

Num story de vídeo do Instagram ou do Facebook aparece um botão "⬇ Baixar" ao lado do story. Ele baixa o story que está na tela. Story de foto não tem vídeo, então o botão some.

Em qualquer site, o número no ícone da extensão mostra quantos vídeos ela achou na aba. Clique no ícone para ver a lista e baixar. Se um story estiver aberto, ele aparece no topo.

Os arquivos vão para a pasta de downloads com nomes como `instagram_usuario_ID.mp4` e `facebook_Nome_ID.mp4`.

## Como funciona

No Instagram e no Facebook o `<video>` toca uma URL `blob:` (DASH, com áudio e vídeo em faixas separadas), então o que está no player não serve para baixar. O `page-hook.js` roda no contexto da página e lê o JSON que os dois sites já carregam: respostas de GraphQL e o JSON embutido no HTML. É ali que estão as URLs do MP4 completo, já com áudio.

| Site | Campos com o MP4 |
|---|---|
| Instagram | `video_versions` |
| Facebook | `browser_native_hd_url`, `browser_native_sd_url`, `progressive_urls` |

Para saber qual story está na tela, a extensão olha o `<video>` visível. No Instagram, o player guarda o ID da mídia nas props do React (`videoFBID`). No Facebook, o card do story tem um `data-id`, e esse mesmo ID aparece no JSON acima do vídeo. Se nenhum dos dois der certo, ela tenta o ID que às vezes vem na URL do story.

Nos outros sites, o `content.js` pega o `src` das tags `<video>` e o `background.js` observa respostas com `Content-Type: video/*`.

## Limitações

- Streaming em HLS ou DASH fora do Instagram e do Facebook (YouTube, X) não aparece na lista. Baixar isso exigiria juntar segmentos e a faixa de áudio.
- Só baixa vídeo. Story de foto fica de fora.
- Instagram e Facebook mudam o front sem aviso. Se o botão disser que não achou o vídeo, o mais provável é que um dos nomes de campo usados em `page-hook.js` tenha mudado.
- As URLs do CDN expiram. Se um download falhar, recarregue a página.

Testado em 24/11/2026 no Chrome for Testing 154.
