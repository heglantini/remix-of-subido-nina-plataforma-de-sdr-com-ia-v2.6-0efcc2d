import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CANAL } from "@/canal";
import { Marca } from "@/components/marca/Marca";
import fonte from "@/design-system/via/assets/fonts/Geist-Variable.woff2?inline";
import { projetoValido } from "./acesso";
import { COR } from "@/lib/error-page";

// Esta página substitui o app inteiro. No iframe do modelo ela não precisa de JS, CSS externo,
// chamadas ao backend, cookies, parâmetros da URL, nem de acesso à janela que contém o Lovable.
const assinatura = renderToStaticMarkup(createElement(Marca, { altura: 18 }));

function documento(titulo: string, corpo: string) {
  return `<!doctype html>
<html lang="pt-BR" data-marca="${CANAL}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${titulo}</title>
<style>
  @font-face {font-family:Geist;src:url("${fonte}") format("woff2");font-weight:100 900;font-display:swap}
  * {box-sizing:border-box}
  :root {--via-navy:${COR.tinta};--via-text-soft:${COR.apoio};--via-border:${COR.borda};
    --subido-blue:#0b91f8}
  body {margin:0;color:var(--via-navy);background:${COR.fundo};font:15px/1.5 Geist,system-ui,sans-serif;
    display:grid;min-height:100vh;min-height:100svh;place-items:center;padding:24px 16px}
  main {text-align:center;width:min(100%,478px);min-width:0}
  main:not(.previa),.previa article {position:relative}
  main:not(.previa):before,.previa article:before {content:"";z-index:-1;position:absolute;left:50%;top:47%;transform:translate(-50%,-50%);
    width:min(88vw,640px);aspect-ratio:1;border-radius:50%;opacity:.6;
    background:radial-gradient(circle at 45% 39%,white 0%,var(--via-border) 64%,color-mix(in srgb,var(--via-text-soft) 38%,white) 100%);
    box-shadow:inset 0 -12px 26px #0e153110,0 24px 40px #0e15310a;pointer-events:none}
  article {border-radius:28px 28px 28px 0;background:white;padding:34px 38px 24px;
    box-shadow:0 14px 46px #0e153111,0 2px 8px #0e153108}
  .nina {display:grid;margin:auto;place-items:center;width:48px;height:48px;border-radius:50%;background:var(--via-navy)}
  .nina:after {content:"";width:46%;height:46%;background:white;border-radius:50% 50% 50% 0}
  h1 {font-size:clamp(23px,5vw,28px);letter-spacing:-.04em;line-height:1.14;margin:18px auto 10px;text-wrap:balance}
  p {color:var(--via-text-soft);margin:0 auto;text-wrap:balance}
  strong {white-space:nowrap;color:var(--via-navy);font-weight:600}
  button {font:inherit;border:0;cursor:pointer;width:100%}
  a,button:not([hidden]) {display:flex;align-items:center;justify-content:center;gap:9px;min-height:52px;background:var(--via-navy);
    color:white;border-radius:32px;padding:12px 14px;margin:24px auto 16px;text-decoration:none;
    font-weight:600;box-shadow:0 6px 14px #0e153123;transition:transform .2s,box-shadow .2s}
  svg {display:block;flex:none}
  a:hover {box-shadow:0 8px 20px #0e153130;transform:translateY(-2px)}
  :focus-visible {outline:3px solid var(--via-navy);outline-offset:4px}
  .passo,details,.dica,footer {font-size:13px;line-height:1.55}
  .dica {border-top:1px solid var(--via-border);padding-top:16px;margin-top:18px}
  /* O centro do Remix fica a 44px da borda direita do quadro. A seta rola junto
     com a página e não intercepta cliques nem cobre o conteúdo ao ampliar o texto. */
  body:has(.previa) {padding:0;
    background:radial-gradient(ellipse 320px 180px at calc(100% - 44px) 0,white 18%,transparent),${COR.fundo}}
  .previa {width:100%;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;align-items:center;padding-bottom:24px}
  .previa article,.previa footer {width:min(calc(100% - 32px),478px)}
  .previa article {margin-top:auto}
  .previa footer {margin-bottom:auto}
  .guia {position:relative;width:100%;display:flex;justify-content:flex-end;
    padding:18px 108px 24px 12px;pointer-events:none;text-align:left;line-height:1.3}
  .balao {min-width:0;overflow-wrap:anywhere;padding:12px 18px;color:white;background:var(--via-navy);border-radius:18px 18px 0 18px;
    box-shadow:0 8px 20px #0e153123;font-size:17px;font-weight:600;letter-spacing:-.025em}
  .guia strong {color:inherit;font-weight:750;white-space:normal}
  .balao small {display:block;font-size:13px;letter-spacing:0;margin-top:2px;font-weight:400;color:var(--via-border)}
  .seta {position:absolute;top:0;right:24px;color:var(--via-navy)}
  .guia:before {content:"";position:absolute;top:-38px;right:6px;width:76px;height:76px;
    border-radius:50%;background:var(--via-navy);opacity:0}
  .previa .passo {margin-top:16px}
  .passo .confirmar {display:block;font-size:16px;color:var(--via-navy);margin-bottom:5px}
  .alternativa {margin-top:21px;padding-top:18px;border-top:1px solid var(--via-border);font-size:13px}
  .previa a {background:white;box-shadow:inset 0 0 0 1px var(--via-border);color:var(--via-navy);margin:8px auto 0}
  .previa a:hover {box-shadow:inset 0 0 0 1px var(--via-navy)}
  @keyframes apontar {0%,100%{transform:translateY(0)}50%{transform:translateY(7px)}}
  @keyframes pulso {0%,40%{opacity:0;transform:scale(.32)}60%{opacity:.13}100%{opacity:0;transform:scale(1)}}
  @media(prefers-reduced-motion:no-preference) {
    .seta {animation:apontar 1.45s ease-in-out 3}
    .guia:before {animation:pulso 1.45s ease-out 3}}
  details {color:var(--via-text-soft);min-width:0}
  summary {min-height:44px;cursor:pointer;text-decoration:underline;text-underline-offset:3px;padding:14px 0 0}
  code {display:block;padding:10px;margin-top:10px;background:${COR.fundo};border-radius:8px;
    text-align:left;font-size:12px;overflow-wrap:anywhere;user-select:all;-webkit-user-select:all}
  footer {margin-top:19px;color:var(--via-text-soft)}
  footer svg {margin:15px auto 0}
  @media(max-width:420px) {body{padding:16px 12px}article{padding:24px 18px 20px}
    a{font-size:14px;letter-spacing:-.02em;padding-inline:8px;gap:5px}
    .guia{padding:14px 92px 20px 10px}.balao{font-size:16px;padding:10px 14px}.seta{width:62px;height:54px;right:28px}
    .previa article,.previa footer{width:calc(100% - 24px)}}
  @media(max-height:670px) {body{padding-block:16px}article{padding-block:22px 18px}
    h1{margin-top:12px}.nina{width:39px;height:39px}a{margin:18px auto 14px}main:not(.previa):before,.previa article:before{width:min(80vw,87vh)}
    .dica{padding-top:14px;margin-top:16px}footer{margin-top:16px}}
  @media(min-height:760px) {.previa{padding-bottom:96px}}
  @media(prefers-reduced-motion:reduce) {a,a:hover{transition:none;transform:none}}
</style>
</head>
<body>${corpo}</body></html>`;
}

