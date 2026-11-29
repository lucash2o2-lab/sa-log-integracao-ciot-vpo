'use strict'

const { obterCategCombVeicMdfePorEixos, FORNECEDORES_VPO } = require('./constantes')
const { somenteDigitos, extrairCodigoBanco, obterEixosVeiculo } = require('./validadores')
const { respostaSucesso, respostaRecusado } = require('./sanitizador')

/**
 * Monta os grupos `infCIOT`, `valePed/disp`, `infContratante` e `infPag`
 * exatamente no formato esperado por `modalRodoviario` do SA LOG (Seção 6.3 do briefing)
 * e aderente ao schema oficial `mdfeModalRodoviario_v3.00.xsd`.
 */
function montarDadosParaMdfe({
  ciot,
  valesPedagio = [],
  contrato = {},
  contratante = {},
  contratado = {},
  veiculos = [],
  simulado = true,
}) {
  const numCiot = somenteDigitos(typeof ciot === 'object' ? ciot?.ciot : ciot || contrato?.ciot)
  if (!numCiot || numCiot.length !== 12) {
    return respostaRecusado({
      codigo: 'MDFE_CIOT_INVALIDO',
      mensagem: 'O número do CIOT para o MDF-e deve conter exatamente 12 dígitos numéricos.',
      orientacao: 'Gere o CIOT na operadora antes de montar os dados para o MDF-e.',
      simulado,
    })
  }

  const cnpjContratante = somenteDigitos(contratante?.cnpj || contrato?.contratanteCnpj || '')
  if (!cnpjContratante || (cnpjContratante.length !== 11 && cnpjContratante.length !== 14)) {
    return respostaRecusado({
      codigo: 'MDFE_CONTRATANTE_INVALIDO',
      mensagem: 'O CPF/CNPJ do contratante é obrigatório para os grupos infCIOT e infContratante do MDF-e.',
      orientacao: 'Informe contratante.cnpj com 14 dígitos (ou CPF com 11 dígitos).',
      simulado,
    })
  }

  const cpfCnpjResponsavelCiot = somenteDigitos(
    (typeof ciot === 'object' ? ciot?.cpfCnpjResponsavel : null) ||
      contrato?.cpfCnpjResponsavelCiot ||
      cnpjContratante
  )

  // 1. ciotList (grupo infANTT/infCIOT)
  const ciotList = [
    {
      ciot: numCiot,
      cpfCnpjResponsavel: cpfCnpjResponsavelCiot,
    },
  ]

  // 2. valePedagioList (grupo infANTT/valePed/disp)
  const listaVales = Array.isArray(valesPedagio) ? valesPedagio : valesPedagio ? [valesPedagio] : []
  const valePedagioList = listaVales
    .filter((vp) => vp && (vp.nCompra || vp.numeroVP || vp.ndvp))
    .map((vp) => {
      const fornPadrao = FORNECEDORES_VPO[vp.codigoFornecedor] || FORNECEDORES_VPO[2]
      const cnpjFornecedor = somenteDigitos(vp.cnpjFornecedor || fornPadrao.cnpj)
      const cpfCnpjPagador = somenteDigitos(vp.cpfCnpjPagador || cnpjContratante)
      const nCompra = String(vp.nCompra || vp.numeroVP || vp.ndvp).replace(/\D+/g, '').slice(0, 20) || String(vp.nCompra || vp.numeroVP)
      const vValePed = Number(Number(vp.vValePed ?? vp.valor ?? contrato?.valorPedagio ?? 0).toFixed(2))
      const tpValePed = String(vp.tpValePed || fornPadrao.tpValePed || '01').padStart(2, '0')
      return {
        cnpjFornecedor,
        cpfCnpjPagador,
        nCompra,
        vValePed,
        tpValePed,
      }
    })

  // 3. categCombVeic (categoria da combinação veicular no MDF-e)
  let categCombVeic = contrato?.categCombVeic
  if (!categCombVeic) {
    const listaVeic = Array.isArray(veiculos) ? veiculos : []
    const somaEixos = listaVeic.reduce((acc, v) => acc + (obterEixosVeiculo(v) || 0), 0)
    const totalEixos = somaEixos > 0 ? somaEixos : Number(contrato?.totalEixos || 6)
    categCombVeic = obterCategCombVeicMdfePorEixos(totalEixos)
  }

  // 4. infContratanteList (grupo infANTT/infContratante)
  const infContratanteList = [
    {
      nome: String(contratante?.razaoSocial || contratante?.nome || 'CONTRATANTE DO TRANSPORTE').slice(0, 60),
      cpfCnpj: cnpjContratante,
    },
  ]

  // 5. infPagList (grupo infANTT/infPag)
  const cpfCnpjContratado = somenteDigitos(contratado?.documento || contrato?.contratadoDocumento || '')
  const xNomeContratado = String(
    contratado?.razaoSocial || contratado?.nome || contrato?.contratadoNome || 'TRANSPORTADOR CONTRATADO'
  ).slice(0, 60)

  const vBrutoFrete = Number(Number(contrato?.valorBrutoFrete ?? 0).toFixed(2))
  const vPedagio = Number(
    Number(
      valePedagioList.length > 0
        ? valePedagioList.reduce((acc, v) => acc + v.vValePed, 0)
        : contrato?.valorPedagio ?? 0
    ).toFixed(2)
  )
  const vOutrasDespesas = Number(Number(contrato?.valorOutrasDespesas ?? 0).toFixed(2))
  const vImpostos = Number(Number(contrato?.totalRetencoes ?? 0).toFixed(2))

  // Componentes do pagamento (tpComp: 01=Vale Pedágio, 02=Impostos/Taxas, 03=Despesas, 04=FreteValor, 99=Outros)
  const componentes = []
  if (vPedagio > 0) {
    componentes.push({ tpComp: '01', vComp: vPedagio, xComp: 'Vale Pedagio' })
  }
  if (vImpostos > 0) {
    componentes.push({ tpComp: '02', vComp: vImpostos, xComp: 'Retencoes Legais (INSS/SEST/SENAT/IRRF)' })
  }
  if (vOutrasDespesas > 0) {
    componentes.push({ tpComp: '03', vComp: vOutrasDespesas, xComp: 'Despesas Operacionais' })
  }
  if (vBrutoFrete > 0) {
    componentes.push({ tpComp: '04', vComp: vBrutoFrete, xComp: 'Valor Bruto do Frete' })
  }

  // No MDF-e 3.00b, vContrato deve refletir o valor acordado do contrato (ou soma dos componentes de crédito)
  const vContrato = Number((vBrutoFrete + vOutrasDespesas).toFixed(2))
  const vAdiant = Number(Number(contrato?.adiantamentoValor ?? 0).toFixed(2))
  const vSaldo = Number(
    Number(
      contrato?.saldoLiquidoPagar ?? Math.max(0, vBrutoFrete - vImpostos - vAdiant)
    ).toFixed(2)
  )

  const indPag = vSaldo > 0 ? 1 : 0 // 0 = Pagamento à Vista, 1 = Pagamento a Prazo
  const indAltoDesemp = contrato?.indAltoDesemp || contrato?.altoDesempenho ? 1 : 0
  const indAntecipaAdiant = contrato?.indAntecipaAdiant ? 1 : 0

  const dataVencimentoSaldo = (
    contrato?.dataVencimentoSaldo ||
    contrato?.entregaPrevista ||
    new Date(Date.now() + 5 * 86400000).toISOString()
  ).slice(0, 10)

  const parcelas =
    indPag === 1
      ? [
          {
            nParcela: '001',
            dVenc: dataVencimentoSaldo,
            vParcela: vSaldo,
          },
        ]
      : []

  // Determinar infBanc: { pix } | { cnpjIpef } | { codBanco, codAgencia }
  const dadosBanc = contratado?.dadosBancarios || contrato?.dadosBancarios || {}
  const meio = String(contrato?.meioPagamento || '').toUpperCase()
  let banco
  if (meio === 'IPEF' || meio === 'CARTAO' || dadosBanc.cnpjIpef) {
    banco = { cnpjIpef: somenteDigitos(dadosBanc.cnpjIpef || '05917486000140') } // CNPJ NDD Cargo / Instituição PEF
  } else if (meio === 'CONTA' || (!dadosBanc.chavePix && dadosBanc.banco)) {
    banco = {
      codBanco: extrairCodigoBanco(dadosBanc.banco) || '001',
      codAgencia: somenteDigitos(dadosBanc.agencia) || '0001',
    }
  } else if (dadosBanc.chavePix) {
    banco = { pix: String(dadosBanc.chavePix).trim() }
  } else if (dadosBanc.banco) {
    banco = {
      codBanco: extrairCodigoBanco(dadosBanc.banco) || '001',
      codAgencia: somenteDigitos(dadosBanc.agencia) || '0001',
    }
  } else {
    banco = { cnpjIpef: '05917486000140' }
  }

  const infPagList = [
    {
      xNome: xNomeContratado,
      cpfCnpj: cpfCnpjContratado,
      componentes,
      vContrato,
      indAltoDesemp,
      indPag,
      vAdiant,
      indAntecipaAdiant,
      parcelas,
      banco,
    },
  ]

  const blocoMdfe = {
    ciotList,
    valePedagioList,
    categCombVeic,
    infContratanteList,
    infPagList,
    xmlInfAntt: gerarXmlInfAnttMdfe({
      rntrcEmpresa: contratante?.rntrc,
      ciotList,
      valePedagioList,
      categCombVeic,
      infContratanteList,
      infPagList,
    }),
  }

  return respostaSucesso({
    codigo: 'MDFE_OK',
    mensagem: 'Grupos infCIOT, valePed, infContratante e infPag gerados com sucesso para o MDF-e 3.00b.',
    dados: blocoMdfe,
    simulado,
    envio: { ciot: numCiot, contratoId: contrato?.id },
    resposta: blocoMdfe,
  })
}

