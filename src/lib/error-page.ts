import { CANAL } from "../canal";

// A página de emergência do servidor (quando nem o app carrega) é HTML solto, sem o CSS do app: as cores
// vão escritas aqui. As do Subido são as do arquivo da marca (src/styles/marcas/subido.css).
export const COR =
  CANAL === "subido"
    ? { fundo: "#f5f7fa", tinta: "#0e1531", apoio: "#5a6478", borda: "#d6dbe5" }
    : { fundo: "#F7F8FA", tinta: "#0A1F3B", apoio: "#4F596B", borda: "#D0D5DD" };

export function renderErrorPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>This page didn't load</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: ${COR.fundo}; color: ${COR.tinta}; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 28rem; width: 100%; text-align: center; padding: 2rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: ${COR.apoio}; margin: 0 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.5rem 1rem; border-radius: 999px; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: ${COR.tinta}; color: #fff; }
      .secondary { background: #fff; color: ${COR.tinta}; border-color: ${COR.borda}; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>This page didn't load</h1>
      <p>Something went wrong on our end. You can try refreshing or head back home.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Try again</button>
        <a class="secondary" href="/">Go home</a>
      </div>
    </div>
  </body>
</html>`;
}
