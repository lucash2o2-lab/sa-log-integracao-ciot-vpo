'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { criarOperadora } = require('../index')

const fixturesRest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../exemplos/nddcargo_rest_respostas.json'), 'utf8')
)
const fixturesSoap = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../exemplos/nddcargo_soap_respostas.json'), 'utf8')
)
const fixturesAntt = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../exemplos/antt_pef_respostas.json'), 'utf8')
)

const CONTRATANTE = {
  cnpj: '12.345.678/0001-99',
  razaoSocial: 'SA LOG TRANSPORTES LTDA',
  rntrc: '12345678',
  uf: 'SP',
  cMunIbge: '3550308',
}

const CONTRATADO = {
  documento: '318.442.918-04',
  razaoSocial: 'JOSE CARLOS PEREIRA TRANSPORTES',
  rntrc: '44910234',
  modalidadeParceiro: 'TAC_PF',
  uf: 'SP',
  municipio: 'São Paulo',
  dadosBancarios: {
    banco: '341 - Itaú',
    agencia: '0412',
    conta: '88412-9',
    chavePix: '318.442.918-04',
  },
}

const MOTORISTA = {
  nome: 'JOSE CARLOS PEREIRA',
  cpf: '284.910.338-15',
  cnh: '04918273645',
}

const VEICULOS = [
  { placa: 'FGH4J21', papel: 'TRACAO', rntrc: '44910234', qtdEixos: 3 },
  { placa: 'FGH5K99', papel: 'IMPLEMENTO', rntrc: '44910234', qtdEixos: 3 },
]

const VIAGEM = {
  id: 'PV-2026-0002',
  origemCidade: 'Rio das Pedras',
  origemUf: 'SP',
  cMunOrigemIbge: '3544004',
  destinoCidade: 'Rio de Janeiro',
  destinoUf: 'RJ',
  cMunDestinoIbge: '3304557',
  coletaPrevista: '2026-10-24',
  entregaPrevista: '2026-10-26',
  distanciaKm: 435,
  pesoCargaKg: 24500,
}

const CONTRATO = {
  id: 'CFR-2026-0001',
  valorBrutoFrete: 5530,
  adiantamentoValor: 3871,
  saldoLiquidoPagar: 1509.69,
  inssRetido: 121.66,
  sestSenatRetido: 27.65,
  irrfRetido: 0,
  totalRetencoes: 149.31,
}

/**
 * Cria um mock de `fetch` baseado em rotas para testar o modo REAL offline com respostas gravadas.
 */
function criarFetchGravado(mapaRotas) {
  return async function fetchMock(url, opcoes = {}) {
    const u = String(url)
    for (const [padrao, handler] of Object.entries(mapaRotas)) {
      if (u.includes(padrao)) {
        const res = typeof handler === 'function' ? await handler(u, opcoes) : handler
        const status = res.status || 200
        const bodyStr = typeof res.body === 'string' ? res.body : JSON.stringify(res.body)
        return {
          ok: status >= 200 && status < 300,
          status,
          text: async () => bodyStr,
          json: async () => (typeof res.body === 'object' ? res.body : JSON.parse(bodyStr)),
        }
      }
    }
    throw new Error(`Rota não mapeada no teste offline: ${u}`)
  }
}

