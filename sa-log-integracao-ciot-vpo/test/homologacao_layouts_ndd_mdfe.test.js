'use strict'

const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

const {
  criarOperadora,
  MODOS,
  PROVEDORES,
  STATUS_RESPOSTA,
  RUBRICAS_AJUSTE_NDD,
  construirXmlLoteOtEnvio,
  construirTxtAgenteEmissao,
  construirPayloadRestLoteOt,
  construirXmlAlterarOtEnvio,
  construirTxtAgenteRetificacao,
  construirXmlEncerrarOtEnvio,
  construirTxtAgenteEncerramento,
  construirXmlCancelarOtEnvio,
  validadorOficialNdd,
} = require('../index')

/**
 * Cenário completo de Homologação (CTF Fictício + Placas Fictícias + Pedágio VPO + CIOT + Pagamento PIX + MDF-e 3.00b)
 * Estruturado exatamente no contrato de dados do SA LOG TMS (Seção 6 do HANDOFF_CIOT_VPO.md)
 * e validado contra todas as regras RN-01..RN-56 do Validador Oficial NDD Cargo v4.2.12.0 e mdfeModalRodoviario_v3.00.xsd.
 */
function criarCenarioCtfFicticio({ modalidadeParceiro = 'TAC_PF' } = {}) {
  const contratante = {
    cnpj: '11.444.777/0001-61',
    razaoSocial: 'SA LOG TRANSPORTES E LOGISTICA LTDA',
    nomeFantasia: 'SA LOG',
    rntrc: '12345678',
    uf: 'SP',
    cMunIbge: '3544004', // Rio das Pedras/SP
    cep: '13390000',
  }

  const token = 'TOKENHMG2026SALOGNDDCARG'

  const contratado =
    modalidadeParceiro === 'ETC_PJ'
      ? {
          id: 'PAR-ETC-99',
          tipoDocumento: 'CNPJ',
          documento: '11.222.333/0001-81', // CNPJ válido
          razaoSocial: 'EXPRESSO VALE DO TIETE TRANSPORTES LTDA',
          nomeFantasia: 'EXPRESSO TIETE',
          inscEstadual: '110042490114',
          rntrc: '87654321',
          cMunIbge: '3538709',
          municipio: 'Piracicaba',
          uf: 'SP',
          cep: '13400000',
          telefone: '19998765432',
          papeis: ['PROPRIETARIO_VEICULO', 'CONTRATADO'],
          modalidadeParceiro: 'ETC_PJ',
          vinculoOperacional: 'SUBCONTRATADO',
          dadosBancarios: {
            banco: '341 - Itaú',
            agencia: '0341',
            conta: '99887-1',
            tipoChavePix: 'CNPJ',
            chavePix: '11.222.333/0001-81',
          },
        }
      : {
          id: 'PAR-TAC-99',
          tipoDocumento: 'CPF',
          documento: '529.982.247-25', // CPF válido
          razaoSocial: 'JOSE CARLOS CAMINHONEIRO DA SILVA',
          rg: '28455912X',
          nomeMae: 'MARIA APARECIDA DA SILVA',
          dataNascimento: '1978-05-14',
          rntrc: '45678912',
          cMunIbge: '3544004',
          municipio: 'Rio das Pedras',
          uf: 'SP',
          cep: '13390000',
          telefone: '19988776655',
          papeis: ['PROPRIETARIO_VEICULO', 'CONTRATADO'],
          modalidadeParceiro: 'TAC_PF',
          vinculoOperacional: 'AUTONOMO',
          pisNit: '124.88910.72-1',
          dependentesIrrf: 1,
          dadosBancarios: {
            banco: '260 - Nu Pagamentos',
            agencia: '0001',
            conta: '7765432-9',
            tipoChavePix: 'CPF',
            chavePix: '529.982.247-25',
          },
        }

  const motorista = {
    id: 'MOT-9901',
    nome: 'JOSE CARLOS CAMINHONEIRO DA SILVA',
    cpf: '529.982.247-25',
    rg: '28455912X',
    nomeMae: 'MARIA APARECIDA DA SILVA',
    dataNascimento: '1978-05-14',
    cnh: '04588912344',
    categoriaCnh: 'AE',
    validadeCnh: '2029-05-14',
  }

  const veiculos = [
    {
      id: 'VEI-CAV-9901',
      placa: 'BRA2E19', // Placa Mercosul Fictícia (Cavalo Mecânico 3 eixos)
      renavam: '01234567890',
      papel: 'TRACAO',
      tipoFrota: 'CARRETA',
      tipoVeiculoTabela: 'Cavalo Mecânico 6x2',
      vinculo: contratado.vinculoOperacional,
      ufLicenciamento: 'SP',
      taraKg: 9400,
      capacidadeKg: 32500,
      rntrc: contratado.rntrc,
      qtdEixos: 3,
      codigoFornecedorTag: 2, // Sem Parar / Via Fácil
    },
    {
      id: 'VEI-CAR-9901',
      placa: 'MER4C56', // Placa Mercosul Fictícia (Carreta Semirreboque 3 eixos = Total 6 eixos)
      papel: 'IMPLEMENTO',
      tipoFrota: 'SEMI_REBOQUE',
      tipoVeiculoTabela: 'Carreta Sider 3 Eixos',
      rntrc: contratado.rntrc,
      qtdEixos: 3,
    },
  ]

  const viagem = {
    id: 'PV-2026-9901',
    origemCidade: 'Rio das Pedras',
    origemUf: 'SP',
    cMunOrigemIbge: '3544004',
    cepOrigem: '13390000',
    destinoCidade: 'Rio de Janeiro',
    destinoUf: 'RJ',
    cMunDestinoIbge: '3304557',
    cepDestino: '20010000',
    destinatarioCnpj: '33000167000101',
    destinatarioNome: 'CENTRO LOGISTICO RIO DE JANEIRO SA',
    percursoUfs: ['SP', 'RJ'],
    placaCavalo: 'BRA2E19',
    placaCarreta1: 'MER4C56',
    motoristaCpf: motorista.cpf,
    vinculoOperacional: contratado.vinculoOperacional,
    valorFreteContratado: 5200.0,
    valorPedagioContratado: 485.0,
    coletaPrevista: '2026-10-25',
    entregaPrevista: '2026-10-28',
    distanciaKm: 485,
    pesoCargaKg: 32500,
    codigoNaturezaCarga: '1701', // Açúcares / Carga Geral
    codigoTipoCarga: 4, // Carga Geral
  }

  const contrato = {
    id: 'CFR-2026-9901',
    serie: '1',
    empresaId: 'EMP-01',
    pvId: viagem.id,
    parceiroContratadoId: contratado.id,
    contratadoDocumento: contratado.documento,
    modalidadeParceiro: contratado.modalidadeParceiro,
    vinculoOperacional: contratado.vinculoOperacional,
    motoristaCpf: motorista.cpf,
    placaCavalo: 'BRA2E19',
    placaCarreta1: 'MER4C56',
    origemCidade: viagem.origemCidade,
    origemUf: viagem.origemUf,
    destinoCidade: viagem.destinoCidade,
    destinoUf: viagem.destinoUf,
    valorBrutoFrete: 5200.0,
    valorPedagio: 485.0,
    baseInss: modalidadeParceiro === 'TAC_PF' ? 1040.0 : 0,
    inssRetido: modalidadeParceiro === 'TAC_PF' ? 114.4 : 0,
    sestSenatRetido: modalidadeParceiro === 'TAC_PF' ? 26.0 : 0,
    irrfRetido: modalidadeParceiro === 'TAC_PF' ? 35.6 : 0,
    totalRetencoes: modalidadeParceiro === 'TAC_PF' ? 176.0 : 0,
    adiantamentoPercent: 50,
    adiantamentoValor: 2600.0,
    saldoLiquidoPagar: modalidadeParceiro === 'TAC_PF' ? 2424.0 : 2600.0,
    dadosBancarios: contratado.dadosBancarios,
  }

  return {
    contratante,
    token,
    contrato,
    contratado,
    motorista,
    veiculos,
    viagem,
  }
}

