// A Nina de ajuda do onboarding (spec). O onboarding conhece estas peças.
export { AjudaOnboarding } from "./AjudaOnboarding";
export { VagaAjuda } from "./VagaAjuda";
export { useErroNaTela } from "./useErroNaTela";

import { esquecerErrosDaAba } from "./erroDaEtapa";
import { esquecerSegredosDaTela } from "./segredosNaTela";
import { esquecerConversasAjuda } from "./useConversaAjuda";
import { esquecerConversasComAjuda } from "../conversa/conversaComAjuda";

/**
 * O Sair: o que a ajuda guardou na memória da aba (os segredos, as conversas, a conversa de ajuda de
 * cada pergunta do chat e o erro) sai com a conta.
 */
export function esquecerAjudaDaAba(): void {
  esquecerSegredosDaTela();
  esquecerConversasAjuda();
  esquecerConversasComAjuda();
  esquecerErrosDaAba();
}
