'use strict'

const {
  MODOS,
  AMBIENTES,
  PROVEDORES,
  STATUS_RESPOSTA,
  PROCESS_CODES_NDD,
  TIPOS_OPERACAO_ANTT,
  TIPOS_CARGA_ANTT,
  TIPOS_PAGAMENTO_ANTT,
  GER_PGTO_FIN_NDD,
  RUBRICAS_AJUSTE_NDD,
  CATEGORIAS_PEDAGIO_NDD,
  FORNECEDORES_VPO,
  ENDPOINTS,
  obterCategoriaPedagioNddPorEixos,
  obterCategCombVeicMdfePorEixos,
} = require('./src/constantes')
const { criarAdaptadorSimulado } = require('./src/adaptadores/simulado')
const {
  criarAdaptadorNddCargo,
  construirXmlLoteOtEnvio,
  construirTxtAgenteEmissao,
  construirPayloadRestLoteOt,
  construirXmlAlterarOtEnvio,
  construirTxtAgenteRetificacao,
  construirXmlEncerrarOtEnvio,
  construirTxtAgenteEncerramento,
  construirXmlCancelarOtEnvio,
  construirEnvelopeSoapCrossTalk,
  interpretarRespostaSoapCrossTalk,
  normalizarDadosPixNdd,
} = require('./src/adaptadores/nddcargo')
const { criarAdaptadorAnttPef } = require('./src/adaptadores/anttPef')
const { montarDadosParaMdfe, gerarXmlInfAnttMdfe } = require('./src/mdfeBuilder')
const { sanitizarBruto } = require('./src/sanitizador')
const validadores = require('./src/validadores')
const validadorOficialNdd = require('./src/validadorOficialNdd')

/**
 * Fábrica principal da integração CIOT/PEF e Vale-Pedágio (VPO) para o SA LOG.
 * Segue estritamente o contrato da Seção 6 do HANDOFF_CIOT_VPO.md.
 *
 * @param {Object} opcoes
 * @param {string} [opcoes.provedor='NDDCARGO'] - 'NDDCARGO' | 'NDDCARGO_SOAP' | 'NDDCARGO_AGENTE' | 'NDDCARGO_REST' | 'ANTT_PEF' | 'SIMULADO'
 * @param {string} [opcoes.modo='SIMULADO']     - 'SIMULADO' (padrão) | 'REAL'
 * @param {string} [opcoes.ambiente='HOMOLOGACAO'] - 'HOMOLOGACAO' | 'PRODUCAO'
 * @param {Object} [opcoes.credenciais={}]      - Credenciais vindas do cofre AES-256-GCM do SA LOG
 * @param {Object} [opcoes.contratante={}]      - Dados da empresa emitente ({ cnpj, razaoSocial, rntrc, uf, cMunIbge })
 * @param {Function} [opcoes.fetch]             - Implementação customizada de fetch (para testes sem rede)
 */
function criarOperadora(opcoes = {}) {
  const modo = String(opcoes.modo || MODOS.SIMULADO).toUpperCase()
  const provedor = String(opcoes.provedor || opcoes.operadora || PROVEDORES.NDDCARGO).toUpperCase()
  const ambiente = String(opcoes.ambiente || AMBIENTES.HOMOLOGACAO).toUpperCase()

  const configNormalizada = {
    ...opcoes,
    modo,
    provedor,
    ambiente,
    credenciais: opcoes.credenciais || {},
    contratante: opcoes.contratante || {},
  }

  // Se o modo for SIMULADO (padrão de segurança exigido na regra 5) ou provedor SIMULADO,
  // utiliza o adaptador simulado completo (sem chamadas de rede externas).
  if (modo === MODOS.SIMULADO || provedor === PROVEDORES.SIMULADO) {
    return criarAdaptadorSimulado(configNormalizada)
  }

  if (provedor === PROVEDORES.ANTT_PEF) {
    return criarAdaptadorAnttPef(configNormalizada)
  }

  if (
    provedor === PROVEDORES.NDDCARGO ||
    provedor === PROVEDORES.NDDCARGO_REST ||
    provedor === PROVEDORES.NDDCARGO_SOAP ||
    provedor === PROVEDORES.NDDCARGO_AGENTE
  ) {
    return criarAdaptadorNddCargo(configNormalizada)
  }

  throw new Error(
    `Provedor de operadora CIOT/VPO não suportado: "${provedor}". Valores aceitos: NDDCARGO, NDDCARGO_SOAP, NDDCARGO_AGENTE, ANTT_PEF, SIMULADO.`
  )
}

module.exports = {
  criarOperadora,
  MODOS,
  AMBIENTES,
  PROVEDORES,
  STATUS_RESPOSTA,
  PROCESS_CODES_NDD,
  TIPOS_OPERACAO_ANTT,
  TIPOS_CARGA_ANTT,
  TIPOS_PAGAMENTO_ANTT,
  GER_PGTO_FIN_NDD,
  RUBRICAS_AJUSTE_NDD,
  CATEGORIAS_PEDAGIO_NDD,
  FORNECEDORES_VPO,
  ENDPOINTS,
  obterCategoriaPedagioNddPorEixos,
  obterCategCombVeicMdfePorEixos,
  montarDadosParaMdfe,
  gerarXmlInfAnttMdfe,
  sanitizarBruto,
  construirXmlLoteOtEnvio,
  construirTxtAgenteEmissao,
  construirPayloadRestLoteOt,
  construirXmlAlterarOtEnvio,
  construirTxtAgenteRetificacao,
  construirXmlEncerrarOtEnvio,
  construirTxtAgenteEncerramento,
  construirXmlCancelarOtEnvio,
  construirEnvelopeSoapCrossTalk,
  interpretarRespostaSoapCrossTalk,
  normalizarDadosPixNdd,
  validadores,
  validadorOficialNdd,
}