function escaparXmlMdfe(str) {
  if (str === null || str === undefined) return ''
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Gera o fragmento XML `<infANTT>...</infANTT>` exatamente na ordem e formato do schema
 * oficial `mdfeModalRodoviario_v3.00.xsd` (MDF-e 3.00b).
 */
function gerarXmlInfAnttMdfe({
  rntrcEmpresa,
  ciotList = [],
  valePedagioList = [],
  categCombVeic = '08',
  infContratanteList = [],
  infPagList = [],
} = {}) {
  const rntrcLimpo = somenteDigitos(rntrcEmpresa)
  const tagRntrc = rntrcLimpo ? `\n  <RNTRC>${rntrcLimpo.padStart(8, '0').slice(-8)}</RNTRC>` : ''

  const xmlCiot = ciotList
    .map((item) => {
      const doc = somenteDigitos(item.cpfCnpjResponsavel)
      const tagDoc = doc.length === 11 ? `<CPF>${doc}</CPF>` : `<CNPJ>${doc}</CNPJ>`
      return `\n  <infCIOT>\n    <CIOT>${somenteDigitos(item.ciot)}</CIOT>\n    ${tagDoc}\n  </infCIOT>`
    })
    .join('')

  let xmlValePed = ''
  if (valePedagioList.length > 0) {
    const disps = valePedagioList
      .map((vp) => {
        const docPg = somenteDigitos(vp.cpfCnpjPagador)
        const tagPg = docPg.length === 11 ? `<CPFPg>${docPg}</CPFPg>` : `<CNPJPg>${docPg}</CNPJPg>`
        return `\n    <disp>\n      <CNPJForn>${somenteDigitos(vp.cnpjFornecedor)}</CNPJForn>\n      ${tagPg}\n      <nCompra>${escaparXmlMdfe(vp.nCompra)}</nCompra>\n      <vValePed>${Number(vp.vValePed || 0).toFixed(2)}</vValePed>\n      <tpValePed>${String(vp.tpValePed || '01').padStart(2, '0')}</tpValePed>\n    </disp>`
      })
      .join('')
    xmlValePed = `\n  <valePed>${disps}\n    <categCombVeic>${escaparXmlMdfe(categCombVeic)}</categCombVeic>\n  </valePed>`
  }

  const xmlContratante = infContratanteList
    .map((c) => {
      const doc = somenteDigitos(c.cpfCnpj)
      const tagDoc = doc.length === 11 ? `<CPF>${doc}</CPF>` : `<CNPJ>${doc}</CNPJ>`
      return `\n  <infContratante>\n    <xNome>${escaparXmlMdfe(String(c.nome || '').slice(0, 60))}</xNome>\n    ${tagDoc}\n  </infContratante>`
    })
    .join('')

  const xmlPag = infPagList
    .map((p) => {
      const doc = somenteDigitos(p.cpfCnpj)
      const tagDoc = doc.length === 11 ? `<CPF>${doc}</CPF>` : `<CNPJ>${doc}</CNPJ>`
      const comps = (p.componentes || [])
        .map(
          (comp) =>
            `\n    <Comp>\n      <tpComp>${String(comp.tpComp).padStart(2, '0')}</tpComp>\n      <vComp>${Number(comp.vComp || 0).toFixed(2)}</vComp>${comp.xComp ? `\n      <xComp>${escaparXmlMdfe(String(comp.xComp).slice(0, 60))}</xComp>` : ''}\n    </Comp>`
        )
        .join('')
      const prazos = (p.parcelas || [])
        .map(
          (parc) =>
            `\n    <infPrazo>\n      <nParcela>${String(parc.nParcela).padStart(3, '0')}</nParcela>\n      <dVenc>${escaparXmlMdfe(parc.dVenc)}</dVenc>\n      <vParcela>${Number(parc.vParcela || 0).toFixed(2)}</vParcela>\n    </infPrazo>`
        )
        .join('')
      let tagBanc = ''
      if (p.banco?.pix) {
        tagBanc = `\n    <infBanc>\n      <PIX>${escaparXmlMdfe(p.banco.pix)}</PIX>\n    </infBanc>`
      } else if (p.banco?.cnpjIpef) {
        tagBanc = `\n    <infBanc>\n      <CNPJIPEF>${somenteDigitos(p.banco.cnpjIpef)}</CNPJIPEF>\n    </infBanc>`
      } else if (p.banco?.codBanco) {
        tagBanc = `\n    <infBanc>\n      <codBanco>${escaparXmlMdfe(p.banco.codBanco)}</codBanco>\n      <codAgencia>${escaparXmlMdfe(p.banco.codAgencia)}</codAgencia>\n    </infBanc>`
      }
      const tagAdiant = p.indPag === 1 && Number(p.vAdiant) > 0 ? `\n    <vAdiant>${Number(p.vAdiant).toFixed(2)}</vAdiant>` : ''
      return `\n  <infPag>\n    <xNome>${escaparXmlMdfe(String(p.xNome || '').slice(0, 60))}</xNome>\n    ${tagDoc}${comps}\n    <vContrato>${Number(p.vContrato || 0).toFixed(2)}</vContrato>\n    <indAltoDesemp>${p.indAltoDesemp ? 1 : 0}</indAltoDesemp>\n    <indPag>${p.indPag}</indPag>${tagAdiant}${prazos}${tagBanc}\n  </infPag>`
    })
    .join('')

  return `<infANTT>${tagRntrc}${xmlCiot}${xmlValePed}${xmlContratante}${xmlPag}\n</infANTT>`
}

module.exports = {
  montarDadosParaMdfe,
  gerarXmlInfAnttMdfe,
}
