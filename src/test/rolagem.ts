// O jsdom não tem o scrollTo dos elementos (só o da janela, que o setup.ts imita). As telas que rolam
// uma caixa própria (a tela cheia do assistente de ligações, por exemplo) chamam elemento.scrollTo:
// sem ele, a tela quebra no teste. Este nada-faz entra no lugar enquanto o teste roda.
export function imitarScrollDosElementos(): () => void {
  const proto = HTMLElement.prototype as { scrollTo?: unknown };
  if (typeof proto.scrollTo === "function") return () => {};
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    writable: true,
    value: () => {},
  });
  return () => {
    delete proto.scrollTo;
  };
}