const simbolo = '<span aria-hidden="true" class="nina"></span>';

export function paginaDoModelo(projeto: string, abertura: "direta" | "previa"): string {
  // Só o UUID da cópia conferida pelo servidor entra no documento.
  if (!projetoValido(projeto)) {
    throw new Error("Projeto do modelo inválido.");
  }
  const destino = `https://lovable.dev/projects/${projeto}/remix`;
  const previa = abertura === "previa";
  const guia = `<p class="guia" data-nina-orientacao="1">
    <span class="balao">Clique em <strong lang="en">Remix</strong> <small>no canto superior direito</small></span>
    <svg class="seta" aria-hidden="true" width="76" height="58" viewBox="0 0 76 58" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 50C36 50 56 34 56 5M42 19L56 5L70 19"/>
    </svg>
  </p>`;
  const passo = `<p class="passo"><span class="confirmar">Confirme em <strong lang="en">Remix project</strong>.</span> Se aparecer <strong lang="en">Open original project</strong>, essa opção volta ao modelo.</p>`;
  return documento(
    "Crie sua cópia da Nina",
    `<main class="${abertura}" data-nina-distribuicao="1">
    ${previa ? guia : ""}
    <article>
      ${simbolo}
      <h1>Você abriu o modelo da Nina.</h1>
      <p>Faça uma cópia no seu espaço do Lovable para começar.</p>
      ${previa ? passo + '<p class="alternativa">Não vê o botão ou voltou aqui após o login?</p>' : ""}
      <a data-nina-remix="1" href="${destino}" target="_blank" rel="noopener noreferrer">Criar minha cópia no Lovable
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M13 5h6v6M19 5l-9 9M9 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/>
        </svg>
      </a>
      ${previa ? "" : passo + '<p class="dica" data-nina-orientacao="1">Na prévia do Lovable, você também pode usar <strong>Remix</strong> no canto superior direito.</p>'}
      <details><summary>A aba não abriu? Copie o link</summary><code tabindex="0">${destino}</code></details>
    </article>
    <footer>Já fez sua cópia? Abra o projeto no seu espaço do Lovable.${assinatura}</footer>
  </main>`,
  );
}

export function paginaIndisponivel(): string {
  return documento(
    "Nina temporariamente indisponível",
    `<main>
    <article>${simbolo}<h1>Não conseguimos abrir a Nina.</h1>
    <p>Aguarde alguns segundos e atualize esta página.</p>
    <button id="tentar" type="button" hidden>Tentar novamente</button>
    <script>
      const botao = document.getElementById("tentar");
      botao.addEventListener("click", () => window.location.reload());
      botao.hidden = false;
    </script></article><footer>${assinatura}</footer>
  </main>`,
  );
}
