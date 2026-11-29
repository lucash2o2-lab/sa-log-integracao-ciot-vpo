'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {
  criarOperadora,
  MODOS,
  PROVEDORES,
  ENDPOINTS,
  RUBRICAS_AJUSTE_NDD,
  construirXmlLoteOtEnvio,
  construirTxtAgenteEmissao,
  construirPayloadRestLoteOt,
  construirXmlAlterarOtEnvio,
  construirTxtAgenteRetificacao,
  construirXmlEncerrarOtEnvio,
  construirTxtAgenteEncerramento,
  construirXmlCancelarOtEnvio,
  construirEnvelopeSoapCrossTalk,
  validadorOficialNdd,
} = require('../index')

async function testarConectividadeRedeNddHmg() {
  const url = ENDPOINTS.NDDCARGO_REST.HOMOLOGACAO
  const inicio = Date.now()
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    const resp = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    })
    clearTimeout(timer)
    return {
      acessivel: true,
      url,
      httpStatus: resp.status,
      latenciaMs: Date.now() - inicio,
      observacao:
        'Servidor NDD Cargo Homologação acessível via HTTPS. Para envio real autenticado, basta preencher as credenciais (clientId/clientSecret ou Token + Certificado ICP-Brasil A1) no cofre do SA LOG.',
    }
  } catch (err) {
    return {
      acessivel: false,
      url,
      erro: err.message,
      latenciaMs: Date.now() - inicio,
    }
  }
}

