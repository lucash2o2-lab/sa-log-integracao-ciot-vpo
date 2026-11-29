'use strict'

/**
 * Constantes de domínio, códigos ANTT (DCS PEF v1.1 / SUROC 6/2026),
 * NDD Cargo (Layout v4.2.12.0 - SOAP / Agente / API REST) e MDF-e 3.00b.
 */

const MODOS = Object.freeze({
  SIMULADO: 'SIMULADO',
  REAL: 'REAL',
})

const AMBIENTES = Object.freeze({
  HOMOLOGACAO: 'HOMOLOGACAO',
  PRODUCAO: 'PRODUCAO',
})

const PROVEDORES = Object.freeze({
  SIMULADO: 'SIMULADO',
  NDDCARGO: 'NDDCARGO',
  NDDCARGO_REST: 'NDDCARGO_REST',
  NDDCARGO_SOAP: 'NDDCARGO_SOAP',
  NDDCARGO_AGENTE: 'NDDCARGO_AGENTE',
  ANTT_PEF: 'ANTT_PEF',
})

const STATUS_RESPOSTA = Object.freeze({
  SUCESSO: 'SUCESSO',
  RECUSADO: 'RECUSADO',
  PENDENTE: 'PENDENTE',
  ERRO_COMUNICACAO: 'ERRO_COMUNICACAO',
})

// Códigos de ProcessCode do CrossTalk SOAP NDD Cargo
const PROCESS_CODES_NDD = Object.freeze({
  EMITIR_OT: 1000,
  ALTERAR_OT: 1001,
  CANCELAR_OT: 1002,
  PAGAMENTOS_REALIZADOS: 1003,
  GERAR_GUID: 1004,
  ENCERRAR_OT: 1005,
  PAGAMENTO_IMEDIATO: 2005,
  IMPRESSAO_OT: 2006,
  CONSULTAR_RESUMO_OT: 2008,
  CONSULTAR_ANTT: 2013,
  CONSULTAR_EVENTOS_EFETIVACAO: 2016,
  CONFIRMAR_PAGAMENTO: 2017,
  DOWNLOAD_OPERACAO: 2018,
  EMITIR_OVP: 2019,
  CONSULTAR_OVP: 2021,
  CANCELAR_OVP: 2022,
  CONSULTAR_SALDO_CONTRATANTE: 2023,
  REPROCESSAR_PAGAMENTO: 2025,
  CONSULTAR_ROTEIRIZADOR: 2027,
  CONSULTAR_ID_VPO: 3019,
})

// Tipos de Operação ANTT (DCS PEF v1.1 / NDD Cargo v4.2.12.0)
const TIPOS_OPERACAO_ANTT = Object.freeze({
  LOTACAO: 1,       // Carga Lotação (antigo Padrão)
  FRACIONADA: 2,    // Carga Fracionada (novo na SUROC 6/2026)
  TAC_AGREGADO: 3,  // Operação TAC-Agregado (por período, até 30 dias)
})

// Tipos de Carga ANTT (1 a 12 - DCS PEF v1.1 seção 03 campo 15.3)
const TIPOS_CARGA_ANTT = Object.freeze({
  GRANEL_SOLIDO: 1,
  GRANEL_LIQUIDO: 2,
  FRIGORIFICADA_OU_AQUECIDA: 3,
  CONTEINERIZADA: 4,
  CARGA_GERAL: 5,
  NEOGRANEL: 6,
  PERIGOSA_GRANEL_SOLIDO: 7,
  PERIGOSA_GRANEL_LIQUIDO: 8,
  PERIGOSA_FRIGORIFICADA: 9,
  PERIGOSA_CONTEINERIZADA: 10,
  PERIGOSA_CARGA_GERAL: 11,
  GRANEL_PRESSURIZADA: 12,
})

// Tipos de Pagamento ANTT (DCS PEF v1.1 campo 16.1)
const TIPOS_PAGAMENTO_ANTT = Object.freeze({
  CARTAO_IP: 1,        // 1 - IP (cartão pré-pago emitido por IP ou IF)
  CONTA_CORRENTE: 2,   // 2 - Conta Corrente
  CONTA_POUPANCA: 3,   // 3 - Conta Poupança
  CONTA_PAGAMENTO: 4,  // 4 - Conta Pagamento
  OUTROS: 5,           // 5 - Outros (proibido para TAC ou equiparado - Regra B100)
  PIX: 6,              // 6 - PIX
})

// Atributo gerPgtoFin no NDD Cargo v4.2.12.0
const GER_PGTO_FIN_NDD = Object.freeze({
  CARTAO_NDD: 1,       // Movimentação financeira via NDD Cargo (cartão/conta IP)
  CONTA_CORRENTE: 2,   // Sem MF pela NDD (Conta Corrente externa)
  CONTA_POUPANCA: 3,   // Sem MF pela NDD (Conta Poupança externa)
  CONTA_PAGAMENTO: 4,  // Sem MF pela NDD (Conta Pagamento externa)
  OUTROS: 5,           // Outros (apenas ETC não equiparado)
  PIX: 6,              // PIX (com ou sem MF pela NDD)
})

