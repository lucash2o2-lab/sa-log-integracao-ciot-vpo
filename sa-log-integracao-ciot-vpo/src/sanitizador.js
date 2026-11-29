'use strict'

const { STATUS_RESPOSTA } = require('./constantes')

// Chaves e padrões sensíveis que NUNCA devem aparecer em `bruto.envio` ou `bruto.resposta`
const CHAVES_SENSIVEIS = [
  'token',
  'access_token',
  'secret',
  'client_secret',
  'clientsecret',
  'password',
  'senha',
  'authkey',
  'authorization',
  'certificado',
  'privatekey',
  'chaveprivada',
  'pfx',
  'passphrase',
]

/**
 * Remove segredos de objetos, strings JSON ou strings XML/TXT antes de gravar em `bruto`.
 */
function sanitizarBruto(valor) {
  if (valor === null || valor === undefined) return ''

  if (typeof valor === 'string') {
    let texto = valor
    // Mascarar atributo XML token="..."
    texto = texto.replace(/(token\s*=\s*["'])([^"']+)(["'])/gi, '$1***REDACTED***$3')
    // Mascarar tag XML <Token>...</Token>
    texto = texto.replace(/(<\s*Token\s*>)([^<]+)(<\s*\/\s*Token\s*>)/gi, '$1***REDACTED***$3')
    // Mascarar registro TXT 0000;<token>;<versao>
    texto = texto.replace(/^(0000;)([^;\r\n]+)(;)/gm, '$1***REDACTED***$3')
    // Mascarar Bearer token
    texto = texto.replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1***REDACTED***')
    // Mascarar campos JSON sensíveis caso a string seja JSON serializado
    texto = texto.replace(
      /("(?:token|access_token|secret|client_secret|clientSecret|password|senha|authKey|Authorization|certificado|privateKey)"\s*:\s*")([^"]*)(")/gi,
      '$1***REDACTED***$3'
    )
    return texto
  }

  if (Array.isArray(valor)) {
    return valor.map((item) => sanitizarBruto(item))
  }

  if (typeof valor === 'object') {
    const copia = {}
    for (const [k, v] of Object.entries(valor)) {
      const kLower = k.toLowerCase()
      if (CHAVES_SENSIVEIS.some((s) => kLower.includes(s))) {
        copia[k] = '***REDACTED***'
      } else {
        copia[k] = sanitizarBruto(v)
      }
    }
    return JSON.stringify(copia)
  }

  return String(valor)
}

/**
 * Constrói o envelope de resposta padrão exigido pela Seção 6.2 do SA LOG.
 */
function criarResposta({
  ok,
  status,
  codigo = '000',
  mensagem = '',
  orientacao = '',
  dados = {},
  simulado = true,
  envio = '',
  resposta = '',
}) {
  return {
    ok: Boolean(ok),
    status: status || (ok ? STATUS_RESPOSTA.SUCESSO : STATUS_RESPOSTA.RECUSADO),
    codigo: String(codigo ?? ''),
    mensagem: String(mensagem ?? ''),
    orientacao: String(orientacao ?? ''),
    dados: dados || {},
    simulado: Boolean(simulado),
    bruto: {
      envio: typeof envio === 'string' ? sanitizarBruto(envio) : sanitizarBruto(envio),
      resposta: typeof resposta === 'string' ? sanitizarBruto(resposta) : sanitizarBruto(resposta),
    },
  }
}

function respostaSucesso({ codigo = '110', mensagem = 'Operação realizada com sucesso.', orientacao = '', dados = {}, simulado = true, envio = '', resposta = '' }) {
  return criarResposta({
    ok: true,
    status: STATUS_RESPOSTA.SUCESSO,
    codigo,
    mensagem,
    orientacao,
    dados,
    simulado,
    envio,
    resposta,
  })
}

function respostaPendente({ codigo = '202', mensagem = 'A mensagem foi aceita e está em processamento.', orientacao = 'Consulte a situação novamente utilizando o protocolo/GUID retornado.', dados = {}, simulado = true, envio = '', resposta = '' }) {
  return criarResposta({
    ok: false,
    status: STATUS_RESPOSTA.PENDENTE,
    codigo,
    mensagem,
    orientacao,
    dados,
    simulado,
    envio,
    resposta,
  })
}

function respostaRecusado({ codigo = '205', mensagem = 'Operação recusada pela operadora/ANTT.', orientacao = 'Verifique os dados informados e tente novamente.', dados = {}, simulado = true, envio = '', resposta = '' }) {
  return criarResposta({
    ok: false,
    status: STATUS_RESPOSTA.RECUSADO,
    codigo,
    mensagem,
    orientacao,
    dados,
    simulado,
    envio,
    resposta,
  })
}

function respostaErroComunicacao({ codigo = 'ERR_REDE', mensagem = 'Falha de comunicação com a operadora.', orientacao = 'Verifique a conexão de rede, credenciais ou tente novamente em instantes.', dados = {}, simulado = false, envio = '', resposta = '' }) {
  return criarResposta({
    ok: false,
    status: STATUS_RESPOSTA.ERRO_COMUNICACAO,
    codigo,
    mensagem,
    orientacao,
    dados,
    simulado,
    envio,
    resposta,
  })
}

module.exports = {
  sanitizarBruto,
  criarResposta,
  respostaSucesso,
  respostaPendente,
  respostaRecusado,
  respostaErroComunicacao,
}