describe('Homologação Oficial de Layouts NDD Cargo v4.2.12.0 e MDF-e 3.00b (CTF Fictício Completo)', () => {
  test('1. Valida XML SOAP loteOT_envio v4.2.12.0 gerado para TAC contra todas as regras RN-01..RN-56', () => {
    const cenario = criarCenarioCtfFicticio({ modalidadeParceiro: 'TAC_PF' })
    const xml = construirXmlLoteOtEnvio(cenario)

    assert.ok(xml.includes('<loteOT_envio'), 'Deve gerar XML loteOT_envio')
    const validacao = validadorOficialNdd.validarXmlEmissaoNdd(xml)
    assert.equal(
      validacao.valido,
      true,
      `XML loteOT_envio deve passar com 0 erros no validador oficial NDD. Erros encontrados: ${JSON.stringify(validacao.erros)}`
    )
    assert.equal(validacao.erros.length, 0)
  })

  test('2. Valida TXT Agente Emissão v4.2.12 gerado para TAC contra o validador oficial NDD', () => {
    const cenario = criarCenarioCtfFicticio({ modalidadeParceiro: 'TAC_PF' })
    const txt = construirTxtAgenteEmissao(cenario)

    const validacao = validadorOficialNdd.validarTxtEmissaoNdd(txt)
    assert.equal(
      validacao.valido,
      true,
      `TXT Agente v4.2.12 deve passar com 0 erros no validador oficial NDD. Erros encontrados: ${JSON.stringify(validacao.erros)}`
    )
    assert.equal(validacao.erros.length, 0)
  })

  test('3. Valida JSON REST Emissão v4.2.12.0 gerado para TAC e para ETC contra o validador oficial NDD', () => {
    const cenarioTac = criarCenarioCtfFicticio({ modalidadeParceiro: 'TAC_PF' })
    const jsonTac = construirPayloadRestLoteOt(cenarioTac)

    const valTac = validadorOficialNdd.validarJsonEmissaoNdd(jsonTac)
    assert.equal(
      valTac.valido,
      true,
      `JSON REST (TAC) deve passar com 0 erros no validador NDD. Erros: ${JSON.stringify(valTac.erros)}`
    )

    const cenarioEtc = criarCenarioCtfFicticio({ modalidadeParceiro: 'ETC_PJ' })
    const jsonEtc = construirPayloadRestLoteOt(cenarioEtc)

    const valEtc = validadorOficialNdd.validarJsonEmissaoNdd(jsonEtc)
    assert.equal(
      valEtc.valido,
      true,
      `JSON REST (ETC) deve passar com 0 erros no validador NDD. Erros: ${JSON.stringify(valEtc.erros)}`
    )
  })

  test('4. Executa fluxo ponta-a-ponta do CTF Fictício (Placa + Pedágio VPO + CIOT + PIX + Encerramento + XML MDF-e 3.00b)', async () => {
    const cenario = criarCenarioCtfFicticio({ modalidadeParceiro: 'TAC_PF' })
    const operadora = criarOperadora({
      provedor: PROVEDORES.NDDCARGO,
      modo: MODOS.SIMULADO,
      contratante: cenario.contratante,
    })

    // Passo 1: Cotar Pedágio para 6 eixos (Cavalo BRA2E19 + Carreta MER4C56)
    const cotacaoVpo = await operadora.cotarPedagio({
      viagem: cenario.viagem,
      veiculos: cenario.veiculos,
    })
    assert.equal(cotacaoVpo.status, STATUS_RESPOSTA.SUCESSO)
    assert.ok(cotacaoVpo.dados.valorTotalPedagio > 0)
    assert.equal(cotacaoVpo.dados.totalEixos, 6)
    assert.equal(cotacaoVpo.dados.categoriaPedagio, 11)

    // Passo 2: Comprar Vale-Pedágio Obrigatório (VPO)
    const compraVpo = await operadora.comprarValePedagio({
      viagem: cenario.viagem,
      veiculos: cenario.veiculos,
      pagador: { cnpj: cenario.contratante.cnpj },
    })
    assert.equal(compraVpo.status, STATUS_RESPOSTA.SUCESSO)
    assert.match(compraVpo.dados.nCompra, /^\d{12}$/)

    // Passo 3: Emitir CIOT para o CTF Fictício
    cenario.contrato.valorPedagio = compraVpo.dados.valorTotalPedagio
    const emissaoCiot = await operadora.gerarCiot(cenario)
    assert.equal(emissaoCiot.status, STATUS_RESPOSTA.SUCESSO)
    assert.match(emissaoCiot.dados.ciot, /^\d{12}$/)
    assert.match(emissaoCiot.dados.codigoVerificador, /^\d{4}$/)

    // Passo 4: Montar Dados e XML <infANTT> para o MDF-e 3.00b
    const mdfeResp = await operadora.dadosParaMdfe({
      ciot: emissaoCiot.dados.ciot,
      valesPedagio: [compraVpo.dados],
      contrato: cenario.contrato,
      contratante: cenario.contratante,
      contratado: cenario.contratado,
      veiculos: cenario.veiculos,
    })
    assert.equal(mdfeResp.status, STATUS_RESPOSTA.SUCESSO)
    assert.ok(mdfeResp.dados.xmlInfAntt.includes('<infANTT>'))

    const validacaoMdfe = validadorOficialNdd.validarXmlInfAnttMdfe(mdfeResp.dados.xmlInfAntt)
    assert.equal(
      validacaoMdfe.valido,
      true,
      `Bloco <infANTT> do MDF-e 3.00b deve ser 100% válido. Erros: ${JSON.stringify(validacaoMdfe.erros)}`
    )

    // Passo 5: Registrar Adiantamento PIX + Saldo PIX + Encerrar CIOT
    const pgtoAdiantamento = await operadora.registrarPagamento({
      ciot: emissaoCiot.dados.ciot,
      tipo: 'ADIANTAMENTO',
      valor: cenario.contrato.adiantamentoValor,
      meio: 'PIX',
      dadosBancarios: cenario.contratado.dadosBancarios,
    })
    assert.equal(pgtoAdiantamento.status, STATUS_RESPOSTA.SUCESSO)

    const pgtoSaldo = await operadora.registrarPagamento({
      ciot: emissaoCiot.dados.ciot,
      tipo: 'SALDO',
      valor: cenario.contrato.saldoLiquidoPagar,
      meio: 'PIX',
      dadosBancarios: cenario.contratado.dadosBancarios,
    })
    assert.equal(pgtoSaldo.status, STATUS_RESPOSTA.SUCESSO)

    const encerramento = await operadora.encerrarCiot({
      ciot: emissaoCiot.dados.ciot,
      valorFinal: cenario.contrato.valorBrutoFrete,
      pesoEntregueKg: cenario.viagem.pesoCargaKg,
    })
    assert.equal(encerramento.status, STATUS_RESPOSTA.SUCESSO)
    assert.equal(encerramento.dados.statusCiot, 'ENCERRADO')
  })

  test('5. Valida Retificação / Alteração de Valores (Acréscimo, Desconto, Nova Parcela, SemMF) em XML (alterarOT_envio) e TXT Agente v4.2.12', async () => {
    const cenario = criarCenarioCtfFicticio({ modalidadeParceiro: 'TAC_PF' })

    // 5.1 XML e TXT de Acréscimo (Adicional de Estadia/Diária R$ 350,00 na parcela de Saldo)
    const xmlAcrescimo = construirXmlAlterarOtEnvio({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      motivo: 'Acréscimo de estadia / diária de descarga no destino.',
      ajusteParcela: {
        nome: 'Saldo',
        adicional: {
          valor: 350.0,
          rubrica: RUBRICAS_AJUSTE_NDD.DESPESA, // 3 = Despesa
          valorValidacao: 2424.0,
        },
      },
    })
    const valXmlAcr = validadorOficialNdd.validarXmlRetificacaoNdd(xmlAcrescimo)
    assert.equal(valXmlAcr.valido, true, `XML Acréscimo deve ser válido: ${JSON.stringify(valXmlAcr.erros)}`)

    const txtAcrescimo = construirTxtAgenteRetificacao({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      motivo: 'Acrescimo de estadia no destino',
      ajusteParcela: {
        nome: 'Saldo',
        adicional: {
          valor: 350.0,
          rubrica: RUBRICAS_AJUSTE_NDD.DESPESA,
          valorValidacao: 2424.0,
        },
      },
    })
    const valTxtAcr = validadorOficialNdd.validarTxtRetificacaoNdd(txtAcrescimo)
    assert.equal(valTxtAcr.valido, true, `TXT Acréscimo deve ser válido: ${JSON.stringify(valTxtAcr.erros)}`)

    // 5.2 XML e TXT de Desconto (Avaria / Quebra de Carga R$ 150,00 na parcela de Saldo)
    const xmlDesconto = construirXmlAlterarOtEnvio({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      motivo: 'Desconto comercial por avaria parcial na entrega.',
      ajusteParcela: {
        nome: 'Saldo',
        desconto: {
          nmDesc: 'Avaria Sacaria',
          vlrDesc: 150.0,
          dsDesc: 'Desconto referente a 3 sacas avariadas na conferência',
          rubrica: RUBRICAS_AJUSTE_NDD.FRETE, // 1 = Frete
          valorValidacao: 2774.0,
        },
      },
    })
    const valXmlDesc = validadorOficialNdd.validarXmlRetificacaoNdd(xmlDesconto)
    assert.equal(valXmlDesc.valido, true, `XML Desconto deve ser válido: ${JSON.stringify(valXmlDesc.erros)}`)

    const txtDesconto = construirTxtAgenteRetificacao({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      motivo: 'Desconto por avaria parcial na entrega',
      ajusteParcela: {
        nome: 'Saldo',
        desconto: {
          nmDesc: 'Avaria Sacaria',
          vlrDesc: 150.0,
          dsDesc: 'Desconto referente a 3 sacas avariadas',
          rubrica: RUBRICAS_AJUSTE_NDD.FRETE,
          valorValidacao: 2774.0,
        },
      },
    })
    const valTxtDesc = validadorOficialNdd.validarTxtRetificacaoNdd(txtDesconto)
    assert.equal(valTxtDesc.valido, true, `TXT Desconto deve ser válido: ${JSON.stringify(valTxtDesc.erros)}`)

    // 5.3 Fluxo operacional de alterarCiot / retificarCiot na operadora
    const operadora = criarOperadora({
      provedor: PROVEDORES.NDDCARGO,
      modo: MODOS.SIMULADO,
      contratante: cenario.contratante,
    })
    const emissao = await operadora.gerarCiot(cenario)
    const ciot = emissao.dados.ciot

    const resAcr = await operadora.alterarCiot({
      ciot,
      codigoVerificador: emissao.dados.codigoVerificador,
      motivo: 'Adicional de estadia R$ 350,00',
      ajusteParcela: {
        nome: 'Saldo',
        adicional: { valor: 350.0, rubrica: RUBRICAS_AJUSTE_NDD.DESPESA },
      },
    })
    assert.equal(resAcr.ok, true)
    assert.equal(resAcr.dados.tipoAjuste, 'ACRESCIMO_PARCELA')
    assert.equal(resAcr.dados.novoValorFrete, 5550.0)

    const resDesc = await operadora.ajustarValoresCiot({
      ciot,
      codigoVerificador: emissao.dados.codigoVerificador,
      motivo: 'Desconto de avaria R$ 150,00',
      ajusteParcela: {
        nome: 'Saldo',
        desconto: { nmDesc: 'Avaria', vlrDesc: 150.0, rubrica: RUBRICAS_AJUSTE_NDD.FRETE },
      },
    })
    assert.equal(resDesc.ok, true)
    assert.equal(resDesc.dados.tipoAjuste, 'DESCONTO_PARCELA')
    assert.equal(resDesc.dados.novoValorFrete, 5400.0)
  })

  test('6. Valida Encerramento com Ajuste/Desconto (encerrarOT_envio XML e TXT) e Cancelamento (cancelarOT_envio XML)', () => {
    const cenario = criarCenarioCtfFicticio({ modalidadeParceiro: 'TAC_PF' })

    const xmlEncComAjuste = construirXmlEncerrarOtEnvio({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      pesoEntregueKg: 32500,
      ajusteParcela: {
        nome: 'Saldo',
        desconto: {
          nmDesc: 'Tarifa Transferencia',
          vlrDesc: 15.9,
          dsDesc: 'Desconto de tarifa bancaria no encerramento',
        },
      },
    })
    const valEncXml = validadorOficialNdd.validarXmlEncerramentoNdd(xmlEncComAjuste)
    assert.equal(valEncXml.valido, true, `XML Encerramento com desconto deve ser válido: ${JSON.stringify(valEncXml.erros)}`)

    const txtEncComAjuste = construirTxtAgenteEncerramento({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      pesoEntregueKg: 32500,
      ajusteParcela: {
        nome: 'Saldo',
        desconto: {
          nmDesc: 'Tarifa Transferencia',
          vlrDesc: 15.9,
          dsDesc: 'Desconto de tarifa bancaria no encerramento',
        },
      },
    })
    const valEncTxt = validadorOficialNdd.validarTxtEncerramentoNdd(txtEncComAjuste)
    assert.equal(valEncTxt.valido, true, `TXT Encerramento com desconto deve ser válido: ${JSON.stringify(valEncTxt.erros)}`)

    const xmlCancelamento = construirXmlCancelarOtEnvio({
      contratante: cenario.contratante,
      token: cenario.token,
      ciot: '285477890347',
      codigoVerificador: '7396',
      motivo: 'Cancelamento solicitado pelo contratante antes do início da viagem.',
    })
    const valCancXml = validadorOficialNdd.validarXmlCancelamentoNdd(xmlCancelamento)
    assert.equal(valCancXml.valido, true, `XML Cancelamento deve ser válido: ${JSON.stringify(valCancXml.erros)}`)
  })
})