describe('Modo REAL (com respostas gravadas em arquivo, sem rede)', () => {
  it('1. NDD Cargo REST — Deve executar todos os métodos (CIOT e VPO) e sanitizar o token JWT no bruto', async () => {
    const fetchMock = criarFetchGravado({
      '/frete/lote/operacaoTransporte/12345678000199/': { body: fixturesRest.emissaoLoteOtGetSucesso },
      '/frete/lote/operacaoTransporte/encerrar/12345678000199/': { body: fixturesRest.encerrarOtGet },
      '/frete/lote/operacaoTransporte/encerrar/12345678000199': { body: fixturesRest.encerrarOtPost },
      '/frete/lote/operacaoTransporte/cancelar/12345678000199/': { body: fixturesRest.cancelarOtGet },
      '/frete/lote/operacaoTransporte/cancelar/12345678000199': { body: fixturesRest.cancelarOtPost },
      '/frete/lote/operacaoTransporte/12345678000199': { body: fixturesRest.emissaoLoteOtPost },
      '/frete/lote/consultarStatusParcela/': { body: fixturesRest.consultarStatusParcelaGet },
      '/frete/lote/pagarParcela/': { body: fixturesRest.pagarParcelaPostSucesso },
      '/consulta/consultaRoteirizador/': { body: fixturesRest.roteirizadorPost },
      '/valePedagio/comprar/12345678000199/': { body: fixturesRest.comprarVpoGetSucesso },
      '/valePedagio/comprar/12345678000199': { body: fixturesRest.comprarVpoPost },
      '/valePedagio/cancelar/12345678000199/': { body: fixturesRest.cancelarVpoGetSucesso },
      '/valePedagio/cancelar/12345678000199': { body: fixturesRest.cancelarVpoPost },
    })

    const operadora = criarOperadora({
      provedor: 'NDDCARGO',
      modo: 'REAL',
      ambiente: 'HOMOLOGACAO',
      contratante: CONTRATANTE,
      credenciais: {
        accessToken: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.TOKEN_SECRETO',
        enterpriseId: '12345678000199',
      },
      fetch: fetchMock,
    })

    // 1. gerarCiot
    const resGerar = await operadora.gerarCiot({
      contrato: CONTRATO,
      contratado: CONTRATADO,
      motorista: MOTORISTA,
      veiculos: VEICULOS,
      viagem: VIAGEM,
    })
    assert.equal(resGerar.ok, true)
    assert.equal(resGerar.simulado, false)
    assert.equal(resGerar.dados.ciot, '884120993812')
    assert.equal(resGerar.dados.codigoVerificador, '4910')
    assert.ok(!resGerar.bruto.envio.includes('TOKEN_SECRETO'))

    // 2. consultarCiot
    const resCons = await operadora.consultarCiot({ ciot: '884120993812' })
    assert.equal(resCons.ok, true)
    assert.equal(resCons.dados.ciot, '884120993812')

    // 3. registrarPagamento
    const resPgto = await operadora.registrarPagamento({
      ciot: '884120993812',
      tipo: 'ADIANTAMENTO',
      valor: 3871,
      meio: 'PIX',
    })
    assert.equal(resPgto.ok, true)

    // 4. encerrarCiot
    const resEnc = await operadora.encerrarCiot({
      ciot: '884120993812',
      valorFinal: 5530,
      pesoEntregueKg: 24500,
    })
    assert.equal(resEnc.ok, true)
    assert.equal(resEnc.dados.protocoloEncerramento, 'EN202610240001')

    // 5. cancelarCiot
    const resCanc = await operadora.cancelarCiot({
      ciot: '884120993812',
      motivo: 'Cancelamento em homologação.',
    })
    assert.equal(resCanc.ok, true)
    assert.equal(resCanc.dados.protocoloCancelamento, 'CA202610240002')

    // 6. cotarPedagio
    const resCotar = await operadora.cotarPedagio({ viagem: VIAGEM, veiculos: VEICULOS })
    assert.equal(resCotar.ok, true)
    assert.equal(resCotar.dados.valorTotalPedagio, 187.2)
    assert.equal(resCotar.dados.distanciaKm, 435)

    // 7. comprarValePedagio
    const resComprarVp = await operadora.comprarValePedagio({
      viagem: VIAGEM,
      veiculos: VEICULOS,
      pagador: { cnpj: CONTRATANTE.cnpj },
      contratado: CONTRATADO,
    })
    assert.equal(resComprarVp.ok, true)
    assert.equal(resComprarVp.dados.nCompra, '900123456789')
    assert.equal(resComprarVp.dados.vValePed, 187.2)

    // 8. consultarValePedagio
    const resConsVp = await operadora.consultarValePedagio({ nCompra: '900123456789' })
    assert.equal(resConsVp.ok, true)
    assert.equal(resConsVp.dados.idAntt, 'ANTT9001234567892026')

    // 9. cancelarValePedagio
    const resCancVp = await operadora.cancelarValePedagio({
      nCompra: '900123456789',
      motivo: 'Cancelamento de teste.',
    })
    assert.equal(resCancVp.ok, true)
    assert.equal(resCancVp.dados.status, 'CANCELADO')
  })

  it('2. NDD Cargo SOAP (CrossTalk v4.2.12.0) — Deve enviar loteOT_envio XML em CDATA, fazer polling 202->200 e mascarar <Token>', async () => {
    let chamadas = 0
    const fetchSoapMock = async () => {
      chamadas++
      const xmlResp = chamadas === 1 ? fixturesSoap.soapEnvioAceito202 : fixturesSoap.soapRetornoSucesso200
      return {
        ok: true,
        status: 200,
        text: async () => xmlResp,
      }
    }

    const operadora = criarOperadora({
      provedor: 'NDDCARGO_SOAP',
      modo: 'REAL',
      ambiente: 'HOMOLOGACAO',
      contratante: CONTRATANTE,
      credenciais: {
        token: 'TOKEN_SECRETO_SOAP_24CH',
        enterpriseId: '12345678000199',
      },
      fetch: fetchSoapMock,
    })

    const res = await operadora.gerarCiot({
      contrato: CONTRATO,
      contratado: CONTRATADO,
      motorista: MOTORISTA,
      veiculos: VEICULOS,
      viagem: VIAGEM,
    })

    assert.equal(res.ok, true)
    assert.equal(res.simulado, false)
    assert.equal(chamadas, 2) // 1ª chamada ExchangePattern=7 (202), 2ª chamada ExchangePattern=8 (200)
    assert.equal(res.dados.ciot, '884120993812')
    assert.equal(res.dados.codigoVerificador, '4910')
    assert.ok(res.dados.layoutXmlGerado.includes('versao="4.2.12.0"'))
    assert.ok(res.dados.layoutXmlGerado.includes('<qtdEixos>3</qtdEixos>'))
    assert.ok(!res.bruto.envio.includes('TOKEN_SECRETO_SOAP_24CH'))
    assert.ok(res.bruto.envio.includes('***REDACTED***'))
  })

  it('3. ANTT PEF Direto (DCS PEF v1.1) — Deve declarar, consultar, encerrar e cancelar CIOT no formato oficial ANTT', async () => {
    const fetchAnttMock = criarFetchGravado({
      '/DeclaracaoOperacaoTransporte': { body: fixturesAntt.declaracaoSucesso },
      '/ConsultarCIOTGerado': { body: fixturesAntt.consultarCiotSucesso },
      '/EncerramentoOperacaoTransporte': { body: fixturesAntt.encerramentoSucesso },
      '/CancelamentoOperacaoTransporte': { body: fixturesAntt.cancelamentoSucesso },
    })

    const operadora = criarOperadora({
      provedor: 'ANTT_PEF',
      modo: 'REAL',
      ambiente: 'HOMOLOGACAO',
      contratante: CONTRATANTE,
      fetch: fetchAnttMock,
    })

    const decl = await operadora.gerarCiot({
      contrato: CONTRATO,
      contratado: CONTRATADO,
      motorista: MOTORISTA,
      veiculos: VEICULOS,
      viagem: VIAGEM,
    })
    assert.equal(decl.ok, true)
    assert.equal(decl.codigo, '110')
    assert.equal(decl.dados.ciot, '884120993812')

    const cons = await operadora.consultarCiot({ ciot: '884120993812' })
    assert.equal(cons.ok, true)
    assert.equal(cons.codigo, '111')
    assert.equal(cons.dados.codigoVerificador, '4910')

    const enc = await operadora.encerrarCiot({ ciot: '884120993812', codigoVerificador: '4910', pesoEntregueKg: 24500 })
    assert.equal(enc.ok, true)
    assert.equal(enc.dados.statusCiot, 'ENCERRADO')

    const canc = await operadora.cancelarCiot({
      ciot: '884120993812',
      codigoVerificador: '4910',
      motivo: 'Cancelamento dentro de 24h.',
    })
    assert.equal(canc.ok, true)
    assert.equal(canc.dados.statusCiot, 'CANCELADO')
  })

  it('4. Falha de rede / Timeout deve retornar status ERRO_COMUNICACAO sem lançar exceção', async () => {
    const fetchFalho = async () => {
      throw new Error('ECONNREFUSED: Timeout ao conectar no endpoint da operadora')
    }

    const operadora = criarOperadora({
      provedor: 'NDDCARGO',
      modo: 'REAL',
      contratante: CONTRATANTE,
      credenciais: { accessToken: 'TOKEN_TESTE', enterpriseId: '12345678000199' },
      fetch: fetchFalho,
    })

    const res = await operadora.gerarCiot({
      contrato: CONTRATO,
      contratado: CONTRATADO,
      motorista: MOTORISTA,
      veiculos: VEICULOS,
      viagem: VIAGEM,
    })

    assert.equal(res.ok, false)
    assert.equal(res.status, 'ERRO_COMUNICACAO')
    assert.match(res.mensagem, /ECONNREFUSED/)
  })
})
