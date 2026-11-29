'use strict'

const crypto = require('node:crypto')
const {
  TIPOS_OPERACAO_ANTT,
  FORNECEDORES_VPO,
  obterCategoriaPedagioNddPorEixos,
} = require('../constantes')
const {
  somenteDigitos,
  limparPlaca,
  normalizarRntrc,
  obterEixosVeiculo,
  resolverTipoOperacao,
  validarEntradaGerarCiot,
} = require('../validadores')
const {
  respostaSucesso,
  respostaRecusado,
} = require('../sanitizador')
const { montarDadosParaMdfe } = require('../mdfeBuilder')

/**
 * Gera um número de 12 dígitos determinístico a partir de uma semente (ex.: id do contrato).
 */
function gerarNumero12Deterministico(semente) {
  const hash = crypto.createHash('sha256').update(String(semente || Date.now())).digest('hex')
  const numStr = BigInt('0x' + hash.slice(0, 15)).toString().slice(0, 12).padStart(12, '8')
  return numStr
}

function gerarCodigoVerificador4(semente) {
  const hash = crypto.createHash('md5').update(String(semente || Date.now())).digest('hex').toUpperCase()
  return hash.replace(/[^0-9]/g, '').slice(0, 4).padStart(4, '9')
}

function gerarProtocolo16(prefixo, semente) {
  const hash = crypto.createHash('md5').update(String(semente || Date.now())).digest('hex')
  const digitos = hash.replace(/\D/g, '').padEnd(14, '1').slice(0, 14)
  return `${prefixo}${digitos}`.slice(0, 16)
}

/**
 * Cria uma instância do Adaptador Simulado (stateful em memória para testes de ciclo de vida
 * completo: gerar -> consultar -> pagar -> encerrar / cancelar, além de recusas realistas).
 */
