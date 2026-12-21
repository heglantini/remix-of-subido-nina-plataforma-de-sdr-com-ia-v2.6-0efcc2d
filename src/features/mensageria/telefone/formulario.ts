// O conteúdo do formulário do "Ativar linha" e dos Ajustes (spec, seções 9.1 e
// 11.1). As entradas (entradas.ts) já conferiram a forma; aqui vão o formato do número, o SID da
// Twilio, a identificação da entrada SIP (R2) e as faixas dos Ajustes. Sem banco nem rede, e nenhum
// texto de erro cita valor recebido: o formulário leva credenciais.
import { conexaoZadarma, type ConexaoSipImportacao } from "@/features/servidor/telefone-elevenlabs";

import { msgLinha } from "./mensagens";
import { numeroDaLinha } from "./numero";
import {
  FAIXA_HORARIO,
  FAIXA_NOME_EMPRESA,
  FAIXA_TENTATIVAS,
  FAIXA_TETO_DIARIO,
  type AjustesLinha,
  type ConexaoLinhaGravada,
  type FalhaLinha,
  type FormularioLinha,
  type HorarioLinha,
  type PresetSip,
  type ProvedorLinha,
} from "./tipos";

/** O formulário conferido: o que a ativação usa (as credenciais só vão à importação). */
export type LinhaValidada = {
  /** Só dígitos, com o 55. */
  numero: string;
  nomeEmpresa: string;
  provedor: ProvedorLinha;
  preset: PresetSip | null;
  /** O que fica gravado em parametros.conexao, sem nenhuma senha (T4). */
  conexao: ConexaoLinhaGravada;
  /** As credenciais, só para o corpo da importação. */
  credenciais:
    | { provedor: "twilio"; sid: string; token: string }
    | { provedor: "sip"; sip: ConexaoSipImportacao };
};

const SID_TWILIO = /^AC[0-9a-f]{32}$/;
/** Credencial: sem espaço nem controle, com um teto. */
const CREDENCIAL = /^[\x21-\x7e]{1,128}$/;
/** Nome de host (sem esquema, sem caminho), com porta opcional. */
const HOST =
  /^(?=.{1,253}(?::\d{1,5})?$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::\d{1,5})?$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** Um endereço da ACL: IPv4, com ou sem o prefixo /8 a /32. */
export function enderecoDaAcl(texto: string): string | null {
  const t = texto.trim();
  const [ip, prefixo, ...resto] = t.split("/");
  if (resto.length > 0 || !ip || !IPV4.test(ip)) return null;
  if (prefixo === undefined) return ip;
  if (!/^\d{1,2}$/.test(prefixo)) return null;
  const n = Number(prefixo);
  return n >= 8 && n <= 32 ? `${ip}/${n}` : null;
}

/** O nome da empresa que a voz fala: de 1 a 60 letras, sem controle, com os espaços juntos. */
export function nomeDaEmpresaValido(texto: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(texto)) return null;
  const limpo = texto.replace(/\s+/g, " ").trim();
  return limpo.length >= FAIXA_NOME_EMPRESA.min && limpo.length <= FAIXA_NOME_EMPRESA.max
    ? limpo
    : null;
}

const nomeInvalido = () =>
  msgLinha.camposInvalidos(
    `O nome da empresa precisa ter de ${FAIXA_NOME_EMPRESA.min} a ${FAIXA_NOME_EMPRESA.max} letras.`,
    "nomeEmpresa",
  );

function credencial(v: string | undefined): string | null {
  if (v === undefined) return null;
  const t = v.trim();
  return CREDENCIAL.test(t) ? t : null;
}

