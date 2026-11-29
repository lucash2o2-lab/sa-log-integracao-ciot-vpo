'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { criarOperadora } = require('../index')

const CONTRATANTE_DEMO = {
  cnpj: '12.345.678/0001-99',
  razaoSocial: 'SA LOG TRANSPORTES E LOGISTICA LTDA',
  rntrc: '12345678',
  uf: 'SP',
  cMunIbge: '3550308',
}

const CONTRATADO_DEMO = {
  id: 'PAR-PROP-01',
  tipoDocumento: 'CPF',
  documento: '318.442.918-04',
  razaoSocial: 'JOSE CARLOS PEREIRA TRANSPORTES (TAC AGREGADO)',
  rntrc: '44910234',
  cMunIbge: '3550308',
  municipio: 'São Paulo',
  uf: 'SP',
  papeis: ['PROPRIETARIO_VEICULO', 'CONTRATADO'],
  modalidadeParceiro: 'TAC_PF',
  vinculoOperacional: 'AGREGADO',
  pisNit: '124.88910.72-1',
  dependentesIrrf: 1,
  dadosBancarios: {
    banco: '341 - Itaú',
    agencia: '0412',
    conta: '88412-9',
    chavePix: '318.442.918-04',
  },
}

const MOTORISTA_DEMO = {
  id: 'MOT-01',
  nome: 'JOSE CARLOS PEREIRA',
  cpf: '284.910.338-15',
  cnh: '04918273645',
  categoriaCnh: 'AE',
  validadeCnh: '2028-09-15',
}

const VEICULOS_DEMO = [
  {
    id: 'VEI-CAV-01',
    placa: 'FGH4J21',
    renavam: '01192837465',
    papel: 'TRACAO',
    tipoFrota: 'CARRETA',
    tipoVeiculoTabela: 'Carreta Refri',
    vinculo: 'AGREGADO',
    ufLicenciamento: 'SP',
    taraKg: 9200,
    capacidadeKg: 32000,
    rntrc: '44910234',
    qtdEixos: 3,
    codigoFornecedorTag: 2, // Sem Parar / Via Fácil
  },
  {
    id: 'VEI-CAR-01',
    placa: 'FGH5K99',
    papel: 'IMPLEMENTO',
    tipoFrota: 'SEMI_REBOQUE',
    rntrc: '44910234',
    qtdEixos: 3,
  },
]

const VIAGEM_DEMO = {
  id: 'PV-2026-0002',
  origemCidade: 'Rio das Pedras',
  origemUf: 'SP',
  cMunOrigemIbge: '3544004',
  destinoCidade: 'Rio de Janeiro',
  destinoUf: 'RJ',
  cMunDestinoIbge: '3304557',
  percursoUfs: ['SP', 'RJ'],
  placaCavalo: 'FGH4J21',
  placaCarreta1: 'FGH5K99',
  motoristaCpf: '318.442.918-04',
  vinculoOperacional: 'AGREGADO',
  valorFreteContratado: 5530,
  valorPedagioContratado: 485,
  coletaPrevista: '2026-10-24',
  entregaPrevista: '2026-10-26',
  distanciaKm: 435,
  pesoCargaKg: 24500,
  codigoNaturezaCarga: '8708',
  codigoTipoCarga: 5,
}

const CONTRATO_DEMO = {
  id: 'CFR-2026-0001',
  empresaId: 'EMP-02',
  pvId: 'PV-2026-0002',
  parceiroContratadoId: 'PAR-PROP-01',
  contratadoDocumento: '318.442.918-04',
  modalidadeParceiro: 'TAC_PF',
  vinculoOperacional: 'AGREGADO',
  motoristaCpf: '318.442.918-04',
  placaCavalo: 'FGH4J21',
  placaCarreta1: 'FGH5K99',
  origemCidade: 'Rio das Pedras',
  origemUf: 'SP',
  destinoCidade: 'Rio de Janeiro',
  destinoUf: 'RJ',
  valorBrutoFrete: 5530,
  valorPedagio: 485,
  baseInss: 1106,
  inssRetido: 121.66,
  sestSenatRetido: 27.65,
  irrfRetido: 0,
  totalRetencoes: 149.31,
  adiantamentoPercent: 70,
  adiantamentoValor: 3871,
  saldoLiquidoPagar: 1509.69,
}

