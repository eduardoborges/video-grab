# Video Grab

Extensão do Chrome e do Safari (Mac e iPhone), para uso pessoal, que baixa vídeos e fotos. No Instagram, no Threads e nos reels do Facebook ela põe um botão de download na barra de ações do próprio site. Em qualquer outro site, lista os `<video>` comuns da página. Respeite os termos de uso de cada site e os direitos de quem publicou o conteúdo.

## Estrutura

É um monorepo com pnpm:

| Pasta | O que tem |
|---|---|
| `apps/extension` | A extensão: `manifest.json`, `src/` e `icons/`. É a pasta que o Chrome carrega. |
| `apps/safari` | O projeto do Xcode com os apps do Mac e do iPhone, que levam os arquivos de `apps/extension`. |
| `scripts` | Os scripts de versão. |

A extensão não tem build: o Chrome e o Safari usam os arquivos como estão. O `pnpm install` só é preciso para versionar e gerar o zip. A versão do pnpm fica fixada no `mise.toml`.

## Instalar

### Chrome

1. Abra `chrome://extensions` e ligue o Modo do desenvolvedor.
2. Clique em "Carregar sem compactação" e escolha a pasta `apps/extension`.
3. Quando mudar o código, clique em recarregar no card da extensão e recarregue a aba do site.

### Safari (Mac)

O Safari só carrega extensões que vêm dentro de um app. O projeto do Xcode em `apps/safari/` monta esse app com os arquivos de `apps/extension`, os mesmos que o Chrome carrega.

1. Compile com `xcodebuild -project "apps/safari/Video Grab.xcodeproj" -scheme "Video Grab (macOS)" -allowProvisioningUpdates build`, ou abra o projeto no Xcode e rode. A assinatura usa o meu time de desenvolvedor, `3DXG6N52PS`. Para compilar com a sua conta, troque o time em Signing & Capabilities de cada target.
2. Abra uma vez o `Video Grab.app` gerado, que fica em `~/Library/Developer/Xcode/DerivedData/Video_Grab-*/Build/Products/Debug/`. É assim que o Safari registra a extensão.
3. Em Safari > Ajustes > Extensões, ligue Video Grab Extension e permita instagram.com, threads.com e facebook.com.
4. Quando mudar o código, compile de novo e recarregue a aba do site. O app leva uma cópia dos arquivos, então só recarregar a aba não basta.

### Safari (iPhone)

O mesmo projeto do Xcode tem o app do iPhone. Lá o arquivo vai para o app Fotos, e o app Video Grab pede essa permissão quando abre pela primeira vez.

1. Conecte o iPhone no Mac, ative o Modo de Desenvolvedor nele e rode o esquema `Video Grab (iOS)` no Xcode com o iPhone como destino. Na primeira vez, o Xcode registra o aparelho no time de desenvolvedor.
2. Abra o app Video Grab no iPhone e permita adicionar ao Fotos.
3. Em Ajustes > Apps > Safari > Extensões > Video Grab, ligue a extensão e deixe instagram.com, threads.com e facebook.com como Permitir.

Para testar sem o aparelho, rode o mesmo esquema num simulador.

## Versão

A extensão e os apps do Safari têm a mesma versão. Toda mudança que vale uma versão nova leva um changeset, criado com `pnpm changeset`.

Para lançar:

1. `pnpm version-packages` junta os changesets, sobe a versão nos dois pacotes e escreve o `CHANGELOG.md` de cada um. Ele também copia a versão para o `manifest.json` e para o `MARKETING_VERSION` do Xcode, e soma 1 ao `CURRENT_PROJECT_VERSION`.
2. Revise as mudanças e faça o commit.
3. `pnpm release` cria a tag `v<versão>`. Depois, `git push --follow-tags`.

`pnpm zip` gera o zip da extensão do Chrome em `apps/extension/dist/video-grab-<versão>.zip`.

## Usar

O botão de download aparece junto de curtir, comentar e compartilhar, com o mesmo ícone e a mesma cor dos botões do site:

| Onde | Posição do botão |
|---|---|
| Instagram: feed, página do post e post aberto em cima do perfil | depois de compartilhar e do contador dele |
| Instagram: reels | na coluna da direita, antes de mais opções |
| Instagram: stories | ao lado de curtir e compartilhar, embaixo do story |
| Threads: feed, perfil e página do post | no fim da barra do post |
| Facebook: reels | na coluna da direita, antes de mais opções |

Ele baixa o que está na tela naquele post. Num carrossel do Instagram, é o slide que aparece. No Threads, o carrossel mostra vários itens lado a lado, e o botão baixa todos os que estão visíveis.

Nos stories do Facebook e quando a barra não é encontrada, aparece um botão pequeno e redondo no canto do vídeo. O feed do Facebook não tem botão.

Em qualquer site, o número no ícone da extensão mostra quantos vídeos ela achou na aba. Clique no ícone para ver a lista e baixar. O story ou reel aberto, ou o vídeo do Threads que está na tela, aparece no topo. Fotos não entram nessa lista.

Os arquivos vão para a pasta de downloads com nomes como `instagram_usuario_ID.mp4`, `threads_usuario_ID.jpg` e `facebook_Nome_ID.mp4`. No Safari eles vão sempre para `~/Downloads`, seja qual for a pasta configurada no Safari, e não aparecem na lista de downloads dele. No iPhone eles vão para o app Fotos.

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

O Safari não tem a API de downloads das extensões. Lá o `background.js` manda a URL e o nome do arquivo para o app com `sendNativeMessage`, e o `SafariWebExtensionHandler.swift` baixa com `URLSession` e salva em `~/Downloads`, com `(1)`, `(2)` no nome quando o arquivo já existe. No iPhone, o mesmo handler salva no Fotos com `PHPhotoLibrary`.

## Limitações

- Streaming em HLS ou DASH fora do Instagram e do Facebook (YouTube, X) não aparece na lista. Baixar isso exigiria juntar segmentos e a faixa de áudio.
- O feed do Facebook não ganha botão. Lá curtir, comentar e compartilhar são botões largos com texto, e a busca por ícones confundiria o cabeçalho e os controles do vídeo com uma barra.
- Instagram, Facebook e Threads mudam o front sem aviso. Se o botão disser que não achou o vídeo, o mais provável é que um dos nomes de campo usados em `page-hook.js` tenha mudado. Se o botão sumir de uma barra, foi o desenho da barra que mudou.
- As URLs do CDN expiram. Se um download falhar, recarregue a página.
- No Threads a lista não mostra a resolução, porque o JSON de lá não traz largura nem altura.
- No Safari, a lista de vídeos de outros sites só vê as tags `<video>`. Segundo a documentação da Apple, o Safari não entrega os cabeçalhos das respostas para a extensão, então os vídeos carregados por um player JS ficam de fora.
- No Safari o ✓ só aparece quando o arquivo termina de baixar, então num vídeo grande o botão fica um tempo sem resposta.

Testado em 25/11/2026 no Chrome for Testing 154: Threads sem login; Instagram e reels do Facebook com login. Stories do Facebook e o feed do Threads logado não foram testados nessa versão. No Safari 27.2 (Mac), só a foto de um post do Instagram foi testada. No simulador do iPhone (iOS 27.2), só o Threads sem login: as fotos de um carrossel e um vídeo foram para o Fotos.

Em 02/12/2026, no Chrome for Testing, com login no Instagram: feed, post aberto em cima do perfil e reels.

## Licença

MIT. Veja o arquivo `LICENSE`.