// Rubricas de Ajuste / Adicional / Desconto NDD Cargo v4.2.12.0 (alterarOT_envio e encerrarOT_envio)
const RUBRICAS_AJUSTE_NDD = Object.freeze({
  FRETE: 1,            // 1 - Frete (permitido em alterarOT_envio)
  COMBUSTIVEL: 2,      // 2 - Combustível (permitido em alterarOT_envio)
  DESPESA: 3,          // 3 - Despesa / Estadia / Diária (permitido em alterarOT_envio)
  VALOR_TARIFA: 4,     // 4 - Valor de Tarifa (permitido em alterarOT_envio e encerrarOT_envio)
})

// Categorias de Pedágio NDD Cargo (0 a 16)
const CATEGORIAS_PEDAGIO_NDD = Object.freeze({
  ISENTO: 0,
  MOTO: 1,
  AUTO_2_EIXOS_SIMPLES: 2,
  AUTO_3_EIXOS_SIMPLES: 3,
  AUTO_4_EIXOS_SIMPLES: 4,
  ONIBUS_2_EIXOS_DUPLOS: 5,
  ONIBUS_3_EIXOS_DUPLOS: 6,
  CAMINHAO_2_EIXOS: 7,
  CAMINHAO_3_EIXOS: 8,
  CAMINHAO_4_EIXOS: 9,
  CAMINHAO_5_EIXOS: 10,
  CAMINHAO_6_EIXOS: 11,
  CAMINHAO_7_EIXOS: 12,
  CAMINHAO_8_EIXOS: 13,
  CAMINHAO_9_EIXOS: 14,
  CAMINHAO_10_EIXOS: 15,
  CAMINHAO_ACIMA_10_EIXOS: 16,
})

// Mapeamento de total de eixos de caminhão para Categoria de Pedágio NDD Cargo
function obterCategoriaPedagioNddPorEixos(totalEixos) {
  const eixos = Number(totalEixos) || 0
  if (eixos <= 0) return CATEGORIAS_PEDAGIO_NDD.ISENTO
  if (eixos === 2) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_2_EIXOS
  if (eixos === 3) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_3_EIXOS
  if (eixos === 4) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_4_EIXOS
  if (eixos === 5) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_5_EIXOS
  if (eixos === 6) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_6_EIXOS
  if (eixos === 7) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_7_EIXOS
  if (eixos === 8) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_8_EIXOS
  if (eixos === 9) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_9_EIXOS
  if (eixos === 10) return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_10_EIXOS
  return CATEGORIAS_PEDAGIO_NDD.CAMINHAO_ACIMA_10_EIXOS
}

// Mapeamento de total de eixos para categCombVeic do MDF-e 3.00b
// Domínio XSD mdfeModalRodoviario_v3.00.xsd:
// 02 = Veículo Comercial 2 eixos
// 04 = Veículo Comercial 3 eixos
// 06 = Veículo Comercial 4 eixos
// 07 = Veículo Comercial 5 eixos
// 08 = Veículo Comercial 6 eixos
// 10 = Veículo Comercial 7 eixos
// 11 = Veículo Comercial 8 eixos
// 12 = Veículo Comercial 9 eixos
// 13 = Veículo Comercial 10 eixos
// 14 = Veículo Comercial Acima de 10 eixos
function obterCategCombVeicMdfePorEixos(totalEixos) {
  const eixos = Number(totalEixos) || 0
  const mapa = {
    2: '02',
    3: '04',
    4: '06',
    5: '07',
    6: '08',
    7: '10',
    8: '11',
    9: '12',
    10: '13',
  }
  if (eixos > 10) return '14'
  return mapa[eixos] || '08' // default 6 eixos (carreta padrão) se não identificado
}

// Fornecedores de TAG/VPO homologados no NDD Cargo e respectivos CNPJs para MDF-e (CNPJForn)
const FORNECEDORES_VPO = Object.freeze({
  1: { codigo: 1, nome: 'ConectCar', cnpj: '16577631000108', tpValePed: '01' },
  2: { codigo: 2, nome: 'Sem Parar / Via Fácil (CGMP)', cnpj: '04088208000165', tpValePed: '01' },
  3: { codigo: 3, nome: 'Veloe', cnpj: '03046391000162', tpValePed: '01' },
  4: { codigo: 4, nome: 'Move Mais', cnpj: '18554959000193', tpValePed: '01' },
  5: { codigo: 5, nome: 'Ticket Log / Edenred', cnpj: '03506307000157', tpValePed: '01' },
  0: { codigo: 0, nome: 'NDD Cargo (Cartão/VPO)', cnpj: '05917486000140', tpValePed: '04' },
})

// URLs de Homologação e Produção
const ENDPOINTS = Object.freeze({
  NDDCARGO_REST: {
    HOMOLOGACAO: 'https://integra-api-hmg.nddcargo.com.br',
    PRODUCAO: 'https://integra-api.nddcargo.com.br', // A confirmar após homologação com time de implantação NDD
    AUTH_ENTRA: 'https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token',
    AUTH_LEGACY: 'https://web.nddcargo.com.br/ms/Auth/api/v1/Login',
  },
  NDDCARGO_SOAP: {
    HOMOLOGACAO: 'https://homologacao.nddcargo.com.br/wsagente/ExchangeMessage.asmx', // A confirmar URL do WS Agente/Cloud com NDD
    PRODUCAO: 'https://ws.nddcargo.com.br/wsagente/ExchangeMessage.asmx',
  },
  ANTT_PEF: {
    HOMOLOGACAO: 'https://appservices-hml.antt.gov.br/pefServices',
    PRODUCAO: 'https://appservices.antt.gov.br/pefServices',
  },
})

module.exports = {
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
}
