'use strict'

const { TIPOS_OPERACAO_ANTT, obterCategoriaPedagioNddPorEixos } = require('./constantes')

function somenteDigitos(valor) {
  if (valor === null || valor === undefined) return ''
  return String(valor).replace(/\D+/g, '')
}

function limparPlaca(placa) {
  if (!placa) return ''
  return String(placa).replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

/**
 * Regra B4 ANTT: Placa padrão brasileiro (AAA9999) ou Mercosul (AAA9A99)
 */
function validarPlaca(placa) {
  const limpa = limparPlaca(placa)
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(limpa)
}

/**
 * Regra B3 / B60 ANTT: RNTRC deve ter 9 dígitos.
 * Se informado 8 dígitos, deve ser completado com zero "0" à esquerda.
 * Se tiver 7 dígitos ou menos (ou mais de 9), é considerado inválido.
 */
function normalizarRntrc(rntrc) {
  const digitos = somenteDigitos(rntrc)
  if (digitos.length === 8) return '0' + digitos
  if (digitos.length === 9) return digitos
  return null
}

/**
 * Validação algorítmica de CPF (11 dígitos e dígitos verificadores).
 */
function validarCpf(cpf) {
  const d = somenteDigitos(cpf)
  if (d.length !== 11) return false
  if (/^(\d)\1{10}$/.test(d)) return false
  let soma = 0
  for (let i = 0; i < 9; i++) soma += Number(d[i]) * (10 - i)
  let resto = (soma * 10) % 11
  if (resto === 10) resto = 0
  if (resto !== Number(d[9])) return false
  soma = 0
  for (let i = 0; i < 10; i++) soma += Number(d[i]) * (11 - i)
  resto = (soma * 10) % 11
  if (resto === 10) resto = 0
  return resto === Number(d[10])
}

/**
 * Validação algorítmica de CNPJ (14 dígitos e dígitos verificadores).
 */
function validarCnpj(cnpj) {
  const d = somenteDigitos(cnpj)
  if (d.length !== 14) return false
  if (/^(\d)\1{13}$/.test(d)) return false
  const pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  const pesos2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  let soma = 0
  for (let i = 0; i < 12; i++) soma += Number(d[i]) * pesos1[i]
  let resto = soma % 11
  const dv1 = resto < 2 ? 0 : 11 - resto
  if (dv1 !== Number(d[12])) return false
  soma = 0
  for (let i = 0; i < 13; i++) soma += Number(d[i]) * pesos2[i]
  resto = soma % 11
  const dv2 = resto < 2 ? 0 : 11 - resto
  return dv2 === Number(d[13])
}

function validarCpfOuCnpj(doc) {
  const d = somenteDigitos(doc)
  if (d.length === 11) return validarCpf(d)
  if (d.length === 14) return validarCnpj(d)
  return false
}

/**
 * Extrai código FEBRABAN (3 dígitos) de strings como "341 - Itaú" ou "341"
 */
function extrairCodigoBanco(bancoStr) {
  if (!bancoStr) return ''
  const match = String(bancoStr).trim().match(/^(\d{1,3})/)
  return match ? match[1].padStart(3, '0') : ''
}

/**
 * Infere se o veículo é automotor (tração) ou implemento (reboque/semirreboque)
 * com base nos dados do SA LOG (`papel`, `tipo`).
 */
function ehVeiculoAutomotor(veiculo) {
  if (!veiculo) return true
  const tipoUpper = String(veiculo.tipo || '').toUpperCase()
  const papelUpper = String(veiculo.papel || '').toUpperCase()
  const frotaUpper = String(veiculo.tipoFrota || '').toUpperCase()
  if (
    veiculo.tipo === 2 ||
    tipoUpper === '2' ||
    tipoUpper === 'CARRETA' ||
    tipoUpper === 'REBOQUE' ||
    tipoUpper === 'SEMI_REBOQUE' ||
    tipoUpper === 'IMPLEMENTO' ||
    papelUpper === 'IMPLEMENTO' ||
    papelUpper === 'CARRETA' ||
    papelUpper === 'REBOQUE' ||
    frotaUpper === 'SEMI_REBOQUE' ||
    frotaUpper === 'REBOQUE'
  ) {
    return false
  }
  return true
}

/**
 * Obtém a quantidade de eixos de um veículo ou infere um valor padrão se permitido,
 * mas também permite validar estritamente quando exigido.
 */
function obterEixosVeiculo(veiculo) {
  const informado = veiculo?.qtdEixos ?? veiculo?.eixos ?? veiculo?.numeroEixos ?? veiculo?.NumeroEixos
  if (informado !== undefined && informado !== null && informado !== '') {
    return Number(informado)
  }
  return null
}

/**
 * Determina o tipoOperacao ANTT (1=Lotação, 2=Fracionada, 3=TAC-Agregado)
 * a partir dos parâmetros da viagem/contrato.
 */
function resolverTipoOperacao({ contrato, contratado, viagem }) {
  const explicito = contrato?.tipoOperacao ?? viagem?.tipoOperacao
  if (explicito === 1 || explicito === 2 || explicito === 3) return explicito
  if (explicito === 'LOTACAO') return TIPOS_OPERACAO_ANTT.LOTACAO
  if (explicito === 'FRACIONADA' || explicito === 'FRACIONADO') return TIPOS_OPERACAO_ANTT.FRACIONADA
  if (explicito === 'TAC_AGREGADO') return TIPOS_OPERACAO_ANTT.TAC_AGREGADO

  // Observação: No SA LOG, um parceiro AGREGADO pode emitir CIOT padrão/lotação por viagem (tipoOperacao=1)
  // ou CIOT por período de TAC-Agregado (tipoOperacao=3) quando `ciotPorPeriodo: true` for indicado.
  if (contrato?.ciotPorPeriodo || viagem?.ciotPorPeriodo) {
    return TIPOS_OPERACAO_ANTT.TAC_AGREGADO
  }
  return TIPOS_OPERACAO_ANTT.LOTACAO
}

/**
 * Valida regras da ANTT (DCS PEF v1.1) e do NDD Cargo v4.2.12.0 para geração de CIOT.
 * Retorna `{ valido: true }` ou `{ valido: false, codigo, mensagem, orientacao }`.
 */
function validarEntradaGerarCiot({ contrato, contratado, motorista, veiculos, viagem, contratante }) {
  if (!contrato) {
    return {
      valido: false,
      codigo: '229',
      mensagem: 'Rejeição: O campo contrato é obrigatório.',
      orientacao: 'Informe os dados do Contrato de Frete.',
    }
  }
  if (!contratado) {
    return {
      valido: false,
      codigo: '229',
      mensagem: 'Rejeição: O campo contratado é obrigatório.',
      orientacao: 'Informe o parceiro contratado (proprietário/transportador).',
    }
  }

  const docContratado = somenteDigitos(contratado.documento || contrato.contratadoDocumento)
  if (!docContratado || (docContratado.length !== 11 && docContratado.length !== 14)) {
    return {
      valido: false,
      codigo: '205',
      mensagem: 'Rejeição: O campo CpfCnpjContratado é inválido.',
      orientacao: 'O CPF (11 dígitos) ou CNPJ (14 dígitos) do contratado deve ser válido.',
    }
  }

  // Regra B3 e B60: RNTRC do contratado (8 ou 9 dígitos -> normaliza para 9)
  const rntrcContratado = normalizarRntrc(contratado.rntrc)
  if (!rntrcContratado) {
    return {
      valido: false,
      codigo: '205',
      mensagem: 'Rejeição: O campo RNTRCContratado é inválido.',
      orientacao: 'Informe o RNTRC do transportador com 8 ou 9 dígitos numéricos (Regra B60 ANTT).',
    }
  }

  // Regra B14: RNTRC inativo simulado
  if (contratado.rntrcAtivo === false || contratado.rntrc === '000000000') {
    return {
      valido: false,
      codigo: '216',
      mensagem: 'Rejeição: CPF/CNPJ e RNTRC informados não correspondem a um transportador com RNTRC ativo.',
      orientacao: 'Verifique a situação cadastral do transportador no RNTRC/ANTT.',
    }
  }

  const docContratante = somenteDigitos(contratante?.cnpj || contrato?.contratanteCnpj)
  if (!docContratante || docContratante.length !== 14) {
    return {
      valido: false,
      codigo: '229',
      mensagem: 'Rejeição: O campo CpfCnpjContratante é obrigatório.',
      orientacao: 'Configure o CNPJ da empresa contratante (SA LOG).',
    }
  }

  // Regra B80 e B120: ValorFrete > 0 e Piso Mínimo
  const valorFrete = Number(contrato.valorBrutoFrete ?? viagem?.valorFreteContratado ?? 0)
  if (!(valorFrete > 0)) {
    return {
      valido: false,
      codigo: '319',
      mensagem: 'Rejeição: O valor do frete deve ser informado',
      orientacao: 'Informe um valorBrutoFrete maior que zero (Regra B120 ANTT).',
    }
  }
  if (viagem?.pisoMinimoFrete && valorFrete < Number(viagem.pisoMinimoFrete)) {
    return {
      valido: false,
      codigo: '291',
      mensagem: 'Rejeição: O valor do frete informado é menor do que o valor mínimo de frete estabelecido.',
      orientacao: `Ajuste o valor do frete para no mínimo R$ ${Number(viagem.pisoMinimoFrete).toFixed(2)} (Regra B80 ANTT / MP 1.343/2026).`,
    }
  }

  // Veículos (Regras B5, B49, B83, B84, B101, B117)
  const listaVeiculos = Array.isArray(veiculos) ? veiculos : []
  if (listaVeiculos.length === 0) {
    return {
      valido: false,
      codigo: '229',
      mensagem: 'Rejeição: O campo Veiculos é obrigatório.',
      orientacao: 'Informe ao menos o veículo de tração da viagem.',
    }
  }
  if (listaVeiculos.length > 5) {
    return {
      valido: false,
      codigo: '276',
      mensagem: 'Rejeição: Somente é permitido informar até 5 veículos para uma declaração de operação de transporte',
      orientacao: 'Reduza a lista de veículos para no máximo 5 placas (Regra B49 ANTT).',
    }
  }

  const placasVistas = new Set()
  let qtdAutomotores = 0
  let qtdImplementos = 0
  let temCavaloTrator = false

  for (const v of listaVeiculos) {
    const placa = limparPlaca(v.placa)
    if (!validarPlaca(placa)) {
      return {
        valido: false,
        codigo: '205',
        mensagem: `Rejeição: O campo Placa (${v.placa || 'vazio'}) é inválido.`,
        orientacao: 'Utilize placa no padrão AAA9999 ou Mercosul AAA9A99 (Regra B4 ANTT).',
      }
    }
    if (placasVistas.has(placa)) {
      return {
        valido: false,
        codigo: '268',
        mensagem: 'Rejeição: Existe duplicidade de placa na lista informada',
        orientacao: `Remova a placa duplicada ${placa} (Regra B5 ANTT).`,
      }
    }
    placasVistas.add(placa)

    const automotor = ehVeiculoAutomotor(v)
    if (automotor) {
      qtdAutomotores++
      if (
        String(v.tipoFrota || '').toUpperCase().includes('CARRETA') ||
        String(v.tipoFrota || '').toUpperCase().includes('CAVALO') ||
        v.ehCavaloTrator === true
      ) {
        temCavaloTrator = true
      }
    } else {
      qtdImplementos++
    }

    const eixos = obterEixosVeiculo(v)
    if (eixos === null || Number.isNaN(eixos)) {
      return {
        valido: false,
        codigo: '229',
        mensagem: `Rejeição: O campo NumeroEixos (qtdEixos) do veículo ${placa} é obrigatório.`,
        orientacao: 'Informe a quantidade de eixos no cadastro do veículo (2 a 4 para automotor, 1 a 4 para implemento).',
      }
    }
    if (automotor && (eixos < 2 || eixos > 4)) {
      return {
        valido: false,
        codigo: '210',
        mensagem: 'Rejeição: Quantidade de eixos inválida para o tipo de veículo informado.',
        orientacao: `Veículo automotor (${placa}) deve ter entre 2 e 4 eixos (Regra B101 ANTT). Recebido: ${eixos}.`,
      }
    }
    if (!automotor && (eixos < 1 || eixos > 4)) {
      return {
        valido: false,
        codigo: '210',
        mensagem: 'Rejeição: Quantidade de eixos inválida para o tipo de veículo informado.',
        orientacao: `Implemento rodoviário (${placa}) deve ter entre 1 e 4 eixos (Regra B101 ANTT). Recebido: ${eixos}.`,
      }
    }
  }

  if (qtdAutomotores === 0) {
    return {
      valido: false,
      codigo: '293',
      mensagem: 'Rejeição: É necessário informar ao menos um veículo do tipo automotor.',
      orientacao: 'Inclua o veículo de tração na operação (Regra B83 ANTT).',
    }
  }
  if (qtdAutomotores > 1) {
    return {
      valido: false,
      codigo: '294',
      mensagem: 'Rejeição: Somente um veículo deve ser do tipo automotor.',
      orientacao: 'Classifique os reboques/carretas com papel="IMPLEMENTO" ou tipo=2 (Regra B84 ANTT).',
    }
  }

  const tipoOperacao = resolverTipoOperacao({ contrato, contratado, viagem })

  // Regra B117: Cavalo-trator exige implemento em Lotação (1) ou Fracionada (2),
  // exceto quando for contratação apenas de veículo automotor (ex.: permiteSemImplemento)
  if (
    (tipoOperacao === TIPOS_OPERACAO_ANTT.LOTACAO || tipoOperacao === TIPOS_OPERACAO_ANTT.FRACIONADA) &&
    temCavaloTrator &&
    qtdImplementos === 0 &&
    Boolean(contrato.exigirImplementoCavalo)
  ) {
    return {
      valido: false,
      codigo: '316',
      mensagem: 'Rejeição: É obrigatório informar ao menos um implemento quando o veículo automotor for do tipo cavalo-trator.',
      orientacao: 'Informe os dados do veículo da carreta/semirreboque vinculada (Regra B117 ANTT).',
    }
  }

  // Datas de início e fim (Regras B12, B13, B21, B30)
  const dtInicio = (viagem?.coletaPrevista || contrato?.dataInicioViagem || '').slice(0, 10)
  const dtFim = (viagem?.entregaPrevista || contrato?.dataFimViagem || '').slice(0, 10)
  if (dtInicio && dtFim) {
    const d1 = new Date(dtInicio + 'T00:00:00Z')
    const d2 = new Date(dtFim + 'T00:00:00Z')
    if (d2 < d1) {
      return {
        valido: false,
        codigo: '270',
        mensagem: 'Rejeição: A data prevista para término da viagem deve ser maior ou igual a data de início da viagem.',
        orientacao: 'Corrija as datas coletaPrevista e entregaPrevista (Regra B13 ANTT).',
      }
    }
    const diffDias = Math.round((d2 - d1) / (1000 * 60 * 60 * 24))
    if (tipoOperacao === TIPOS_OPERACAO_ANTT.TAC_AGREGADO && diffDias > 30) {
      return {
        valido: false,
        codigo: '250',
        mensagem: 'Rejeição: O intervalo entre a data de início e a data de fim da viagem, para operação de transporte do tipo TAC-Agregado, não pode ser superior a 30 dias.',
        orientacao: 'Reduza o período da operação TAC-Agregado para no máximo 30 dias (Regra B30 ANTT).',
      }
    }
    if (tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO && diffDias > 90) {
      return {
        valido: false,
        codigo: '234',
        mensagem: 'Rejeição: O intervalo entre a data de início e a data de fim da viagem não pode ser superior a 90 dias.',
        orientacao: 'Reduza o período da viagem para no máximo 90 dias (Regra B21 ANTT).',
      }
    }
  }

  // Regra B27: TAC-Agregado só pode ser contratado com TAC
  if (tipoOperacao === TIPOS_OPERACAO_ANTT.TAC_AGREGADO && contratado.modalidadeParceiro === 'ETC_PJ' && !contratado.equiparadoTac) {
    return {
      valido: false,
      codigo: '247',
      mensagem: 'Rejeição: O contratado informado deve ser do tipo TAC para operações do tipo TAC-Agregado.',
      orientacao: 'Altere o tipoOperacao para 1 (Lotação) ou contrate um TAC (Regra B27 ANTT).',
    }
  }

  // Regra B100: Restrição de tipo de pagamento = 5 (Outros) para TAC ou equiparado
  const ehTacOuEquiparado = contratado.modalidadeParceiro === 'TAC_PF' || docContratado.length === 11 || Boolean(contratado.equiparadoTac)
  if (ehTacOuEquiparado && (contrato.tipoPagamento === 5 || contrato.meioPagamento === 'OUTROS')) {
    return {
      valido: false,
      codigo: '204',
      mensagem: 'Rejeição: Não é permitido o tipo de pagamento informado para transportador TAC ou equiparado.',
      orientacao: 'Para TAC ou equiparado, utilize PIX (6), Cartão IP (1) ou Conta Bancária (2/3/4) (Regra B100 ANTT).',
    }
  }

  return { valido: true }
}

module.exports = {
  somenteDigitos,
  limparPlaca,
  validarPlaca,
  normalizarRntrc,
  validarCpf,
  validarCnpj,
  validarCpfOuCnpj,
  extrairCodigoBanco,
  ehVeiculoAutomotor,
  obterEixosVeiculo,
  resolverTipoOperacao,
  validarEntradaGerarCiot,
  obterCategoriaPedagioNddPorEixos,
}