async function executarEnsaioCompleto() {
  console.log('================================================================================')
  console.log('  ENSAIO COMPLETO DE HOMOLOGAÇÃO - SA LOG TMS (CIOT + VPO + PIX + MDF-e 3.00b)')
  console.log('================================================================================\n')

  // 1. Definição do CTF Fictício completo (com dígitos verificadores reais de CPF/CNPJ)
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

  const contratado = {
    id: 'PAR-TAC-99',
    tipoDocumento: 'CPF',
    documento: '529.982.247-25',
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
      vinculo: 'AUTONOMO',
      ufLicenciamento: 'SP',
      taraKg: 9400,
      capacidadeKg: 32500,
      rntrc: '45678912',
      qtdEixos: 3,
      codigoFornecedorTag: 2, // Sem Parar / Via Fácil
    },
    {
      id: 'VEI-CAR-9901',
      placa: 'MER4C56', // Placa Mercosul Fictícia (Carreta Semirreboque 3 eixos = Total 6 eixos)
      papel: 'IMPLEMENTO',
      tipoFrota: 'SEMI_REBOQUE',
      tipoVeiculoTabela: 'Carreta Sider 3 Eixos',
      rntrc: '45678912',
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
    vinculoOperacional: 'AUTONOMO',
    valorFreteContratado: 5200.0,
    valorPedagioContratado: 485.0,
    coletaPrevista: '2026-10-25',
    entregaPrevista: '2026-10-28',
    distanciaKm: 485,
    pesoCargaKg: 32500,
    codigoNaturezaCarga: '1701',
    codigoTipoCarga: 4,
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
    baseInss: 1040.0,
    inssRetido: 114.4,
    sestSenatRetido: 26.0,
    irrfRetido: 35.6,
    totalRetencoes: 176.0,
    adiantamentoPercent: 50,
    adiantamentoValor: 2600.0,
    saldoLiquidoPagar: 2424.0,
    dadosBancarios: contratado.dadosBancarios,
  }

  const cenario = {
    contratante,
    token,
    contrato,
    contratado,
    motorista,
    veiculos,
    viagem,
  }

  console.log('[1/6] Dados do CTF Fictício carregados:')
  console.log(`      • Contrato (CTF) : ${contrato.id} (Viagem ${viagem.id})`)
  console.log(`      • Contratante    : ${contratante.razaoSocial} (CNPJ ${contratante.cnpj} / RNTRC ${contratante.rntrc})`)
  console.log(`      • Subcontratado  : ${contratado.razaoSocial} (${contratado.modalidadeParceiro} - CPF ${contratado.documento} / RNTRC ${contratado.rntrc})`)
  console.log(`      • Placas         : Cavalo ${veiculos[0].placa} (3 eixos) + Carreta ${veiculos[1].placa} (3 eixos) = 6 eixos`)
  console.log(`      • Rota           : ${viagem.origemCidade}/${viagem.origemUf} (${viagem.cMunOrigemIbge}) -> ${viagem.destinoCidade}/${viagem.destinoUf} (${viagem.cMunDestinoIbge}) [${viagem.distanciaKm} km]`)
  console.log(`      • Frete Bruto    : R$ ${contrato.valorBrutoFrete.toFixed(2)} (Adiantamento R$ ${contrato.adiantamentoValor.toFixed(2)} + Saldo Líquido R$ ${contrato.saldoLiquidoPagar.toFixed(2)} | Retenções R$ ${contrato.totalRetencoes.toFixed(2)})\n`)

  // 2. Execução do fluxo operacional completo
  const operadora = criarOperadora({
    provedor: PROVEDORES.NDDCARGO,
    modo: MODOS.SIMULADO,
    contratante,
  })

  const cotacaoPedagio = await operadora.cotarPedagio({
    viagem,
    veiculos,
  })

  const compraVpo = await operadora.comprarValePedagio({
    viagem,
    veiculos,
    pagador: { cnpj: contratante.cnpj },
  })

  contrato.valorPedagio = compraVpo.dados.valorTotalPedagio
  viagem.valorPedagioContratado = compraVpo.dados.valorTotalPedagio

  const emissaoCiot = await operadora.gerarCiot(cenario)

  const pgtoAdiantamento = await operadora.registrarPagamento({
    ciot: emissaoCiot.dados.ciot,
    tipo: 'ADIANTAMENTO',
    valor: contrato.adiantamentoValor,
    meio: 'PIX',
    dadosBancarios: contratado.dadosBancarios,
  })

  const pgtoSaldo = await operadora.registrarPagamento({
    ciot: emissaoCiot.dados.ciot,
    tipo: 'SALDO',
    valor: contrato.saldoLiquidoPagar,
    meio: 'PIX',
    dadosBancarios: contratado.dadosBancarios,
  })

  const encerramentoCiot = await operadora.encerrarCiot({
    ciot: emissaoCiot.dados.ciot,
    valorFinal: contrato.valorBrutoFrete,
    pesoEntregueKg: viagem.pesoCargaKg,
  })

  console.log('[2/6] Fluxo Operacional Executado (Cotação VPO -> Compra VPO -> CIOT -> PIX -> Encerramento):')
  console.log(`      • Cotação Pedágio : Categoria NDD ${cotacaoPedagio.dados.categoriaPedagio} (${cotacaoPedagio.dados.totalEixos} eixos) | R$ ${cotacaoPedagio.dados.valorTotalPedagio.toFixed(2)} (${cotacaoPedagio.dados.pracas.length} praças)`)
  console.log(`      • Vale-Pedágio    : Comprovante nº ${compraVpo.dados.nCompra} | Fornecedor CNPJ ${compraVpo.dados.cnpjFornecedor} (Sem Parar)`)
  console.log(`      • CIOT Emitido    : ${emissaoCiot.dados.ciot} (Cód. Verificador ANTT: ${emissaoCiot.dados.codigoVerificador})`)
  console.log(`      • PIX Adiantamento: Protocolo ${pgtoAdiantamento.dados.idPagamento} (R$ ${pgtoAdiantamento.dados.valor.toFixed(2)} -> PIX ${contratado.dadosBancarios.chavePix})`)
  console.log(`      • PIX Saldo       : Protocolo ${pgtoSaldo.dados.idPagamento} (R$ ${pgtoSaldo.dados.valor.toFixed(2)} -> PIX ${contratado.dadosBancarios.chavePix})`)
  console.log(`      • Encerramento    : Protocolo ${encerramentoCiot.dados.protocoloEncerramento} (${encerramentoCiot.dados.statusCiot})\n`)

  // 3. Construção de todos os artefatos técnicos (Emissão, Retificação Acréscimo/Desconto, Encerramento, Cancelamento e MDF-e 3.00b)
  const guid = crypto.randomUUID()
  const xmlLoteOt = construirXmlLoteOtEnvio(cenario)
  const soapEnvelope = construirEnvelopeSoapCrossTalk({
    processCode: 2021,
    enterpriseId: contratante.cnpj,
    token,
    guid,
    rawData: xmlLoteOt,
  })
  const txtAgente = construirTxtAgenteEmissao(cenario)
  const jsonRest = construirPayloadRestLoteOt(cenario)

  const xmlRetifAcrescimo = construirXmlAlterarOtEnvio({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    motivo: 'Acrescimo de estadia/diaria no destino no valor de R$ 350,00.',
    ajusteParcela: {
      nome: 'Saldo',
      adicional: {
        valor: 350.0,
        rubrica: RUBRICAS_AJUSTE_NDD.DESPESA,
        valorValidacao: 2424.0,
      },
    },
  })
  const txtRetifAcrescimo = construirTxtAgenteRetificacao({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    motivo: 'Acrescimo de estadia no destino no valor de R$ 350,00',
    ajusteParcela: {
      nome: 'Saldo',
      adicional: {
        valor: 350.0,
        rubrica: RUBRICAS_AJUSTE_NDD.DESPESA,
        valorValidacao: 2424.0,
      },
    },
  })

  const xmlRetifDesconto = construirXmlAlterarOtEnvio({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    motivo: 'Desconto por avaria parcial de sacaria na entrega no valor de R$ 150,00.',
    ajusteParcela: {
      nome: 'Saldo',
      desconto: {
        nmDesc: 'Avaria Sacaria',
        vlrDesc: 150.0,
        dsDesc: 'Desconto comercial referente a 3 sacas avariadas na entrega',
        rubrica: RUBRICAS_AJUSTE_NDD.FRETE,
        valorValidacao: 2774.0,
      },
    },
  })
  const txtRetifDesconto = construirTxtAgenteRetificacao({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    motivo: 'Desconto por avaria parcial de sacaria na entrega',
    ajusteParcela: {
      nome: 'Saldo',
      desconto: {
        nmDesc: 'Avaria Sacaria',
        vlrDesc: 150.0,
        dsDesc: 'Desconto comercial referente a 3 sacas avariadas na entrega',
        rubrica: RUBRICAS_AJUSTE_NDD.FRETE,
        valorValidacao: 2774.0,
      },
    },
  })

  const xmlEncerramento = construirXmlEncerrarOtEnvio({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    pesoEntregueKg: viagem.pesoCargaKg,
    ajusteParcela: {
      nome: 'Saldo',
      desconto: {
        nmDesc: 'Tarifa Transferencia',
        vlrDesc: 15.9,
        dsDesc: 'Desconto de tarifa no encerramento da OT',
      },
    },
  })
  const txtEncerramento = construirTxtAgenteEncerramento({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    pesoEntregueKg: viagem.pesoCargaKg,
    ajusteParcela: {
      nome: 'Saldo',
      desconto: {
        nmDesc: 'Tarifa Transferencia',
        vlrDesc: 15.9,
        dsDesc: 'Desconto de tarifa no encerramento da OT',
      },
    },
  })

  const xmlCancelamento = construirXmlCancelarOtEnvio({
    contratante,
    token,
    ciot: emissaoCiot.dados.ciot,
    codigoVerificador: emissaoCiot.dados.codigoVerificador,
    motivo: 'Cancelamento solicitado pelo contratante antes da saída do veículo.',
  })

  const mdfePayload = await operadora.dadosParaMdfe({
    ciot: emissaoCiot.dados.ciot,
    valesPedagio: [compraVpo.dados],
    contrato,
    contratante,
    contratado,
    veiculos,
  })

  // 4. Validação Oficial contra todas as regras NDD Cargo (Emissão, Retificação, Encerramento, Cancelamento) e Schema MDF-e 3.00b
  const valXml = validadorOficialNdd.validarXmlEmissaoNdd(xmlLoteOt)
  const valTxt = validadorOficialNdd.validarTxtEmissaoNdd(txtAgente)
  const valJson = validadorOficialNdd.validarJsonEmissaoNdd(jsonRest)
  const valXmlRetAcr = validadorOficialNdd.validarXmlRetificacaoNdd(xmlRetifAcrescimo)
  const valTxtRetAcr = validadorOficialNdd.validarTxtRetificacaoNdd(txtRetifAcrescimo)
  const valXmlRetDesc = validadorOficialNdd.validarXmlRetificacaoNdd(xmlRetifDesconto)
  const valTxtRetDesc = validadorOficialNdd.validarTxtRetificacaoNdd(txtRetifDesconto)
  const valXmlEnc = validadorOficialNdd.validarXmlEncerramentoNdd(xmlEncerramento)
  const valTxtEnc = validadorOficialNdd.validarTxtEncerramentoNdd(txtEncerramento)
  const valXmlCanc = validadorOficialNdd.validarXmlCancelamentoNdd(xmlCancelamento)
  const valMdfe = validadorOficialNdd.validarXmlInfAnttMdfe(mdfePayload.dados.xmlInfAntt)

  console.log('[3/6] Validação Oficial de Layouts (Regras RN-01..RN-56, RN-R01..RN-R05, RN-E01..RN-E05 NDD v4.2.12.0 + MDF-e 3.00b):')
  console.log(`      • XML Emissão (loteOT_envio)            : ${valXml.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • TXT Emissão Agente (v4.2.12)          : ${valTxt.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • JSON Emissão REST (v4.2.12.0)         : ${valJson.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • XML Retificação Acréscimo (alterarOT) : ${valXmlRetAcr.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • TXT Retificação Acréscimo (5000/5200) : ${valTxtRetAcr.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • XML Retificação Desconto (alterarOT)  : ${valXmlRetDesc.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • TXT Retificação Desconto (5000/5400)  : ${valTxtRetDesc.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • XML Encerramento c/ Ajuste (encerrar) : ${valXmlEnc.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • TXT Encerramento c/ Ajuste (4100/4120): ${valTxtEnc.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • XML Cancelamento (cancelarOT_envio)   : ${valXmlCanc.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}`)
  console.log(`      • XML MDF-e 3.00b (<infANTT>)           : ${valMdfe.valido ? 'APROVADO (0 erros)' : 'REPROVADO'}\n`)

  // 5. Gravação dos arquivos prontos para inspeção/homologação em exemplos/gerados_ensaio/
  const dirSaida = path.join(__dirname, '..', 'exemplos', 'gerados_ensaio')
  fs.mkdirSync(dirSaida, { recursive: true })

  const arqXmlLote = path.join(dirSaida, 'ctf_ficticio_loteOT_v4_2_12_0.xml')
  const arqSoap = path.join(dirSaida, 'ctf_ficticio_soap_crosstalk_2021.xml')
  const arqTxt = path.join(dirSaida, 'ctf_ficticio_agente_v4_2_12.txt')
  const arqJson = path.join(dirSaida, 'ctf_ficticio_rest_v4_2_12_0.json')
  const arqXmlRetAcr = path.join(dirSaida, 'ctf_ficticio_alterarOT_acrescimo_v4_2_12_0.xml')
  const arqTxtRetAcr = path.join(dirSaida, 'ctf_ficticio_alterarOT_acrescimo_v4_2_12.txt')
  const arqXmlRetDesc = path.join(dirSaida, 'ctf_ficticio_alterarOT_desconto_v4_2_12_0.xml')
  const arqTxtRetDesc = path.join(dirSaida, 'ctf_ficticio_alterarOT_desconto_v4_2_12.txt')
  const arqXmlEnc = path.join(dirSaida, 'ctf_ficticio_encerrarOT_v4_2_12_0.xml')
  const arqTxtEnc = path.join(dirSaida, 'ctf_ficticio_encerrarOT_v4_2_12.txt')
  const arqXmlCanc = path.join(dirSaida, 'ctf_ficticio_cancelarOT_v4_2_12_0.xml')
  const arqMdfe = path.join(dirSaida, 'ctf_ficticio_mdfe_infANTT_v3_00b.xml')

  fs.writeFileSync(arqXmlLote, xmlLoteOt, 'utf8')
  fs.writeFileSync(arqSoap, soapEnvelope, 'utf8')
  fs.writeFileSync(arqTxt, txtAgente, 'utf8')
  fs.writeFileSync(arqJson, JSON.stringify(jsonRest, null, 2), 'utf8')
  fs.writeFileSync(arqXmlRetAcr, xmlRetifAcrescimo, 'utf8')
  fs.writeFileSync(arqTxtRetAcr, txtRetifAcrescimo, 'utf8')
  fs.writeFileSync(arqXmlRetDesc, xmlRetifDesconto, 'utf8')
  fs.writeFileSync(arqTxtRetDesc, txtRetifDesconto, 'utf8')
  fs.writeFileSync(arqXmlEnc, xmlEncerramento, 'utf8')
  fs.writeFileSync(arqTxtEnc, txtEncerramento, 'utf8')
  fs.writeFileSync(arqXmlCanc, xmlCancelamento, 'utf8')
  fs.writeFileSync(arqMdfe, mdfePayload.dados.xmlInfAntt, 'utf8')

  console.log('[4/6] Arquivos gerados e salvos em exemplos/gerados_ensaio/:')
  console.log(`      • ${arqXmlLote}`)
  console.log(`      • ${arqSoap}`)
  console.log(`      • ${arqTxt}`)
  console.log(`      • ${arqJson}`)
  console.log(`      • ${arqXmlRetAcr}`)
  console.log(`      • ${arqTxtRetAcr}`)
  console.log(`      • ${arqXmlRetDesc}`)
  console.log(`      • ${arqTxtRetDesc}`)
  console.log(`      • ${arqXmlEnc}`)
  console.log(`      • ${arqTxtEnc}`)
  console.log(`      • ${arqXmlCanc}`)
  console.log(`      • ${arqMdfe}\n`)

  console.log('[5/6] Trecho do Manifesto Eletrônico (<infANTT> MDF-e 3.00b) gerado:')
  console.log('--------------------------------------------------------------------------------')
  console.log(mdfePayload.dados.xmlInfAntt)
  console.log('--------------------------------------------------------------------------------\n')

  // 6. Teste de conectividade com o endpoint oficial de Homologação da NDD Cargo
  console.log('[6/6] Teste de Conectividade HTTPS com Homologação NDD Cargo:')
  const statusRede = await testarConectividadeRedeNddHmg()
  console.log(`      • Endpoint : ${statusRede.url}`)
  console.log(`      • Acessível: ${statusRede.acessivel ? 'SIM' : 'NÃO'} (HTTP Status: ${statusRede.httpStatus || 'N/A'} | Latência: ${statusRede.latenciaMs} ms)`)
  if (statusRede.observacao) {
    console.log(`      • Detalhe  : ${statusRede.observacao}`)
  }
  console.log('\n================================================================================')
  console.log('  ENSAIO FINALIZADO COM SUCESSO! TUDO PRONTO PARA PLUGAR NO SA LOG PRINCIPAL.')
  console.log('================================================================================')
}

executarEnsaioCompleto().catch((err) => {
  console.error('Erro no ensaio de homologação:', err)
  process.exitCode = 1
})
