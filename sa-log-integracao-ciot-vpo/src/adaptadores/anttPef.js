'use strict'

const {
  AMBIENTES,
  ENDPOINTS,
  TIPOS_OPERACAO_ANTT,
} = require('../constantes')
const {
  somenteDigitos,
  limparPlaca,
  normalizarRntrc,
  obterEixosVeiculo,
  resolverTipoOperacao,
  validarEntradaGerarCiot,
  extrairCodigoBanco,
} = require('../validadores')
const {
  respostaSucesso,
  respostaRecusado,
  respostaErroComunicacao,
} = require('../sanitizador')
const { montarDadosParaMdfe } = require('../mdfeBuilder')

/**
 * Adaptador direto para o WebService RESTful PEF da ANTT (DCS PEF v1.1 - Piso Mínimo de Frete / MP 1.343/2026).
 * Endpoints de referência (pág. 66 do dcs_pef_v1-1.pdf):
 * - Homologação: https://appservices-hml.antt.gov.br/pefServices
 * - Produção:    https://appservices.antt.gov.br/pefServices
 */
function criarAdaptadorAnttPef(config = {}) {
  const ambiente = config.ambiente || AMBIENTES.HOMOLOGACAO
  const credenciais = config.credenciais || {}
  const contratante = config.contratante || {}
  const fetchFn = config.fetch || globalThis.fetch

  const baseUrl =
    credenciais.baseUrl ||
    (ambiente === AMBIENTES.PRODUCAO
      ? ENDPOINTS.ANTT_PEF.PRODUCAO
      : ENDPOINTS.ANTT_PEF.HOMOLOGACAO)

  async function chamarAntt(servico, { metodo = 'POST', payload = null, query = '' } = {}) {
    const url = `${baseUrl.replace(/\/$/, '')}/${servico}${query}`
    const opcoes = {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
      },
    }
    if (payload && metodo !== 'GET') {
      opcoes.body = JSON.stringify(payload)
    }
    const res = await fetchFn(url, opcoes)
    const texto = await res.text()
    let json = {}
    try {
      json = texto ? JSON.parse(texto) : {}
    } catch {
      json = { raw: texto }
    }
    return { statusHttp: res.status, okHttp: res.ok, json }
  }

  async function gerarCiot({ contrato, contratado, motorista, veiculos, viagem } = {}) {
    const validacao = validarEntradaGerarCiot({
      contrato,
      contratado,
      motorista,
      veiculos,
      viagem,
      contratante,
    })
    if (!validacao.valido) {
      return respostaRecusado({
        codigo: validacao.codigo,
        mensagem: validacao.mensagem,
        orientacao: validacao.orientacao,
        simulado: false,
      })
    }

    const tipoOperacao = resolverTipoOperacao({ contrato, contratado, viagem })
    const docContratado = somenteDigitos(contratado.documento || contrato.contratadoDocumento)
    const rntrcContratado = normalizarRntrc(contratado.rntrc)
    const docContratante = somenteDigitos(contratante.cnpj || contrato.contratanteCnpj)
    const rntrcContratante = normalizarRntrc(contratante.rntrc)
    const dtInicio = (viagem?.coletaPrevista || contrato?.dataInicioViagem || new Date().toISOString()).slice(0, 10)
    const dtFim = (viagem?.entregaPrevista || contrato?.dataFimViagem || new Date().toISOString()).slice(0, 10)
    const dadosBanc = contratado?.dadosBancarios || contrato?.dadosBancarios || {}

    const idOp = String(somenteDigitos(contrato.ciot || contrato.id || Date.now())).padStart(12, '0').slice(0, 12)

    // Estrutura exata da Seção 03 - DeclaracaoOperacaoTransporte (DCS PEF v1.1 págs. 18-28)
    const payloadAntt = {
      IdOperacaoTransporte: idOp,
      TipoOperacao: tipoOperacao,
      CpfCnpjContratado: docContratado,
      RNTRCContratado: rntrcContratado,
      CpfCnpjContratante: docContratante,
      ...(rntrcContratante ? { RNTRCContratante: rntrcContratante } : {}),
      ...(tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO
        ? { CpfCnpjDestinatario: somenteDigitos(viagem?.destinatarioCnpj || docContratante) }
        : {}),
      ValorFrete: Number(contrato.valorBrutoFrete),
      DataDeclaracao: new Date().toISOString().slice(0, 19),
      IndContingencia: Boolean(contrato.indContingencia),
      ...(contrato.indContingencia ? { JustificativaContingencia: contrato.justificativaContingencia } : {}),
      ...(tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO ? { DataInicioViagem: dtInicio } : {}),
      DataFimViagem: dtFim,
      Veiculos: veiculos.map((v) => ({
        Placa: limparPlaca(v.placa),
        RNTRC: normalizarRntrc(v.rntrc || contratado.rntrc) || rntrcContratado,
        NumeroEixos: String(obterEixosVeiculo(v)),
      })),
      ...(tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO
        ? {
            OrigemDestino: [
              {
                Origem: {
                  CodigoMunicipioOrigem: String(viagem?.cMunOrigemIbge || contratante.cMunIbge || '3550308'),
                },
                Destino: {
                  CodigoMunicipioDestino: String(viagem?.cMunDestinoIbge || '3304557'),
                },
                DistanciaPercorrida: Number(viagem?.distanciaKm || 430),
              },
            ],
            DadosCarga: {
              CodigoNaturezaCarga: String(viagem?.codigoNaturezaCarga || '8708'),
              PesoCarga: String(Number(viagem?.pesoCargaKg || 15000).toFixed(2)),
              CodigoTipoCarga: String(viagem?.codigoTipoCarga || 5),
              ...(tipoOperacao === TIPOS_OPERACAO_ANTT.FRACIONADA
                ? { ContratantesCargFrac: [somenteDigitos(viagem?.contratanteFracionadoDoc || '98765432000199')] }
                : {}),
            },
          }
        : {}),
      InfPagamento: [
        dadosBanc.chavePix
          ? {
              TipoPagamento: 6,
              ChavePix: String(dadosBanc.chavePix),
              CpfCnpjCreditado: docContratado,
              IdentificadorPix: String(contrato.id || 'PIX001').slice(0, 32),
              IndPagamento: Number(contrato.saldoLiquidoPagar) > 0 ? '1' : '0',
              ...(Number(contrato.saldoLiquidoPagar) > 0
                ? {
                    NumeroParcela: '1',
                    DataVencimento: dtFim,
                    ValorParcela: String(Number(contrato.saldoLiquidoPagar).toFixed(2)),
                  }
                : {}),
            }
          : {
              TipoPagamento: 2,
              CodigoInstituicaoFinanceira: extrairCodigoBanco(dadosBanc.banco) || '341',
              NumeroAgencia: somenteDigitos(dadosBanc.agencia) || '0001',
              NumeroConta: String(dadosBanc.conta || '00000-0'),
              CpfCnpjCreditado: docContratado,
              IndPagamento: '0',
            },
      ],
      ...(tipoOperacao === TIPOS_OPERACAO_ANTT.LOTACAO
        ? {
            InfIndicadoresOperacionais: {
              IndAltoDesempenho: Boolean(contrato.indAltoDesemp),
              IndRetornoVazio: Boolean(contrato.indRetornoVazio),
              ComposicaoVeicular: veiculos.length > 1,
            },
          }
        : {}),
    }

    try {
      const { okHttp, json } = await chamarAntt('DeclaracaoOperacaoTransporte', {
        metodo: 'POST',
        payload: payloadAntt,
      })
      const cod = Array.isArray(json.Codigo) ? json.Codigo[0] : json.Codigo
      const msg = Array.isArray(json.Mensagem) ? json.Mensagem[0] : json.Mensagem

      if (!okHttp || (cod && String(cod) !== '110')) {
        return respostaRecusado({
          codigo: String(cod || '205'),
          mensagem: msg || 'Declaração recusada pelo WebService PEF da ANTT.',
          simulado: false,
          envio: payloadAntt,
          resposta: json,
        })
      }

      const ciotGerado = json.CodigoIdentificacaoOperacao || json.IdOperacaoTransporte || idOp
      return respostaSucesso({
        codigo: String(cod || '110'),
        mensagem: msg || 'Dados inseridos com sucesso!',
        dados: {
          ciot: String(ciotGerado).slice(0, 12),
          codigoVerificador: String(json.CodigoVerificador || ''),
          protocolo: String(json.Protocolo || ''),
          avisoTransportador: String(json.AvisoTransportador || ''),
          statusCiot: 'DECLARADO',
        },
        simulado: false,
        envio: payloadAntt,
        resposta: json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_ANTT',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function consultarCiot({ ciot, anoDeclaracao } = {}) {
    const payload = {
      CodigoIdentificacaoOperacao: somenteDigitos(ciot).slice(0, 12),
      AnoDeclaracao: Number(anoDeclaracao || new Date().getFullYear()),
    }
    try {
      const { okHttp, json } = await chamarAntt('ConsultarCIOTGerado', {
        metodo: 'POST',
        payload,
      })
      const cod = Array.isArray(json.Codigo) ? json.Codigo[0] : json.Codigo
      const msg = Array.isArray(json.Mensagem) ? json.Mensagem[0] : json.Mensagem
      if (!okHttp || (cod && String(cod) !== '111' && String(cod) !== '110')) {
        return respostaRecusado({
          codigo: String(cod || '220'),
          mensagem: msg || 'Operação de Transporte não localizada na ANTT.',
          simulado: false,
          envio: payload,
          resposta: json,
        })
      }
      const ciotCompleto = String(json.CodigoIdentificacaoOperacao || payload.CodigoIdentificacaoOperacao)
      return respostaSucesso({
        codigo: String(cod || '111'),
        mensagem: msg || 'Consulta realizada com sucesso!',
        dados: {
          ciot: ciotCompleto.slice(0, 12),
          codigoVerificador: ciotCompleto.slice(12, 16),
          ciotCompleto,
        },
        simulado: false,
        envio: payload,
        resposta: json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_ANTT',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function encerrarCiot({ ciot, codigoVerificador = '0000', pesoEntregueKg } = {}) {
    const num16 = `${somenteDigitos(ciot).slice(0, 12)}${String(codigoVerificador).slice(0, 4)}`
    const payload = {
      CodigoIdentificacaoOperacao: num16,
      DadosCarga: {
        PesoTotalCarga: String(Number(pesoEntregueKg || 15000).toFixed(2)),
      },
    }
    try {
      const { okHttp, json } = await chamarAntt('EncerramentoOperacaoTransporte', {
        metodo: 'POST',
        payload,
      })
      const cod = Array.isArray(json.Codigo) ? json.Codigo[0] : json.Codigo
      const msg = Array.isArray(json.Mensagem) ? json.Mensagem[0] : json.Mensagem
      if (!okHttp || (cod && String(cod) !== '110')) {
        return respostaRecusado({
          codigo: String(cod || '251'),
          mensagem: msg || 'Recusa ao encerrar Operação de Transporte na ANTT.',
          simulado: false,
          envio: payload,
          resposta: json,
        })
      }
      return respostaSucesso({
        codigo: String(cod || '110'),
        mensagem: msg || 'Dados inseridos com sucesso!',
        dados: {
          ciot: num16.slice(0, 12),
          dataEncerramento: json.DataEncerramento,
          protocolo: json.Protocolo,
          statusCiot: 'ENCERRADO',
        },
        simulado: false,
        envio: payload,
        resposta: json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_ANTT',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function cancelarCiot({ ciot, codigoVerificador = '0000', motivo } = {}) {
    const num16 = `${somenteDigitos(ciot).slice(0, 12)}${String(codigoVerificador).slice(0, 4)}`
    const payload = {
      CodigoIdentificacaoOperacao: num16,
      MotivoCancelamento: String(motivo || 'Cancelamento solicitado pelo contratante.').slice(0, 500),
    }
    try {
      const { okHttp, json } = await chamarAntt('CancelamentoOperacaoTransporte', {
        metodo: 'POST',
        payload,
      })
      const cod = Array.isArray(json.Codigo) ? json.Codigo[0] : json.Codigo
      const msg = Array.isArray(json.Mensagem) ? json.Mensagem[0] : json.Mensagem
      if (!okHttp || (cod && String(cod) !== '110')) {
        return respostaRecusado({
          codigo: String(cod || '221'),
          mensagem: msg || 'Recusa ao cancelar Operação de Transporte na ANTT.',
          simulado: false,
          envio: payload,
          resposta: json,
        })
      }
      return respostaSucesso({
        codigo: String(cod || '110'),
        mensagem: msg || 'Dados inseridos com sucesso!',
        dados: {
          ciot: num16.slice(0, 12),
          dataCancelamento: json.DataCancelamento,
          protocolo: json.Protocolo,
          statusCiot: 'CANCELADO',
        },
        simulado: false,
        envio: payload,
        resposta: json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_ANTT',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function registrarPagamento() {
    return respostaRecusado({
      codigo: 'ANTT_SEM_MOV_FINANCEIRA',
      mensagem: 'O WebService direto da ANTT (DCS PEF v1.1) apenas registra declarações e não processa liquidação financeira de parcelas.',
      orientacao: 'Utilize o provedor NDDCARGO para comandar pagamentos eletrônicos (PIX / Cartão / Conta).',
      simulado: false,
    })
  }

  async function cotarPedagio() {
    return respostaRecusado({
      codigo: 'ANTT_SEM_ROTEIRIZADOR_VPO',
      mensagem: 'O WebService PEF da ANTT não provê roteirizador comercial de praças de pedágio.',
      orientacao: 'Utilize o provedor NDDCARGO para cotar e comprar Vale-Pedágio Obrigatório (VPO).',
      simulado: false,
    })
  }

  async function comprarValePedagio() {
    return cotarPedagio()
  }

  async function cancelarValePedagio() {
    return cotarPedagio()
  }

  async function consultarValePedagio() {
    return cotarPedagio()
  }

  async function dadosParaMdfe({ ciot, valesPedagio, contrato, contratante: contrParam, contratado, veiculos } = {}) {
    return montarDadosParaMdfe({
      ciot,
      valesPedagio,
      contrato,
      contratante: contrParam || contratante,
      contratado,
      veiculos,
      simulado: false,
    })
  }

  async function alterarCiot({ ciot, codigoVerificador = '0000', motivo, ajusteParcela, valoresSemMf } = {}) {
    const num16 = `${somenteDigitos(ciot).slice(0, 12)}${String(codigoVerificador).slice(0, 4)}`
    const payload = {
      CodigoIdentificacaoOperacao: num16,
      MotivoRetificacao: String(motivo || 'Retificação de valores da Operação de Transporte.').slice(0, 500),
      ...(ajusteParcela ? { AjusteParcela: ajusteParcela } : {}),
      ...(valoresSemMf ? { ValoresFrete: valoresSemMf } : {}),
    }
    try {
      const { okHttp, json } = await chamarAntt('RetificacaoOperacaoTransporte', {
        metodo: 'POST',
        payload,
      })
      const cod = Array.isArray(json.Codigo) ? json.Codigo[0] : json.Codigo
      const msg = Array.isArray(json.Mensagem) ? json.Mensagem[0] : json.Mensagem
      if (!okHttp || (cod && String(cod) !== '110')) {
        return respostaRecusado({
          codigo: String(cod || '220'),
          mensagem: msg || 'Recusa ao retificar Operação de Transporte na ANTT.',
          simulado: false,
          envio: payload,
          resposta: json,
        })
      }
      return respostaSucesso({
        codigo: String(cod || '110'),
        mensagem: msg || 'Retificação registrada com sucesso!',
        dados: {
          ciot: num16.slice(0, 12),
          protocolo: json.Protocolo,
          statusCiot: 'ALTERADO',
        },
        simulado: false,
        envio: payload,
        resposta: json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_ANTT',
        mensagem: err.message,
        simulado: false,
      })
    }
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
  criarAdaptadorAnttPef,
}