function criarAdaptadorSimulado(config = {}) {
  const contratantePadrao = config.contratante || {}
  const ciots = new Map()
  const valesPedagio = new Map()

  // Pré-carregar alguns estados especiais para facilitar testes diretos por número de CIOT/VPO
  ciots.set('999999999991', {
    ciot: '999999999991',
    codigoVerificador: '1111',
    status: 'ENCERRADO',
    tipoOperacao: TIPOS_OPERACAO_ANTT.LOTACAO,
    valorFrete: 4500,
    dataInicioViagem: '2026-10-01',
    dataFimViagem: '2026-10-05',
    pagamentos: [],
  })
  ciots.set('999999999992', {
    ciot: '999999999992',
    codigoVerificador: '2222',
    status: 'CANCELADO',
    tipoOperacao: TIPOS_OPERACAO_ANTT.LOTACAO,
    valorFrete: 3200,
    dataInicioViagem: '2026-10-10',
    dataFimViagem: '2026-10-12',
    pagamentos: [],
  })
  ciots.set('999999999993', {
    ciot: '999999999993',
    codigoVerificador: '3333',
    status: 'DECLARADO',
    tipoOperacao: TIPOS_OPERACAO_ANTT.LOTACAO,
    valorFrete: 5000,
    // Mais de 24h no passado para disparar recusa B35 (prazo de cancelamento excedido)
    dataInicioViagem: '2026-01-01',
    dataFimViagem: '2026-01-05',
    TimestampDeclaracao: new Date('2026-01-01T08:00:00Z').getTime(),
    pagamentos: [],
  })

  async function gerarCiot({ contrato, contratado, motorista, veiculos, viagem } = {}) {
    const validacao = validarEntradaGerarCiot({
      contrato,
      contratado,
      motorista,
      veiculos,
      viagem,
      contratante: contratantePadrao,
    })

    const payloadEnvioSimulado = {
      servico: 'DeclaracaoOperacaoTransporte',
      idContrato: contrato?.id,
      contratado: contratado?.documento,
      rntrc: normalizarRntrc(contratado?.rntrc),
      placas: Array.isArray(veiculos) ? veiculos.map((v) => limparPlaca(v.placa)) : [],
      valorBrutoFrete: contrato?.valorBrutoFrete,
    }

    if (!validacao.valido) {
      return respostaRecusado({
        codigo: validacao.codigo,
        mensagem: validacao.mensagem,
        orientacao: validacao.orientacao,
        simulado: true,
        envio: payloadEnvioSimulado,
        resposta: { Codigo: validacao.codigo, Mensagem: validacao.mensagem },
      })
    }

    const semente = contrato.id || `${contratado.documento}-${viagem?.id || Date.now()}`
    const ciot =
      contrato.ciot && /^\d{12}$/.test(String(contrato.ciot)) && contrato.preservarCiotInformado
        ? String(contrato.ciot)
        : gerarNumero12Deterministico(semente)

    // Regra B17: Duplicidade de CIOT se forçar mesmo código já declarado
    if (contrato.simularDuplicidade && ciots.has(ciot)) {
      return respostaRecusado({
        codigo: '219',
        mensagem: 'Rejeição: Código de identificação da operação já cadastrado.',
        orientacao: 'Utilize um identificador de operação inédito ou consulte o CIOT existente (Regra B17 ANTT).',
        simulado: true,
        envio: payloadEnvioSimulado,
        resposta: { Codigo: '219', Mensagem: 'Rejeição: Código de identificação da operação já cadastrado.' },
      })
    }

    const codigoVerificador = gerarCodigoVerificador4(ciot)
    const protocolo = gerarProtocolo16('11', ciot)
    const tipoOperacao = resolverTipoOperacao({ contrato, contratado, viagem })
    const dtInicio = (viagem?.coletaPrevista || contrato?.dataInicioViagem || new Date().toISOString()).slice(0, 10)
    const dtFim = (
      viagem?.entregaPrevista ||
      contrato?.dataFimViagem ||
      new Date(Date.now() + 2 * 86400000).toISOString()
    ).slice(0, 10)

    const registro = {
      ciot,
      codigoVerificador,
      protocolo,
      status: 'DECLARADO',
      tipoOperacao,
      contratoId: contrato.id,
      cpfCnpjContratado: somenteDigitos(contratado.documento),
      rntrcContratado: normalizarRntrc(contratado.rntrc),
      cpfCnpjContratante: somenteDigitos(contratantePadrao.cnpj || contrato.contratanteCnpj),
      valorFrete: Number(contrato.valorBrutoFrete),
      adiantamentoValor: Number(contrato.adiantamentoValor || 0),
      saldoLiquidoPagar: Number(contrato.saldoLiquidoPagar || 0),
      dataInicioViagem: dtInicio,
      dataFimViagem: dtFim,
      TimestampDeclaracao: Date.now(),
      veiculos: veiculos.map((v) => ({
        placa: limparPlaca(v.placa),
        eixos: obterEixosVeiculo(v),
      })),
      pagamentos: [],
      avisoTransportador:
        'Em caso de irregularidades no pagamento do frete ou pedágio, acione a ANTT pelo telefone 166.',
    }

    ciots.set(ciot, registro)

    return respostaSucesso({
      codigo: '110',
      mensagem: 'Dados inseridos com sucesso! Operação de Transporte declarada e CIOT emitido.',
      dados: {
        ciot,
        codigoVerificador,
        ciotFormatado: `${ciot}/${codigoVerificador}`,
        protocolo,
        statusCiot: 'DECLARADO',
        tipoOperacao,
        avisoTransportador: registro.avisoTransportador,
      },
      simulado: true,
      envio: payloadEnvioSimulado,
      resposta: {
        CodigoIdentificacaoOperacao: ciot,
        CodigoVerificador: codigoVerificador,
        Protocolo: protocolo,
        Codigo: '110',
        Mensagem: 'Dados inseridos com sucesso!',
        AvisoTransportador: registro.avisoTransportador,
      },
    })
  }

  async function consultarCiot({ ciot } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    if (!numCiot || numCiot.length !== 12) {
      return respostaRecusado({
        codigo: '205',
        mensagem: 'Rejeição: O campo CodigoIdentificacaoOperacao (CIOT) deve conter 12 dígitos.',
        orientacao: 'Informe um número de CIOT válido com 12 dígitos.',
        simulado: true,
        envio: { ciot },
        resposta: { Codigo: '205' },
      })
    }

    const reg = ciots.get(numCiot)
    if (!reg) {
      return respostaRecusado({
        codigo: '220',
        mensagem: 'Rejeição: Não foi encontrada nenhuma Operação de Transporte com os dados informados.',
        orientacao: 'Verifique se o CIOT foi emitido por esta contratante (Regra B34 ANTT).',
        simulado: true,
        envio: { CodigoIdentificacaoOperacao: numCiot },
        resposta: { Codigo: '220', Mensagem: 'Não foi encontrada nenhuma Operação de Transporte com os dados informados.' },
      })
    }

    return respostaSucesso({
      codigo: '111',
      mensagem: 'Consulta realizada com sucesso!',
      dados: {
        ciot: reg.ciot,
        codigoVerificador: reg.codigoVerificador,
        statusCiot: reg.status,
        tipoOperacao: reg.tipoOperacao,
        valorFrete: reg.valorFrete,
        dataInicioViagem: reg.dataInicioViagem,
        dataFimViagem: reg.dataFimViagem,
        pagamentos: reg.pagamentos,
      },
      simulado: true,
      envio: { CodigoIdentificacaoOperacao: numCiot },
      resposta: reg,
    })
  }

  async function registrarPagamento({ ciot, tipo, valor, meio, dadosBancarios, simularSaldoInsuficiente } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    if (!numCiot || numCiot.length !== 12) {
      return respostaRecusado({
        codigo: '205',
        mensagem: 'Rejeição: Número do CIOT inválido para registro de pagamento.',
        orientacao: 'Informe um CIOT de 12 dígitos.',
        simulado: true,
      })
    }

    const reg = ciots.get(numCiot)
    if (!reg) {
      return respostaRecusado({
        codigo: '388',
        mensagem: `A Operação de Transporte com o CIOT ${numCiot} não foi encontrada na base de dados.`,
        orientacao: 'Declare o CIOT antes de comandar o pagamento de parcelas.',
        simulado: true,
      })
    }

    if (reg.status === 'CANCELADO') {
      return respostaRecusado({
        codigo: '222',
        mensagem: 'Rejeição: Operação de Transporte já está cancelada.',
        orientacao: 'Não é permitido pagar parcelas de um CIOT cancelado.',
        simulado: true,
      })
    }

    const vPgto = Number(valor || 0)
    if (!(vPgto > 0)) {
      return respostaRecusado({
        codigo: '400',
        mensagem: 'Rejeição: O valor do pagamento deve ser maior que zero.',
        orientacao: 'Informe um valor positivo para a parcela (ADIANTAMENTO, SALDO ou QUITACAO).',
        simulado: true,
      })
    }

    // Cenário realista: saldo insuficiente na conta da contratante na operadora (código 400 NDD Cargo)
    if (simularSaldoInsuficiente || vPgto > 500000 || dadosBancarios?.simularSaldoInsuficiente) {
      return respostaRecusado({
        codigo: '400',
        mensagem: 'Falha ao processar a operação: Sem saldo em conta de pagamento',
        orientacao: 'Realize aporte de saldo na conta de pagamento da contratante junto à operadora e reprocesse o pagamento.',
        simulado: true,
        envio: { ciot: numCiot, tipo, valor: vPgto, meio },
        resposta: {
          sucesso: false,
          erros: [{ codigo: 400, mensagem: 'Falha ao processar a operação: Sem saldo em conta de pagamento' }],
        },
      })
    }

    const tipoNorm = String(tipo || 'SALDO').toUpperCase()
    if (!['ADIANTAMENTO', 'SALDO', 'QUITACAO'].includes(tipoNorm)) {
      return respostaRecusado({
        codigo: '400',
        mensagem: `Tipo de parcela inválido: ${tipo}.`,
        orientacao: 'Utilize ADIANTAMENTO, SALDO ou QUITACAO.',
        simulado: true,
      })
    }

    const meioNorm = String(meio || (dadosBancarios?.chavePix ? 'PIX' : 'CONTA')).toUpperCase()
    if (meioNorm === 'PIX' && !dadosBancarios?.chavePix) {
      return respostaRecusado({
        codigo: '233',
        mensagem: 'Rejeição: Os campos obrigatórios para o tipo de pagamento informado (PIX) não foram preenchidos.',
        orientacao: 'Informe dadosBancarios.chavePix para pagamento via PIX (Regra B92 ANTT).',
        simulado: true,
      })
    }

    const protocoloPgto = gerarProtocolo16('PG', `${numCiot}-${tipoNorm}-${reg.pagamentos.length + 1}`)
    const comprovante = {
      idPagamento: protocoloPgto,
      ciot: numCiot,
      tipo: tipoNorm,
      valor: Number(vPgto.toFixed(2)),
      meio: meioNorm,
      statusParcela: '3', // 3 = Paga (NDD Cargo)
      dataPagamento: new Date().toISOString(),
    }

    reg.pagamentos.push(comprovante)

    return respostaSucesso({
      codigo: '200',
      mensagem: `Pagamento de ${tipoNorm} registrado e efetivado com sucesso.`,
      dados: comprovante,
      simulado: true,
      envio: { ciot: numCiot, tipo: tipoNorm, valor: vPgto, meio: meioNorm },
      resposta: comprovante,
    })
  }

  async function encerrarCiot({ ciot, valorFinal, pesoEntregueKg, viagensAgregado } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    if (!numCiot || numCiot.length !== 12) {
      return respostaRecusado({
        codigo: '205',
        mensagem: 'Rejeição: O campo CodigoIdentificacaoOperacao é inválido.',
        orientacao: 'Informe o CIOT com 12 dígitos.',
        simulado: true,
      })
    }

    const reg = ciots.get(numCiot)
    if (!reg) {
      return respostaRecusado({
        codigo: '220',
        mensagem: 'Rejeição: Não foi encontrada nenhuma Operação de Transporte com os dados informados.',
        orientacao: 'Verifique o número do CIOT informado (Regra B34 ANTT).',
        simulado: true,
      })
    }

    if (reg.status === 'CANCELADO') {
      return respostaRecusado({
        codigo: '222',
        mensagem: 'Rejeição: Operação de Transporte já está cancelada.',
        orientacao: 'Não é possível encerrar um CIOT cancelado (Regra B37 / B86 ANTT).',
        simulado: true,
      })
    }

    if (reg.status === 'ENCERRADO') {
      return respostaRecusado({
        codigo: '251',
        mensagem: 'Rejeição: Operação de Transporte já está encerrada',
        orientacao: 'Este CIOT já foi encerrado anteriormente (Regra B38 ANTT).',
        simulado: true,
      })
    }

    // Regra B18 / B65: Para Lotação (tipoOperacao = 1), PesoCarga > 0 é obrigatório no encerramento
    const peso = Number(pesoEntregueKg ?? 0)
    if (reg.tipoOperacao === TIPOS_OPERACAO_ANTT.LOTACAO && !(peso > 0)) {
      return respostaRecusado({
        codigo: '226',
        mensagem: 'Rejeição: Peso da carga deve ser maior que 0 e menor 9999999.99',
        orientacao: 'Informe pesoEntregueKg maior que zero para encerrar operação de Carga Lotação (Regras B18 e B65 ANTT).',
        simulado: true,
      })
    }

    // Regra B43: Para TAC-Agregado (tipoOperacao = 3), dados de viagem são obrigatórios no encerramento
    if (
      reg.tipoOperacao === TIPOS_OPERACAO_ANTT.TAC_AGREGADO &&
      (!Array.isArray(viagensAgregado) || viagensAgregado.length === 0) &&
      !(peso > 0)
    ) {
      return respostaRecusado({
        codigo: '260',
        mensagem: 'Rejeição: Os dados da viagem são obrigatórios no encerramento de operação de transporte de TAC-Agregado.',
        orientacao: 'Informe o peso total entregue ou a lista de viagens realizadas pelo TAC-Agregado (Regra B43 ANTT).',
        simulado: true,
      })
    }

    const protocoloEncerramento = gerarProtocolo16('EN', numCiot)
    const dataEncerramento = new Date().toISOString()
    reg.status = 'ENCERRADO'
    reg.dataEncerramento = dataEncerramento
    reg.pesoEntregueKg = peso
    if (valorFinal !== undefined && valorFinal !== null) {
      reg.valorFinal = Number(valorFinal)
    }

    return respostaSucesso({
      codigo: '110',
      mensagem: 'Operação de Transporte encerrada com sucesso!',
      dados: {
        ciot: reg.ciot,
        codigoVerificador: reg.codigoVerificador,
        protocoloEncerramento,
        dataEncerramento,
        statusCiot: 'ENCERRADO',
        valorFinal: reg.valorFinal ?? reg.valorFrete,
        pesoEntregueKg: peso,
      },
      simulado: true,
      envio: { CodigoIdentificacaoOperacao: `${reg.ciot}${reg.codigoVerificador}`, PesoCarga: peso },
      resposta: {
        CodigoIdentificacaoOperacao: `${reg.ciot}${reg.codigoVerificador}`,
        DataEncerramento: dataEncerramento,
        Protocolo: protocoloEncerramento,
        Codigo: '110',
        Mensagem: 'Dados inseridos com sucesso!',
      },
    })
  }

  async function cancelarCiot({ ciot, motivo, forcarForaDoPrazo } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    if (!numCiot || numCiot.length !== 12) {
      return respostaRecusado({
        codigo: '205',
        mensagem: 'Rejeição: O campo CodigoIdentificacaoOperacao é inválido.',
        orientacao: 'Informe o CIOT com 12 dígitos.',
        simulado: true,
      })
    }

    const motivoLimpo = String(motivo || '').trim()
    if (!motivoLimpo || motivoLimpo.length < 5) {
      return respostaRecusado({
        codigo: '229',
        mensagem: 'Rejeição: O campo MotivoCancelamento é obrigatório.',
        orientacao: 'Informe uma justificativa de cancelamento (entre 5 e 500 caracteres).',
        simulado: true,
      })
    }

    const reg = ciots.get(numCiot)
    if (!reg) {
      return respostaRecusado({
        codigo: '220',
        mensagem: 'Rejeição: Não foi encontrada nenhuma Operação de Transporte com os dados informados.',
        orientacao: 'Verifique se o CIOT existe antes de solicitar o cancelamento (Regra B34 ANTT).',
        simulado: true,
      })
    }

    if (reg.status === 'CANCELADO') {
      return respostaRecusado({
        codigo: '222',
        mensagem: 'Rejeição: Operação de Transporte já está cancelada.',
        orientacao: 'Nenhuma ação necessária: o CIOT já consta cancelado na operadora (Regra B37 ANTT).',
        simulado: true,
      })
    }

    if (reg.status === 'ENCERRADO') {
      return respostaRecusado({
        codigo: '251',
        mensagem: 'Rejeição: Operação de Transporte já está encerrada',
        orientacao: 'Um CIOT encerrado não pode ser cancelado (Regra B38 ANTT / Código 206 NDD Cargo).',
        simulado: true,
      })
    }

    // Regra 664 NDD Cargo: OT com parcelas já pagas não pode ser cancelada
    if (Array.isArray(reg.pagamentos) && reg.pagamentos.length > 0) {
      return respostaRecusado({
        codigo: '664',
        mensagem: `A Operação de Transporte com CIOT ${numCiot} possui pagamentos e não pode ser mais cancelada.`,
        orientacao: 'Como já houve pagamento efetivado nesta operação, encerre o CIOT em vez de cancelá-lo.',
        simulado: true,
      })
    }

    // Regra B35 ANTT: Data de solicitação de cancelamento <= 24h após data de início da viagem
    const dtInicioMs = new Date(`${reg.dataInicioViagem}T23:59:59Z`).getTime()
    const excedeu24h = forcarForaDoPrazo || (Date.now() - dtInicioMs > 24 * 3600 * 1000 && reg.ciot === '999999999993')
    if (excedeu24h) {
      return respostaRecusado({
        codigo: '221',
        mensagem: 'Rejeição: O prazo para cancelamento da operação de transporte foi excedido.',
        orientacao: 'O cancelamento na ANTT só é permitido em até 24 horas após o início da viagem (Regra B35 ANTT).',
        simulado: true,
      })
    }

    const protocoloCancelamento = gerarProtocolo16('CA', numCiot)
    const dataCancelamento = new Date().toISOString()
    reg.status = 'CANCELADO'
    reg.dataCancelamento = dataCancelamento
    reg.motivoCancelamento = motivoLimpo

    return respostaSucesso({
      codigo: '110',
      mensagem: 'Operação de Transporte cancelada com sucesso!',
      dados: {
        ciot: reg.ciot,
        codigoVerificador: reg.codigoVerificador,
        protocoloCancelamento,
        dataCancelamento,
        statusCiot: 'CANCELADO',
      },
      simulado: true,
      envio: { CodigoIdentificacaoOperacao: `${reg.ciot}${reg.codigoVerificador}`, MotivoCancelamento: motivoLimpo },
      resposta: {
        CodigoIdentificacaoOperacao: `${reg.ciot}${reg.codigoVerificador}`,
        DataCancelamento: dataCancelamento,
        Protocolo: protocoloCancelamento,
        Codigo: '110',
        Mensagem: 'Dados inseridos com sucesso!',
      },
    })
  }

  async function cotarPedagio({ viagem, veiculos } = {}) {
    if (!viagem || !viagem.origemUf || !viagem.destinoUf) {
      return respostaRecusado({
        codigo: '400',
        mensagem: 'Origem e destino da viagem são obrigatórios para cotar o pedágio no roteirizador.',
        orientacao: 'Informe viagem.origemCidade, viagem.origemUf, viagem.destinoCidade e viagem.destinoUf.',
        simulado: true,
      })
    }

    const listaVeic = Array.isArray(veiculos) ? veiculos : []
    if (listaVeic.length === 0) {
      return respostaRecusado({
        codigo: '400',
        mensagem: 'É necessário informar os veículos da composição para calcular a tarifa por eixo.',
        orientacao: 'Informe ao menos o veículo de tração com qtdEixos.',
        simulado: true,
      })
    }

    let totalEixos = 0
    for (const v of listaVeic) {
      const e = obterEixosVeiculo(v)
      if (!e) {
        return respostaRecusado({
          codigo: '229',
          mensagem: `Quantidade de eixos (qtdEixos) não informada para o veículo ${v.placa || ''}.`,
          orientacao: 'Preencha qtdEixos em todos os veículos para cotar o Vale-Pedágio.',
          simulado: true,
        })
      }
      totalEixos += e
    }

    const categoriaPedagio = obterCategoriaPedagioNddPorEixos(totalEixos)
    const origemStr = `${viagem.origemCidade || 'Origem'}, ${viagem.origemUf}`
    const destinoStr = `${viagem.destinoCidade || 'Destino'}, ${viagem.destinoUf}`

    // Cenário realista: Rota sem praça de pedágio (ex.: dentro do mesmo município ou quando `viagem.rotaSemPedagio: true` ou AM -> RR)
    const semPedagio =
      Boolean(viagem.rotaSemPedagio) ||
      (viagem.origemCidade &&
        viagem.destinoCidade &&
        viagem.origemCidade.toLowerCase() === viagem.destinoCidade.toLowerCase() &&
        viagem.origemUf === viagem.destinoUf) ||
      (viagem.origemUf === 'AM' && viagem.destinoUf === 'RR')

    if (semPedagio) {
      return respostaSucesso({
        codigo: '200',
        mensagem: 'Rota calculada sem praças de pedágio no percurso (Isento / VPO R$ 0,00).',
        orientacao: 'Como não há praças de pedágio na rota, não é necessário comprar Vale-Pedágio.',
        dados: {
          possuiPedagio: false,
          valorTotalPedagio: 0,
          totalEixos,
          categoriaPedagio,
          distanciaKm: Number(viagem.distanciaKm || 45),
          origem: origemStr,
          destino: destinoStr,
          ufsPercorridas: [viagem.origemUf, ...(viagem.percursoUfs || []), viagem.destinoUf].filter(
            (v, i, a) => Boolean(v) && a.indexOf(v) === i
          ),
          pracas: [],
        },
        simulado: true,
        envio: { locations: [origemStr, destinoStr], axis: String(totalEixos) },
        resposta: { rotas: [{ distancia: { valor: 45 }, pedagios: [] }] },
      })
    }

    // Cálculo realista de praças por eixo
    const tarifaBasePorEixo = 13.85
    const pracas = [
      {
        codigoAntt: '3501100001001',
        nome: `Praça Rodovia Principal (${viagem.origemUf})`,
        valor: Number((tarifaBasePorEixo * totalEixos).toFixed(2)),
        isFreeFlow: 0,
      },
      {
        codigoAntt: '3501100002002',
        nome: `Praça Divisa / Acesso (${viagem.destinoUf})`,
        valor: Number(((tarifaBasePorEixo * 0.9) * totalEixos).toFixed(2)),
        isFreeFlow: 1,
      },
    ]
    const valorTotalPedagio = Number(pracas.reduce((acc, p) => acc + p.valor, 0).toFixed(2))
    const distanciaKm = Number(viagem.distanciaKm || 435)

    return respostaSucesso({
      codigo: '200',
      mensagem: 'Cotação de pedágio realizada com sucesso no roteirizador.',
      dados: {
        possuiPedagio: true,
        valorTotalPedagio,
        totalEixos,
        categoriaPedagio,
        distanciaKm,
        origem: origemStr,
        destino: destinoStr,
        ufsPercorridas: [viagem.origemUf, ...(viagem.percursoUfs || []), viagem.destinoUf].filter(
          (v, i, a) => Boolean(v) && a.indexOf(v) === i
        ),
        pracas,
      },
      simulado: true,
      envio: { locations: [origemStr, destinoStr], axis: String(totalEixos) },
      resposta: { rotas: [{ distancia: { valor: distanciaKm }, pedagios: pracas }] },
    })
  }

  async function comprarValePedagio({ viagem, veiculos, pagador, contratado } = {}) {
    const cotacao = await cotarPedagio({ viagem, veiculos })
    if (!cotacao.ok) {
      return cotacao
    }

    if (!cotacao.dados.possuiPedagio || cotacao.dados.valorTotalPedagio <= 0) {
      return respostaRecusado({
        codigo: 'VPO_ROTA_SEM_PRACA',
        mensagem: 'Não é possível comprar Vale-Pedágio: a rota informada não possui praças de pedágio.',
        orientacao: 'Prossiga com a emissão sem VPO ou selecione outra rota.',
        dados: cotacao.dados,
        simulado: true,
      })
    }

    if (pagador?.simularSaldoInsuficiente) {
      return respostaRecusado({
        codigo: '400',
        mensagem: 'Falha ao processar a operação: Sem saldo em conta de pagamento para compra de VPO',
        orientacao: 'Adicione saldo na conta da contratante/embarcador na operadora.',
        simulado: true,
      })
    }

    const veicPrincipal = veiculos[0]
    const codFornecedor = Number(veicPrincipal?.codigoFornecedorTag ?? pagador?.codigoFornecedorTag ?? 2) // 2 = Sem Parar / Via Fácil
    const infoForn = FORNECEDORES_VPO[codFornecedor] || FORNECEDORES_VPO[2]

    const semente = `${viagem.id || viagem.origemCidade}-${veicPrincipal.placa}-${Date.now()}`
    const nCompra = gerarNumero12Deterministico(semente)
    const codigoVerificador = gerarCodigoVerificador4(nCompra)
    const idAntt = `ANTT${nCompra}2026`
    const cpfCnpjPagador = somenteDigitos(pagador?.documento || pagador?.cnpj || contratantePadrao.cnpj || '12345678000199')

    const registroVp = {
      nCompra,
      numeroVP: nCompra,
      codigoVerificador,
      idAntt,
      status: 'ATIVO',
      vValePed: cotacao.dados.valorTotalPedagio,
      cnpjFornecedor: infoForn.cnpj,
      nomeFornecedor: infoForn.nome,
      codigoFornecedor: infoForn.codigo,
      tpValePed: infoForn.tpValePed,
      cpfCnpjPagador,
      placa: limparPlaca(veicPrincipal.placa),
      totalEixos: cotacao.dados.totalEixos,
      categoriaPedagio: cotacao.dados.categoriaPedagio,
      dataCompra: new Date().toISOString(),
      contratadoDocumento: somenteDigitos(contratado?.documento || ''),
    }

    valesPedagio.set(nCompra, registroVp)

    return respostaSucesso({
      codigo: '110',
      mensagem: 'Compra de Vale-Pedágio Obrigatório (VPO) realizada com sucesso.',
      dados: registroVp,
      simulado: true,
      envio: {
        viagemId: viagem.id,
        placa: registroVp.placa,
        categoriaPedagio: registroVp.categoriaPedagio,
        codigoFornecedor: registroVp.codigoFornecedor,
      },
      resposta: {
        valor: registroVp.vValePed,
        numeroVP: Number(nCompra),
        codigoVerificadorVP: codigoVerificador,
        idANTT: idAntt,
        sucesso: true,
        erros: [],
      },
    })
  }

  async function consultarValePedagio({ nCompra } = {}) {
    const num = somenteDigitos(nCompra)
    if (!num) {
      return respostaRecusado({
        codigo: '400',
        mensagem: 'O número da compra do Vale-Pedágio (nCompra / NDVP) é obrigatório.',
        orientacao: 'Informe o número da compra retornado em comprarValePedagio.',
        simulado: true,
      })
    }

    const reg = valesPedagio.get(num)
    if (!reg) {
      return respostaRecusado({
        codigo: '404',
        mensagem: `Vale-Pedágio ${num} não encontrado na operadora.`,
        orientacao: 'Verifique o número da compra (nCompra / NDVP).',
        simulado: true,
      })
    }

    return respostaSucesso({
      codigo: '200',
      mensagem: 'Consulta de Vale-Pedágio realizada com sucesso.',
      dados: reg,
      simulado: true,
      envio: { nCompra: num },
      resposta: reg,
    })
  }

  async function cancelarValePedagio({ nCompra, motivo } = {}) {
    const num = somenteDigitos(nCompra)
    if (!num) {
      return respostaRecusado({
        codigo: '422',
        mensagem: 'O número da compra do Vale-Pedágio (nCompra / NDVP) é obrigatório para cancelamento.',
        orientacao: 'Informe nCompra válido.',
        simulado: true,
      })
    }

    const motivoLimpo = String(motivo || '').trim()
    if (!motivoLimpo) {
      return respostaRecusado({
        codigo: '422',
        mensagem: 'O motivo do cancelamento do Vale-Pedágio é obrigatório.',
        orientacao: 'Informe o motivo pelo qual o VPO está sendo cancelado.',
        simulado: true,
      })
    }

    const reg = valesPedagio.get(num)
    if (!reg) {
      return respostaRecusado({
        codigo: '404',
        mensagem: `Vale-Pedágio ${num} não encontrado para cancelamento.`,
        orientacao: 'Verifique se o número da compra (nCompra) está correto.',
        simulado: true,
      })
    }

    if (reg.status === 'CANCELADO') {
      return respostaRecusado({
        codigo: '400',
        mensagem: `O Vale-Pedágio ${num} já está cancelado.`,
        orientacao: 'Nenhuma ação necessária.',
        simulado: true,
      })
    }

    reg.status = 'CANCELADO'
    reg.dataCancelamento = new Date().toISOString()
    reg.motivoCancelamento = motivoLimpo

    return respostaSucesso({
      codigo: '200',
      mensagem: 'Vale-Pedágio cancelado com sucesso.',
      dados: {
        nCompra: reg.nCompra,
        status: 'CANCELADO',
        dataCancelamento: reg.dataCancelamento,
      },
      simulado: true,
      envio: { ndvp: num, motivo: motivoLimpo },
      resposta: { sucesso: true, erros: [], dataCancelamento: reg.dataCancelamento },
    })
  }

  async function alterarCiot({
    ciot,
    codigoVerificador = '1234',
    motivo = 'Alteracao e ajuste financeiro da Operacao de Transporte comandada pelo SA LOG TMS.',
    ajusteParcela,
    novaParcela,
    valoresSemMf,
    antt,
    camposAdicionais,
  } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    if (!numCiot || numCiot.length !== 12) {
      return respostaRecusado({
        codigo: '205',
        mensagem: 'Rejeição: O campo CodigoIdentificacaoOperacao é inválido para alteração.',
        orientacao: 'Informe o CIOT com 12 dígitos numéricos.',
        simulado: true,
      })
    }

    const reg = ciots.get(numCiot)
    if (!reg) {
      return respostaRecusado({
        codigo: '220',
        mensagem: `Rejeição: Operação de Transporte (${numCiot}) não encontrada para alteração/ajuste.`,
        orientacao: 'Verifique se o CIOT foi declarado previamente.',
        simulado: true,
      })
    }

    if (reg.status === 'ENCERRADO' || reg.status === 'CANCELADO') {
      return respostaRecusado({
        codigo: '251',
        mensagem: `Rejeição: Não é permitido alterar um CIOT com status ${reg.status}.`,
        orientacao: 'Apenas CIOTs em aberto/declarados permitem retificação, acréscimo ou desconto.',
        simulado: true,
      })
    }

    const motivoLimpo = String(motivo || '').trim()
    if (!motivoLimpo) {
      return respostaRecusado({
        codigo: '422',
        mensagem: 'O motivo da alteração/retificação do CIOT é obrigatório.',
        orientacao: 'Informe a justificativa do acréscimo, desconto ou retificação.',
        simulado: true,
      })
    }

    let deltaValor = 0
    let tipoAjusteRealizado = 'RETIFICACAO_GERAL'

    if (ajusteParcela) {
      if (ajusteParcela.adicional || ajusteParcela.acrescimo) {
        const ad = ajusteParcela.adicional || ajusteParcela.acrescimo
        deltaValor = Number(ad.valor ?? ad ?? 0)
        tipoAjusteRealizado = 'ACRESCIMO_PARCELA'
      } else if (ajusteParcela.desconto) {
        const dc = ajusteParcela.desconto
        deltaValor = -Math.abs(Number(dc.vlrDesc ?? dc.valor ?? 0))
        tipoAjusteRealizado = 'DESCONTO_PARCELA'
      } else if (ajusteParcela.retencoes) {
        tipoAjusteRealizado = 'AJUSTE_RETENCOES'
      } else if (ajusteParcela.descontoRetencoes) {
        tipoAjusteRealizado = 'DESCONTO_RETENCOES'
      } else if (ajusteParcela.altData || ajusteParcela.dataHora) {
        tipoAjusteRealizado = 'ALTERACAO_DATA_PARCELA'
      } else if (ajusteParcela.dadosBancarios) {
        tipoAjusteRealizado = 'ALTERACAO_DADOS_BANCARIOS'
      }
    } else if (novaParcela) {
      deltaValor = Number(novaParcela.valorAplicado ?? novaParcela.valor ?? 0)
      tipoAjusteRealizado = 'NOVA_PARCELA'
    } else if (valoresSemMf) {
      if (valoresSemMf.vlrFrete !== undefined) {
        deltaValor = Number(valoresSemMf.vlrFrete) - Number(reg.valorFrete || 0)
      }
      tipoAjusteRealizado = 'ALTERACAO_VALORES_SEM_MF'
    } else if (antt) {
      tipoAjusteRealizado = 'ALTERACAO_DADOS_ANTT'
    }

    reg.valorFrete = Number(((Number(reg.valorFrete || 0)) + deltaValor).toFixed(2))
    reg.alteracoes = reg.alteracoes || []
    const protocoloAlt = gerarProtocolo16('AL', `${numCiot}-${reg.alteracoes.length + 1}`)
    const itemHistorico = {
      protocoloAlteracao: protocoloAlt,
      tipoAjuste: tipoAjusteRealizado,
      deltaValor: Number(deltaValor.toFixed(2)),
      novoValorFrete: reg.valorFrete,
      motivo: motivoLimpo,
      dataAlteracao: new Date().toISOString(),
      detalhes: { ajusteParcela, novaParcela, valoresSemMf, antt, camposAdicionais },
    }
    reg.alteracoes.push(itemHistorico)

    return respostaSucesso({
      codigo: '200',
      mensagem: `Alteração/ajuste (${tipoAjusteRealizado}) registrado com sucesso no CIOT ${numCiot}.`,
      dados: {
        ciot: numCiot,
        codigoVerificador: reg.codigoVerificador || codigoVerificador,
        protocoloAlteracao: protocoloAlt,
        tipoAjuste: tipoAjusteRealizado,
        deltaValor: itemHistorico.deltaValor,
        novoValorFrete: reg.valorFrete,
        statusCiot: reg.status,
      },
      simulado: true,
      envio: { ciot: numCiot, motivo: motivoLimpo, ajusteParcela, novaParcela, valoresSemMf, antt },
      resposta: itemHistorico,
    })
  }

  async function dadosParaMdfe({ ciot, valesPedagio: vps, contrato, contratante, contratado, veiculos } = {}) {
    return montarDadosParaMdfe({
      ciot,
      valesPedagio: vps,
      contrato,
      contratante: contratante || contratantePadrao,
      contratado,
      veiculos,
      simulado: true,
    })
  }

  return {
    gerarCiot,
    consultarCiot,
    alterarCiot,
    retificarCiot: alterarCiot,
    ajustarValoresCiot: alterarCiot,
    registrarPagamento,
    encerrarCiot,
    cancelarCiot,
    cotarPedagio,
    comprarValePedagio,
    cancelarValePedagio,
    consultarValePedagio,
    dadosParaMdfe,
  }
}

module.exports = {
  criarAdaptadorSimulado,
}