describe('Modo SIMULADO — Ciclo completo CIOT, PEF, VPO e MDF-e', () => {
  it('1. Deve usar modo SIMULADO por padrão e gerar CIOT válido de 12 dígitos + verificador de 4 dígitos', async () => {
    const operadora = criarOperadora({
      provedor: 'NDDCARGO',
      contratante: CONTRATANTE_DEMO,
      credenciais: { token: 'SEGREDO_SUPER_CONFIDENCIAL_123' },
    })

    const res = await operadora.gerarCiot({
      contrato: CONTRATO_DEMO,
      contratado: CONTRATADO_DEMO,
      motorista: MOTORISTA_DEMO,
      veiculos: VEICULOS_DEMO,
      viagem: VIAGEM_DEMO,
    })

    assert.equal(res.ok, true)
    assert.equal(res.status, 'SUCESSO')
    assert.equal(res.simulado, true)
    assert.match(res.dados.ciot, /^\d{12}$/)
    assert.match(res.dados.codigoVerificador, /^\d{4}$/)
    assert.ok(!res.bruto.envio.includes('SEGREDO_SUPER_CONFIDENCIAL_123'))
  })

  it('2. Deve consultar situação do CIOT recém-gerado, registrar pagamento de Adiantamento e Saldo e encerrar CIOT', async () => {
    const operadora = criarOperadora({ contratante: CONTRATANTE_DEMO })
    const emissao = await operadora.gerarCiot({
      contrato: CONTRATO_DEMO,
      contratado: CONTRATADO_DEMO,
      motorista: MOTORISTA_DEMO,
      veiculos: VEICULOS_DEMO,
      viagem: VIAGEM_DEMO,
    })
    const ciot = emissao.dados.ciot

    const consulta1 = await operadora.consultarCiot({ ciot })
    assert.equal(consulta1.ok, true)
    assert.equal(consulta1.dados.statusCiot, 'DECLARADO')

    const pgtoAdiant = await operadora.registrarPagamento({
      ciot,
      tipo: 'ADIANTAMENTO',
      valor: 3871,
      meio: 'PIX',
      dadosBancarios: CONTRATADO_DEMO.dadosBancarios,
    })
    assert.equal(pgtoAdiant.ok, true)
    assert.equal(pgtoAdiant.dados.statusParcela, '3')

    const pgtoSaldo = await operadora.registrarPagamento({
      ciot,
      tipo: 'SALDO',
      valor: 1509.69,
      meio: 'PIX',
      dadosBancarios: CONTRATADO_DEMO.dadosBancarios,
    })
    assert.equal(pgtoSaldo.ok, true)

    const encerramento = await operadora.encerrarCiot({
      ciot,
      valorFinal: 5530,
      pesoEntregueKg: 24500,
    })
    assert.equal(encerramento.ok, true)
    assert.equal(encerramento.dados.statusCiot, 'ENCERRADO')

    // Tentar encerrar novamente deve recusar com código 251 (Regra B38 ANTT)
    const reencerramento = await operadora.encerrarCiot({
      ciot,
      valorFinal: 5530,
      pesoEntregueKg: 24500,
    })
    assert.equal(reencerramento.ok, false)
    assert.equal(reencerramento.status, 'RECUSADO')
    assert.equal(reencerramento.codigo, '251')
  })

  it('3. Deve recusar geração de CIOT quando faltam dados obrigatórios (ex.: qtdEixos do veículo ou RNTRC inválido)', async () => {
    const operadora = criarOperadora({ contratante: CONTRATANTE_DEMO })

    // Sem qtdEixos
    const veiculoSemEixos = [{ ...VEICULOS_DEMO[0], qtdEixos: undefined }]
    const resSemEixos = await operadora.gerarCiot({
      contrato: CONTRATO_DEMO,
      contratado: CONTRATADO_DEMO,
      motorista: MOTORISTA_DEMO,
      veiculos: veiculoSemEixos,
      viagem: VIAGEM_DEMO,
    })
    assert.equal(resSemEixos.ok, false)
    assert.equal(resSemEixos.status, 'RECUSADO')
    assert.equal(resSemEixos.codigo, '229')

    // RNTRC com 7 dígitos (inválido conforme Regra B60 ANTT)
    const resRntrcInvalido = await operadora.gerarCiot({
      contrato: CONTRATO_DEMO,
      contratado: { ...CONTRATADO_DEMO, rntrc: '1234567' },
      motorista: MOTORISTA_DEMO,
      veiculos: VEICULOS_DEMO,
      viagem: VIAGEM_DEMO,
    })
    assert.equal(resRntrcInvalido.ok, false)
    assert.equal(resRntrcInvalido.codigo, '205')
  })

  it('4. Deve recusar cancelamento de CIOT já encerrado (251), fora do prazo de 24h (221) ou com pagamento já realizado (664)', async () => {
    const operadora = criarOperadora({ contratante: CONTRATANTE_DEMO })

    // CIOT já encerrado pré-carregado ('999999999991')
    const cancEncerrado = await operadora.cancelarCiot({
      ciot: '999999999991',
      motivo: 'Tentativa de cancelar CIOT encerrado',
    })
    assert.equal(cancEncerrado.ok, false)
    assert.equal(cancEncerrado.codigo, '251')

    // CIOT fora do prazo de 24h ('999999999993')
    const cancForaPrazo = await operadora.cancelarCiot({
      ciot: '999999999993',
      motivo: 'Tentativa fora do prazo de 24h',
    })
    assert.equal(cancForaPrazo.ok, false)
    assert.equal(cancForaPrazo.codigo, '221')

    // CIOT recém-emitido e cancelado dentro do prazo (antes de pagar)
    const novo = await operadora.gerarCiot({
      contrato: { ...CONTRATO_DEMO, id: 'CFR-CANC-01' },
      contratado: CONTRATADO_DEMO,
      motorista: MOTORISTA_DEMO,
      veiculos: VEICULOS_DEMO,
      viagem: VIAGEM_DEMO,
    })
    const cancOk = await operadora.cancelarCiot({
      ciot: novo.dados.ciot,
      motivo: 'Desistência da viagem antes da saída do veículo.',
    })
    assert.equal(cancOk.ok, true)
    assert.equal(cancOk.dados.statusCiot, 'CANCELADO')
  })

  it('5. Deve recusar pagamento quando saldo em conta for insuficiente (400)', async () => {
    const operadora = criarOperadora({ contratante: CONTRATANTE_DEMO })
    const emissao = await operadora.gerarCiot({
      contrato: { ...CONTRATO_DEMO, id: 'CFR-SALDO-INSUF' },
      contratado: CONTRATADO_DEMO,
      motorista: MOTORISTA_DEMO,
      veiculos: VEICULOS_DEMO,
      viagem: VIAGEM_DEMO,
    })

    const pgtoRecusado = await operadora.registrarPagamento({
      ciot: emissao.dados.ciot,
      tipo: 'ADIANTAMENTO',
      valor: 3871,
      meio: 'PIX',
      dadosBancarios: { ...CONTRATADO_DEMO.dadosBancarios, simularSaldoInsuficiente: true },
    })

    assert.equal(pgtoRecusado.ok, false)
    assert.equal(pgtoRecusado.status, 'RECUSADO')
    assert.equal(pgtoRecusado.codigo, '400')
    assert.match(pgtoRecusado.mensagem, /Sem saldo em conta/i)
  })

  it('6. Deve cotar, comprar, consultar e cancelar Vale-Pedágio (VPO), além de tratar rota sem praça de pedágio', async () => {
    const operadora = criarOperadora({ contratante: CONTRATANTE_DEMO })

    // Rota com pedágio
    const cotacao = await operadora.cotarPedagio({
      viagem: VIAGEM_DEMO,
      veiculos: VEICULOS_DEMO,
    })
    assert.equal(cotacao.ok, true)
    assert.equal(cotacao.dados.possuiPedagio, true)
    assert.equal(cotacao.dados.totalEixos, 6)
    assert.equal(cotacao.dados.categoriaPedagio, 11) // 11 = 6 eixos no NDD Cargo
    assert.ok(cotacao.dados.valorTotalPedagio > 0)

    const compra = await operadora.comprarValePedagio({
      viagem: VIAGEM_DEMO,
      veiculos: VEICULOS_DEMO,
      pagador: { cnpj: CONTRATANTE_DEMO.cnpj },
    })
    assert.equal(compra.ok, true)
    assert.match(compra.dados.nCompra, /^\d{12}$/)
    assert.equal(compra.dados.cnpjFornecedor, '04088208000165') // Sem Parar / Via Fácil
    assert.equal(compra.dados.tpValePed, '01') // TAG

    const consultaVp = await operadora.consultarValePedagio({ nCompra: compra.dados.nCompra })
    assert.equal(consultaVp.ok, true)
    assert.equal(consultaVp.dados.status, 'ATIVO')

    const cancelaVp = await operadora.cancelarValePedagio({
      nCompra: compra.dados.nCompra,
      motivo: 'Viagem reprogramada para outro veículo.',
    })
    assert.equal(cancelaVp.ok, true)
    assert.equal(cancelaVp.dados.status, 'CANCELADO')

    // Rota sem praça de pedágio
    const cotacaoSemPraca = await operadora.cotarPedagio({
      viagem: { ...VIAGEM_DEMO, origemCidade: 'Manaus', origemUf: 'AM', destinoCidade: 'Boa Vista', destinoUf: 'RR' },
      veiculos: VEICULOS_DEMO,
    })
    assert.equal(cotacaoSemPraca.ok, true)
    assert.equal(cotacaoSemPraca.dados.possuiPedagio, false)
    assert.equal(cotacaoSemPraca.dados.valorTotalPedagio, 0)

    const compraSemPraca = await operadora.comprarValePedagio({
      viagem: { ...VIAGEM_DEMO, origemCidade: 'Manaus', origemUf: 'AM', destinoCidade: 'Boa Vista', destinoUf: 'RR' },
      veiculos: VEICULOS_DEMO,
      pagador: { cnpj: CONTRATANTE_DEMO.cnpj },
    })
    assert.equal(compraSemPraca.ok, false)
    assert.equal(compraSemPraca.codigo, 'VPO_ROTA_SEM_PRACA')
  })

  it('7. Deve montar dadosParaMdfe exatamente na estrutura da Seção 6.3 para o MDF-e 3.00b', async () => {
    const operadora = criarOperadora({ contratante: CONTRATANTE_DEMO })
    const emissaoCiot = await operadora.gerarCiot({
      contrato: CONTRATO_DEMO,
      contratado: CONTRATADO_DEMO,
      motorista: MOTORISTA_DEMO,
      veiculos: VEICULOS_DEMO,
      viagem: VIAGEM_DEMO,
    })
    const compraVp = await operadora.comprarValePedagio({
      viagem: VIAGEM_DEMO,
      veiculos: VEICULOS_DEMO,
      pagador: { cnpj: CONTRATANTE_DEMO.cnpj },
    })

    const mdfeRes = await operadora.dadosParaMdfe({
      ciot: emissaoCiot.dados.ciot,
      valesPedagio: [compraVp.dados],
      contrato: CONTRATO_DEMO,
      contratante: CONTRATANTE_DEMO,
      contratado: CONTRATADO_DEMO,
      veiculos: VEICULOS_DEMO,
    })

    assert.equal(mdfeRes.ok, true)
    const d = mdfeRes.dados
    assert.equal(d.ciotList.length, 1)
    assert.equal(d.ciotList[0].ciot, emissaoCiot.dados.ciot)
    assert.equal(d.ciotList[0].cpfCnpjResponsavel, '12345678000199')

    assert.equal(d.valePedagioList.length, 1)
    assert.equal(d.valePedagioList[0].nCompra, compraVp.dados.nCompra)
    assert.equal(d.valePedagioList[0].cnpjFornecedor, '04088208000165')
    assert.equal(d.valePedagioList[0].cpfCnpjPagador, '12345678000199')
    assert.equal(d.valePedagioList[0].tpValePed, '01')

    assert.equal(d.categCombVeic, '08') // 6 eixos = '08' no MDF-e 3.00b
    assert.equal(d.infContratanteList[0].cpfCnpj, '12345678000199')
    assert.equal(d.infPagList.length, 1)
    assert.equal(d.infPagList[0].cpfCnpj, '31844291804')
    assert.equal(d.infPagList[0].vContrato, 5530)
    assert.equal(d.infPagList[0].vAdiant, 3871)
    assert.equal(d.infPagList[0].indPag, 1)
    assert.deepEqual(d.infPagList[0].banco, { pix: '318.442.918-04' })
  })
})