/** Confere o formulário da ativação (seção 9.1, passo 2). */
export function validarFormulario(
  f: FormularioLinha,
): { ok: true; linha: LinhaValidada } | FalhaLinha {
  const numero = numeroDaLinha(f.numero);
  if (!numero) return msgLinha.numeroInvalido();
  const nomeEmpresa = nomeDaEmpresaValido(f.nomeEmpresa);
  if (!nomeEmpresa) return nomeInvalido();

  if (f.provedor === "twilio") {
    const sid = f.twilio.accountSid.trim();
    if (!SID_TWILIO.test(sid)) return msgLinha.twilioInvalido();
    const token = credencial(f.twilio.authToken);
    if (!token) return msgLinha.camposInvalidos("Confira o Auth Token da Twilio.", "authToken");
    return {
      ok: true,
      linha: {
        numero: numero.digitos,
        nomeEmpresa,
        provedor: "twilio",
        preset: null,
        conexao: { provedor: "twilio", contaFinal4: sid.slice(-4) },
        credenciais: { provedor: "twilio", sid, token },
      },
    };
  }

  let sip: ConexaoSipImportacao;
  if (f.preset === "zadarma") {
    const usuario = credencial(f.zadarma.usuario);
    if (!usuario) return msgLinha.camposInvalidos("Confira o usuário do ramal.", "usuario");
    const senha = credencial(f.zadarma.senha);
    if (!senha) return msgLinha.camposInvalidos("Confira a senha do ramal.", "senha");
    // o preset mora num lugar só (servidor/telefone-elevenlabs.ts, ZADARMA)
    sip = conexaoZadarma(usuario, senha);
  } else {
    const s = f.sip;
    const endereco = s.endereco.trim();
    if (!HOST.test(endereco)) {
      return msgLinha.camposInvalidos(
        "Confira o endereço do tronco (ex.: sip.operadora.com.br).",
        "endereco",
      );
    }
    const usuario = s.usuario === undefined ? null : credencial(s.usuario);
    const senha = s.senha === undefined ? null : credencial(s.senha);
    if (
      (s.usuario !== undefined && !usuario) ||
      (s.senha !== undefined && !senha) ||
      !usuario !== !senha
    ) {
      return msgLinha.camposInvalidos(
        "Informe o usuário e a senha de saída, ou deixe os dois em branco.",
        "usuario",
      );
    }
    let dominioFrom: string | undefined;
    if (s.dominioFrom !== undefined) {
      const d = s.dominioFrom.trim();
      if (!HOST.test(d) || d.includes(":")) {
        return msgLinha.camposInvalidos("Confira o domínio do From.", "dominioFrom");
      }
      dominioFrom = d;
    }
    let entrada: ConexaoSipImportacao["entrada"];
    if ("acl" in s.entrada) {
      const lista: string[] = [];
      for (const bruto of s.entrada.acl) {
        if (!bruto.trim()) continue;
        const e = enderecoDaAcl(bruto);
        if (!e) {
          return msgLinha.camposInvalidos(
            "Confira os endereços da operadora: um IP por linha (ex.: 185.45.152.0/23).",
            "entrada",
          );
        }
        if (!lista.includes(e)) lista.push(e);
      }
      if (lista.length === 0) return msgLinha.sipSemIdentificacao();
      entrada = { acl: lista };
    } else {
      const u = credencial(s.entrada.digest.usuario);
      const p = credencial(s.entrada.digest.senha);
      if (!u || !p) return msgLinha.sipSemIdentificacao();
      entrada = { digest: { usuario: u, senha: p } };
    }
    sip = {
      endereco,
      transporte: s.transporte,
      cifraMidia: s.cifraMidia,
      ...(usuario && senha ? { usuario, senha } : {}),
      ...(dominioFrom ? { dominioFrom } : {}),
      entrada,
    };
  }
  return {
    ok: true,
    linha: {
      numero: numero.digitos,
      nomeEmpresa,
      provedor: "sip",
      preset: f.preset,
      conexao: {
        provedor: "sip",
        endereco: sip.endereco,
        transporte: sip.transporte,
        cifraMidia: sip.cifraMidia,
        entrada: "acl" in sip.entrada ? { acl: [...sip.entrada.acl] } : { digest: true },
      },
      credenciais: { provedor: "sip", sip },
    },
  };
}

function faixaValida(f: { inicio: number; fim: number }): boolean {
  return (
    Number.isInteger(f.inicio) &&
    Number.isInteger(f.fim) &&
    f.inicio >= FAIXA_HORARIO.min &&
    f.fim <= FAIXA_HORARIO.max &&
    f.inicio < f.fim
  );
}

function horarioValido(h: HorarioLinha): boolean {
  return faixaValida(h.semana) && (h.sabado === null || faixaValida(h.sabado));
}

/** Confere os Ajustes (seção 11.1). */
/** Os Ajustes mudados (P3-4): cada campo presente é conferido sozinho. */
export function validarAjustes(
  a: Partial<AjustesLinha>,
): { ok: true; ajustes: Partial<AjustesLinha> } | FalhaLinha {
  const r: Partial<AjustesLinha> = {};
  if (a.nomeEmpresa !== undefined) {
    const nomeEmpresa = nomeDaEmpresaValido(a.nomeEmpresa);
    if (!nomeEmpresa) return nomeInvalido();
    r.nomeEmpresa = nomeEmpresa;
  }
  if (a.navegador !== undefined) {
    const n = a.navegador;
    if (a.transferencia !== undefined || !/^[1-9]\d{2}$/.test(n.ramal))
      return msgLinha.camposInvalidos("Informe um ramal de três dígitos da equipe.", "navegador");
    if (!!n.chave !== !!n.segredo)
      return msgLinha.camposInvalidos("Preencha as duas chaves da Zadarma.", "navegador");
    r.navegador = n;
  }
  if (a.transferencia !== undefined) r.transferencia = a.transferencia;
  if (a.saidaLigada !== undefined) r.saidaLigada = a.saidaLigada;
  if (
    a.tetoDiario !== undefined &&
    (a.tetoDiario < FAIXA_TETO_DIARIO.min || a.tetoDiario > FAIXA_TETO_DIARIO.max)
  ) {
    return msgLinha.camposInvalidos(
      `O limite por dia vai de ${FAIXA_TETO_DIARIO.min} a ${FAIXA_TETO_DIARIO.max} ligações.`,
    );
  }
  if (a.tetoDiario !== undefined) r.tetoDiario = a.tetoDiario;
  if (
    a.tentativasPorContato !== undefined &&
    (a.tentativasPorContato < FAIXA_TENTATIVAS.min || a.tentativasPorContato > FAIXA_TENTATIVAS.max)
  ) {
    return msgLinha.camposInvalidos(
      `As tentativas vão de ${FAIXA_TENTATIVAS.min} a ${FAIXA_TENTATIVAS.max} por contato.`,
    );
  }
  if (a.tentativasPorContato !== undefined) r.tentativasPorContato = a.tentativasPorContato;
  if (a.horario !== undefined && !horarioValido(a.horario)) {
    return msgLinha.camposInvalidos(
      `O horário de ligar vai das ${FAIXA_HORARIO.min}h às ${FAIXA_HORARIO.max}h, e o início vem antes do fim.`,
    );
  }
  if (a.horario !== undefined) r.horario = structuredClone(a.horario);
  return { ok: true, ajustes: r };
}
