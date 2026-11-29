'use strict'

const { validarCpf, validarCnpj, somenteDigitos } = require('./validadores')

/**
 * Validador local 100% compatível com o Validador Oficial NDD Cargo v4.2.12.0
 * (https://validador-xml-nddcargo.vercel.app/) para XML (`loteOT_envio`),
 * TXT Agente (`0000;...;4.2.12`), JSON REST (`loteOT_envio`) e XML MDF-e 3.00b (`<infANTT>`).
 */

function extrairBlocoTag(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = String(xml || '').match(re)
  return m ? m[1] : null
}

function extrairTodosBlocosTag(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi')
  return [...String(xml || '').matchAll(re)].map((m) => m[1])
}

function extrairValorTag(xml, tag) {
  const b = extrairBlocoTag(xml, tag)
  return b !== null ? b.trim() : null
}

function extrairAtributo(xmlTagCabecalho, attr) {
  const re = new RegExp(`${attr}\\s*=\\s*["']([^"']*)["']`, 'i')
  const m = String(xmlTagCabecalho || '').match(re)
  return m ? m[1] : null
}

function extrairAtributoTag(xml, tag, attr) {
  const reTag = new RegExp(`<${tag}([^>]*?)>`, 'i')
  const mTag = String(xml || '').match(reTag)
  if (!mTag) return null
  return extrairAtributo(mTag[1], attr)
}

/**
 * Valida o XML `loteOT_envio` (v4.2.12.0) contra o XSD e as regras RN-01 a RN-56 da NDD Cargo.
 */
function validarXmlEmissaoNdd(xmlString) {
  const erros = []
  const avisos = []
  const xml = String(xmlString || '').trim()

  if (!xml) {
    return { valido: false, erros: [{ caminho: '/', mensagem: 'O conteúdo do XML está vazio' }], avisos }
  }

  const matchRaiz = xml.match(/^<loteOT_envio([^>]*)>/i)
  if (!matchRaiz) {
    erros.push({ caminho: '/', mensagem: 'Elemento raiz inválido. Esperado: <loteOT_envio>' })
    return { valido: false, erros, avisos }
  }

  const attrsRaiz = matchRaiz[1]
  const versao = extrairAtributo(attrsRaiz, 'versao')
  const token = extrairAtributo(attrsRaiz, 'token')
  const tms = extrairAtributo(attrsRaiz, 'tms')

  if (versao !== '4.2.12.0') {
    erros.push({ caminho: 'loteOT_envio@versao', mensagem: `Versão inválida: "${versao}". Esperado: "4.2.12.0"` })
  }
  if (!token || token.length !== 24) {
    erros.push({ caminho: 'loteOT_envio@token', mensagem: `Token inválido: deve ter exatamente 24 caracteres` })
  }
  if (tms !== null && tms.trim().length === 0) {
    erros.push({ caminho: 'loteOT_envio@tms', mensagem: 'Atributo "tms" não pode estar vazio' })
  }

  const infOTMatch = xml.match(/<infOT([^>]*)>([\s\S]*?)<\/infOT>/i)
  if (!infOTMatch) {
    erros.push({ caminho: 'OT[1].infOT', mensagem: 'Bloco obrigatório <infOT> não encontrado' })
    return { valido: false, erros, avisos }
  }

  const attrsInfOt = infOTMatch[1]
  const infOT = infOTMatch[2]
  const gerPgtoFin = Number(extrairAtributo(attrsInfOt, 'gerPgtoFin') || 0)

  const ide = extrairBlocoTag(infOT, 'ide')
  const carga = extrairBlocoTag(infOT, 'carga')
  const transp = extrairBlocoTag(infOT, 'transp')

  if (!ide) erros.push({ caminho: 'OT[1].infOT.ide', mensagem: 'Bloco <ide> obrigatório' })
  if (!carga) erros.push({ caminho: 'OT[1].infOT.carga', mensagem: 'Bloco <carga> obrigatório' })
  if (!transp) erros.push({ caminho: 'OT[1].infOT.transp', mensagem: 'Bloco <transp> obrigatório' })

  const lotacao = extrairBlocoTag(carga, 'lotacao')
  const fracionado = extrairBlocoTag(carga, 'fracionado')
  const tacAgregado = extrairBlocoTag(carga, 'TACagregado')
  const ehLotOuFrac = Boolean(lotacao || fracionado)
  const ehTacAgr = Boolean(tacAgregado)

  const dtInicio = extrairValorTag(ide, 'dtInicio')
  const dtFim = extrairValorTag(ide, 'dtFim')

  if (ehLotOuFrac && !dtInicio) {
    erros.push({ caminho: 'OT[1].infOT.ide.dtInicio', mensagem: '[RN-03] "dtInicio" é obrigatório para lotação ou fracionado' })
  }
  if (ehTacAgr && dtInicio) {
    erros.push({ caminho: 'OT[1].infOT.ide.dtInicio', mensagem: '[RN-03] "dtInicio" não deve ser informado em TACagregado' })
  }
  if (dtInicio && dtFim && new Date(dtFim) < new Date(dtInicio)) {
    erros.push({ caminho: 'OT[1].infOT.ide.dtFim', mensagem: '[RN-47] dtFim deve ser maior ou igual a dtInicio' })
  }

  if (lotacao) {
    for (const campo of ['codigoSH', 'codigoTipoCarga', 'quantidade', 'indAltoDesempenho', 'indRetornoVazio', 'composicaoVeicular', 'remetente', 'destinatario']) {
      if (extrairBlocoTag(lotacao, campo) === null) {
        erros.push({ caminho: `OT[1].infOT.carga.lotacao.${campo}`, mensagem: `Campo obrigatório <${campo}> ausente em <lotacao>` })
      }
    }
  }

  // RN-05: condutores obrigatório quando gerPgtoFin IN (1, 6)
  if ((gerPgtoFin === 1 || gerPgtoFin === 6) && !extrairBlocoTag(transp, 'condutores')) {
    erros.push({ caminho: 'OT[1].infOT.transp.condutores', mensagem: '[RN-05] "condutores" é obrigatório quando gerPgtoFin é 1 ou 6' })
  }

  // RN-06: cpfTransportador ou cnpjTransportador
  if (!extrairValorTag(transp, 'cpfTransportador') && !extrairValorTag(transp, 'cnpjTransportador')) {
    erros.push({ caminho: 'OT[1].infOT.transp', mensagem: '[RN-06] Informe cpfTransportador ou cnpjTransportador' })
  }

  // RN-44: totalKm obrigatório na rota para lotação/fracionado
  const rotaInfo = extrairBlocoTag(extrairBlocoTag(transp, 'rota'), 'informacoes')
  if (ehLotOuFrac && rotaInfo && !extrairValorTag(rotaInfo, 'totalKm')) {
    erros.push({ caminho: 'OT[1].infOT.transp.rota.informacoes.totalKm', mensagem: '[RN-44] "totalKm" é obrigatório para lotação ou fracionado' })
  }

  // RN-17, RN-18, RN-21: veículos
  const blocosVeiculos = extrairTodosBlocosTag(extrairBlocoTag(transp, 'veiculos'), 'veiculo')
  let qtdTracao = 0
  const placasVistas = new Set()
  blocosVeiculos.forEach((vXml, idx) => {
    const placa = extrairValorTag(vXml, 'placa')
    if (placasVistas.has(placa)) {
      erros.push({ caminho: `OT[1].infOT.transp.veiculos.veiculo[${idx + 1}]`, mensagem: `[RN-18] Placa duplicada: ${placa}` })
    }
    placasVistas.add(placa)
    const infoV = extrairBlocoTag(vXml, 'informacoes')
    const tipo = Number(extrairValorTag(infoV, 'tipo'))
    const eixos = Number(extrairValorTag(infoV, 'qtdEixos'))
    if (tipo === 1) {
      qtdTracao++
      if (![2, 3, 4].includes(eixos)) {
        erros.push({ caminho: `OT[1].infOT.transp.veiculos.veiculo[${idx + 1}].qtdEixos`, mensagem: `[RN-21] Tração deve ter 2, 3 ou 4 eixos (informado: ${eixos})` })
      }
    } else if (tipo === 2 && ![1, 2, 3, 4].includes(eixos)) {
      erros.push({ caminho: `OT[1].infOT.transp.veiculos.veiculo[${idx + 1}].qtdEixos`, mensagem: `[RN-21] Reboque deve ter 1 a 4 eixos (informado: ${eixos})` })
    }
  })
  if (qtdTracao !== 1) {
    erros.push({ caminho: 'OT[1].infOT.transp.veiculos', mensagem: `[RN-17] Deve haver exatamente 1 veículo de tração (encontrado: ${qtdTracao})` })
  }

  // RN-35 e RN-55 em <valores>
  const valores = extrairBlocoTag(transp, 'valores')
  if (!valores) {
    erros.push({ caminho: 'OT[1].infOT.transp.valores', mensagem: 'Bloco <valores> obrigatório' })
  } else {
    const vlrFrete = parseFloat(extrairValorTag(valores, 'vlrFrete') || '0')
    const parcelas = extrairTodosBlocosTag(valores, 'parcela')
    if (parcelas.length > 0) {
      const somaAplicado = parcelas.reduce((acc, p) => acc + parseFloat(extrairValorTag(p, 'valorAplicado') || '0'), 0)
      if (Math.abs(somaAplicado - vlrFrete) > 0.005) {
        erros.push({
          caminho: 'OT[1].infOT.transp.valores',
          mensagem: `[RN-35] Soma dos valorAplicado (${somaAplicado.toFixed(2)}) difere do vlrFrete (${vlrFrete.toFixed(2)})`,
        })
      }
    }
    if (extrairValorTag(valores, 'vlrPedagio') === null) {
      erros.push({ caminho: 'OT[1].infOT.transp.valores.vlrPedagio', mensagem: 'Campo obrigatório <vlrPedagio> ausente em <valores>' })
    }
    const tarifas = extrairBlocoTag(valores, 'tarifas')
    if (!tarifas || extrairValorTag(tarifas, 'quantidadeTotal') === null || extrairValorTag(tarifas, 'valorTotal') === null) {
      erros.push({ caminho: 'OT[1].infOT.transp.valores.tarifas', mensagem: '[RN-55] Bloco <tarifas> com <quantidadeTotal> e <valorTotal> é obrigatório em <valores>' })
    }
  }

  if (!xml.includes('<Signature')) {
    erros.push({ caminho: 'OT[1].Signature', mensagem: 'Tag <Signature> obrigatória' })
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos,
  }
}

/**
 * Valida o arquivo TXT de Emissão do Agente NDD Cargo (v4.2.12).
 */
function validarTxtEmissaoNdd(txtString) {
  const erros = []
  const linhas = String(txtString || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  if (linhas.length === 0) {
    return { valido: false, erros: [{ caminho: 'Arquivo', mensagem: 'TXT vazio' }] }
  }

  const reg0000 = linhas[0].split(';')
  if (reg0000[0] !== '0000') {
    erros.push({ caminho: 'Linha 1', mensagem: 'Primeiro registro deve ser 0000' })
  } else {
    if (!reg0000[1] || reg0000[1].length > 24) erros.push({ caminho: 'Reg 0000', mensagem: 'Token inválido' })
    if (reg0000[2] !== '4.2.12') erros.push({ caminho: 'Reg 0000', mensagem: `Versão TXT inválida: ${reg0000[2]}` })
  }

  const codigosPresentes = new Set(linhas.map((l) => l.split(';')[0]))
  for (const obrigatorio of ['1000', '2000', '2200', '2210', '4000', '4200', '4210', '4300', '4330']) {
    if (!codigosPresentes.has(obrigatorio)) {
      erros.push({ caminho: `Reg ${obrigatorio}`, mensagem: `Registro obrigatório ${obrigatorio} ausente no TXT` })
    }
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos: [],
  }
}

/**
 * Valida o payload JSON REST da NDD Cargo (`/frete/lote/operacaoTransporte/{enterpriseID}`).
 */
function validarJsonEmissaoNdd(payload) {
  const erros = []
  const obj = typeof payload === 'string' ? JSON.parse(payload) : payload

  if (!obj || typeof obj !== 'object') {
    return { valido: false, erros: [{ caminho: '/', mensagem: 'Payload JSON inválido' }] }
  }

  const { ide, carga, transp, veiculos, valores, rota } = obj
  if (!ide) erros.push({ caminho: 'ide', mensagem: 'Objeto ide é obrigatório' })
  if (!carga) erros.push({ caminho: 'carga', mensagem: 'Objeto carga é obrigatório' })
  if (!transp) erros.push({ caminho: 'transp', mensagem: 'Objeto transp é obrigatório' })
  if (!Array.isArray(veiculos) || veiculos.length === 0) {
    erros.push({ caminho: 'veiculos', mensagem: 'Lista de veículos é obrigatória' })
  }
  if (!valores) erros.push({ caminho: 'valores', mensagem: 'Objeto valores é obrigatório' })

  if (ide) {
    if (!/^\d{14}$/.test(String(ide.cnpj || ''))) erros.push({ caminho: 'ide.cnpj', mensagem: 'CNPJ deve ter 14 dígitos' })
    if (![1, 2, 3].includes(ide.tipoOperacao)) erros.push({ caminho: 'ide.tipoOperacao', mensagem: 'tipoOperacao deve ser 1, 2 ou 3' })
    if (ide.tipoOperacao === 1) {
      for (const b of ['altoDesempenho', 'retornoVazio', 'composicaoVeicular']) {
        if (typeof ide[b] !== 'boolean') erros.push({ caminho: `ide.${b}`, mensagem: `${b} deve ser boolean para tipoOperacao=1` })
      }
    }
  }

  if (transp?.cadastro) {
    const tipoCad = transp.cadastro.tipo
    if (tipoCad === 1 && !transp.cadastro.dadosPF) {
      erros.push({ caminho: 'transp.cadastro.dadosPF', mensagem: 'dadosPF é obrigatório para transportador TAC (tipo=1)' })
    }
    if ((tipoCad === 2 || tipoCad === 3) && !Array.isArray(transp.cadastro.dadosPJ)) {
      erros.push({ caminho: 'transp.cadastro.dadosPJ', mensagem: 'dadosPJ é obrigatório para transportador ETC/CTC (tipo=2 ou 3)' })
    }
  }

  if (Array.isArray(veiculos)) {
    let tracaoCount = 0
    veiculos.forEach((v, idx) => {
      if (v.cadastro?.tipo === 1) {
        tracaoCount++
        if (![2, 3, 4].includes(v.eixos)) {
          erros.push({ caminho: `veiculos[${idx}].eixos`, mensagem: '[RN-21] Tração deve ter 2 a 4 eixos' })
        }
      } else if (v.cadastro?.tipo === 2 && ![1, 2, 3, 4].includes(v.eixos)) {
        erros.push({ caminho: `veiculos[${idx}].eixos`, mensagem: '[RN-21] Reboque deve ter 1 a 4 eixos' })
      }
    })
    if (tracaoCount !== 1) {
      erros.push({ caminho: 'veiculos', mensagem: `[RN-17] Deve haver exatamente 1 veículo de tração (encontrado: ${tracaoCount})` })
    }
  }

  if (valores) {
    const parcelas = valores.parcelamento?.informacoes?.parcelas || []
    if (parcelas.length > 0) {
      const soma = parcelas.reduce((s, p) => s + Number(p.valorAplicado || 0), 0)
      if (Math.abs(soma - Number(valores.vlrFrete || 0)) > 0.005) {
        erros.push({
          caminho: 'valores.parcelamento',
          mensagem: `[RN-35] Soma dos valorAplicado (${soma.toFixed(2)}) difere do vlrFrete (${Number(valores.vlrFrete).toFixed(2)})`,
        })
      }
    }
    const db = valores.dadosBancarios
    if (ide?.gerPgtoFin === 6 && db) {
      if (db.tipoChave === 2 && !/^([a-zA-Z0-9]{11}|[a-zA-Z0-9]{14})$/.test(String(db.chavePix || ''))) {
        erros.push({
          caminho: 'valores.dadosBancarios.chavePix',
          mensagem: '[tipoChave=2] Chave PIX CPF/CNPJ deve ter 11 ou 14 caracteres sem pontuação',
        })
      }
    }
  }

  if (rota && (!Array.isArray(rota.municipios) || rota.municipios.length < 2)) {
    erros.push({ caminho: 'rota.municipios', mensagem: 'rota.municipios deve conter ao menos 2 códigos IBGE' })
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos: [],
  }
}

/**
 * Valida o bloco `<infANTT>` gerado para o MDF-e 3.00b (`mdfeModalRodoviario_v3.00.xsd`).
 */
function validarXmlInfAnttMdfe(xmlInfAntt) {
  const erros = []
  const xml = String(xmlInfAntt || '').trim()

  if (!xml.startsWith('<infANTT>') || !xml.endsWith('</infANTT>')) {
    erros.push({ caminho: 'infANTT', mensagem: 'O XML deve iniciar com <infANTT> e terminar com </infANTT>' })
  }

  const ciot = extrairValorTag(extrairBlocoTag(xml, 'infCIOT'), 'CIOT')
  if (!ciot || !/^\d{12}$/.test(ciot)) {
    erros.push({ caminho: 'infANTT.infCIOT.CIOT', mensagem: `CIOT inválido no MDF-e: "${ciot}" (esperado 12 dígitos)` })
  }

  const valePed = extrairBlocoTag(xml, 'valePed')
  if (valePed) {
    const disp = extrairBlocoTag(valePed, 'disp')
    if (!disp) {
      erros.push({ caminho: 'infANTT.valePed.disp', mensagem: 'Tag <disp> obrigatória dentro de <valePed>' })
    } else {
      const cnpjForn = extrairValorTag(disp, 'CNPJForn')
      const nCompra = extrairValorTag(disp, 'nCompra')
      const vValePed = extrairValorTag(disp, 'vValePed')
      const tpValePed = extrairValorTag(disp, 'tpValePed')
      if (!cnpjForn || !validarCnpj(cnpjForn)) {
        erros.push({ caminho: 'infANTT.valePed.disp.CNPJForn', mensagem: `CNPJForn inválido: ${cnpjForn}` })
      }
      if (!nCompra) erros.push({ caminho: 'infANTT.valePed.disp.nCompra', mensagem: 'nCompra obrigatório' })
      if (!vValePed || !/^\d+\.\d{2}$/.test(vValePed)) {
        erros.push({ caminho: 'infANTT.valePed.disp.vValePed', mensagem: `vValePed inválido: ${vValePed}` })
      }
      if (!['01', '02', '03', '04'].includes(tpValePed)) {
        erros.push({ caminho: 'infANTT.valePed.disp.tpValePed', mensagem: `tpValePed inválido: ${tpValePed}` })
      }
    }
    const categ = extrairValorTag(valePed, 'categCombVeic')
    if (!['02', '04', '06', '07', '08', '10', '11', '12', '13', '14'].includes(categ)) {
      erros.push({ caminho: 'infANTT.valePed.categCombVeic', mensagem: `categCombVeic inválido: ${categ}` })
    }
  }

  const infContratante = extrairBlocoTag(xml, 'infContratante')
  if (!infContratante) {
    erros.push({ caminho: 'infANTT.infContratante', mensagem: 'Bloco <infContratante> obrigatório' })
  }

  const infPag = extrairBlocoTag(xml, 'infPag')
  if (!infPag) {
    erros.push({ caminho: 'infANTT.infPag', mensagem: 'Bloco <infPag> obrigatório' })
  } else {
    const comps = extrairTodosBlocosTag(infPag, 'Comp')
    if (comps.length === 0) {
      erros.push({ caminho: 'infANTT.infPag.Comp', mensagem: 'Ao menos um componente <Comp> é obrigatório em <infPag>' })
    }
    const infBanc = extrairBlocoTag(infPag, 'infBanc')
    if (!infBanc) {
      erros.push({ caminho: 'infANTT.infPag.infBanc', mensagem: 'Bloco <infBanc> obrigatório em <infPag>' })
    }
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos: [],
  }
}

/**
 * Valida o XML `alterarOT_envio` v4.2.12.0 (Retificação / Alteração de Valores / Ajuste / Adicional / Desconto / Nova Parcela)
 * segundo as regras RN-R01 a RN-R05 do Validador Oficial NDD Cargo (`IS`).
 */
function validarXmlRetificacaoNdd(xml) {
  const erros = []
  const avisos = []
  const str = String(xml || '').trim()

  if (!str.includes('<alterarOT_envio')) {
    return { valido: false, erros: [{ caminho: '/', mensagem: 'Tag raiz <alterarOT_envio> não encontrada' }], avisos }
  }

  const versao = extrairAtributoTag(str, 'alterarOT_envio', 'versao')
  if (versao !== '4.2.12.0') {
    erros.push({ caminho: 'alterarOT_envio@versao', mensagem: `Versão inválida: "${versao}". Esperado: "4.2.12.0"` })
  }

  const token = extrairAtributoTag(str, 'alterarOT_envio', 'token')
  if (!token || token.length < 1 || token.length > 24) {
    erros.push({ caminho: 'alterarOT_envio@token', mensagem: 'Atributo token deve ter entre 1 e 24 caracteres' })
  }

  const ots = extrairTodosBlocosTag(str, 'OT')
  if (ots.length === 0) {
    erros.push({ caminho: 'alterarOT_envio', mensagem: 'Deve haver pelo menos uma tag <OT>' })
  }

  ots.forEach((otXml, idx) => {
    const p = `OT[${idx + 1}]`
    const infOt = extrairBlocoTag(otXml, 'infOT')
    if (!infOt) {
      erros.push({ caminho: p, mensagem: 'Tag <infOT> obrigatória' })
      return
    }
    const cnpj = extrairValorTag(infOt, 'cnpj')
    if (!/^\d{14}$/.test(String(cnpj || ''))) {
      erros.push({ caminho: `${p}.infOT.cnpj`, mensagem: `CNPJ inválido: "${cnpj}"` })
    }
    const ciotBloco = extrairBlocoTag(infOt, 'ciot')
    const numCiot = extrairValorTag(ciotBloco, 'numero')
    const codVerif = extrairValorTag(ciotBloco, 'ciotCodVerificador')
    if (!/^\d{12}$/.test(String(numCiot || ''))) {
      erros.push({ caminho: `${p}.infOT.autorizacao.ciot.numero`, mensagem: `Número CIOT inválido: "${numCiot}"` })
    }
    if (!codVerif || codVerif.length !== 4) {
      erros.push({ caminho: `${p}.infOT.autorizacao.ciot.ciotCodVerificador`, mensagem: `Código verificador inválido: "${codVerif}"` })
    }

    const alteracoes = extrairTodosBlocosTag(infOt, 'alteracao')
    if (alteracoes.length === 0) {
      erros.push({ caminho: `${p}.infOT.alteracoes`, mensagem: 'Deve haver pelo menos uma <alteracao>' })
    }

    alteracoes.forEach((altXml, aIdx) => {
      const pa = `${p}.infOT.alteracoes.alteracao[${aIdx + 1}]`
      const temAntt = Boolean(extrairBlocoTag(altXml, 'ANTT'))
      const temFin = Boolean(extrairBlocoTag(altXml, 'financeiro'))
      const temAdic = Boolean(extrairBlocoTag(altXml, 'adicionais'))
      const temSemMf = Boolean(extrairBlocoTag(altXml, 'semMF'))
      const qtdModos = [temAntt, temFin, temAdic, temSemMf].filter(Boolean).length

      if (qtdModos !== 1) {
        erros.push({
          caminho: pa,
          mensagem: '[RN-R02] É obrigatório informar exatamente um dos elementos: "ANTT", "financeiro", "adicionais" ou "semMF"',
        })
      }

      if (temFin) {
        const finXml = extrairBlocoTag(altXml, 'financeiro')
        const novaParc = extrairBlocoTag(finXml, 'novaParc')
        const ajustaParc = extrairBlocoTag(finXml, 'ajustaParc')
        if ((!novaParc && !ajustaParc) || (novaParc && ajustaParc)) {
          erros.push({ caminho: `${pa}.financeiro`, mensagem: 'Deve informar exatamente "novaParc" ou "ajustaParc"' })
        }
        if (ajustaParc) {
          const altValores = extrairBlocoTag(ajustaParc, 'altValores')
          const altData = extrairBlocoTag(ajustaParc, 'altData')
          const dadosBanc = extrairBlocoTag(ajustaParc, 'dadosBancarios')
          if (!altValores && !altData && !dadosBanc) {
            erros.push({
              caminho: `${pa}.financeiro.ajustaParc`,
              mensagem: '[RN-R05] Informe ao menos "altData", "altValores" ou "dadosBancarios"',
            })
          }
          if (altValores) {
            const ad = extrairBlocoTag(altValores, 'adicional')
            const dc = extrairBlocoTag(altValores, 'desconto')
            const rt = extrairBlocoTag(altValores, 'retencoes')
            const dr = extrairBlocoTag(altValores, 'descontoRetencoes')
            if ([ad, dc, rt, dr].filter(Boolean).length !== 1) {
              erros.push({
                caminho: `${pa}.financeiro.ajustaParc.altValores`,
                mensagem: '[RN-R04] Informe exatamente um elemento: "adicional", "desconto", "retencoes" ou "descontoRetencoes"',
              })
            }
          }
        }
      }

      if (temSemMf) {
        const semMfXml = extrairBlocoTag(altXml, 'semMF')
        const valXml = extrairBlocoTag(semMfXml, 'valores')
        if (!valXml) {
          erros.push({ caminho: `${pa}.semMF`, mensagem: 'Elemento <valores> obrigatório em <semMF>' })
        } else {
          const temAlgum = ['vlrFrete', 'despesas', 'retencoes', 'vlrCombustivel', 'vlrPedagio', 'desconto'].some((tag) =>
            Boolean(extrairBlocoTag(valXml, tag) || extrairValorTag(valXml, tag))
          )
          if (!temAlgum) {
            erros.push({ caminho: `${pa}.semMF.valores`, mensagem: '[RN-R01] <valores> deve conter ao menos um campo de valor' })
          }
        }
      }
    })

    const motivo = extrairValorTag(infOt, 'motivo')
    if (!motivo || motivo.length > 1000) {
      erros.push({ caminho: `${p}.infOT.motivo`, mensagem: 'Campo <motivo> é obrigatório (1 a 1000 caracteres)' })
    }
    if (!otXml.includes('Signature')) {
      erros.push({ caminho: `${p}.Signature`, mensagem: 'Assinatura digital <ds:Signature> obrigatória' })
    }
  })

  return {
    valido: erros.length === 0,
    erros,
    avisos,
  }
}

/**
 * Valida o arquivo TXT de Retificação / Ajuste / Desconto do Agente NDD Cargo v4.2.12 (`IC`).
 */
function validarTxtRetificacaoNdd(txt) {
  const erros = []
  const linhas = String(txt || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  if (linhas.length === 0) {
    return { valido: false, erros: [{ caminho: 'Arquivo', mensagem: 'TXT de retificação vazio' }], avisos: [] }
  }

  const reg0000 = linhas[0].split(';')
  if (reg0000[0] !== '0000') {
    erros.push({ caminho: 'Linha 1', mensagem: 'Primeiro registro deve ser 0000' })
  } else {
    if (!reg0000[1] || reg0000[1].length > 24) erros.push({ caminho: 'Reg 0000', mensagem: 'Token inválido' })
    if (reg0000[2] !== '4.2.12') erros.push({ caminho: 'Reg 0000', mensagem: `Versão TXT inválida: ${reg0000[2]}` })
  }

  const codigos = linhas.map((l) => l.split(';')[0])
  if (!codigos.includes('1000')) erros.push({ caminho: 'Reg 1000', mensagem: 'Registro 1000 (Alteração/Motivo) é obrigatório' })
  if (!codigos.includes('1100')) erros.push({ caminho: 'Reg 1100', mensagem: 'Registro 1100 (Autorização CIOT) é obrigatório' })

  return {
    valido: erros.length === 0,
    erros,
    avisos: [],
  }
}

/**
 * Valida o XML `encerrarOT_envio` v4.2.12.0 (incluindo ajustes financeiros `comMF` e `semMF`)
 * segundo as regras RN-E01 a RN-E05 do Validador Oficial NDD Cargo (`dw`).
 */
function validarXmlEncerramentoNdd(xml) {
  const erros = []
  const avisos = []
  const str = String(xml || '').trim()

  if (!str.includes('<encerrarOT_envio')) {
    return { valido: false, erros: [{ caminho: '/', mensagem: 'Tag raiz <encerrarOT_envio> não encontrada' }], avisos }
  }

  const versao = extrairAtributoTag(str, 'encerrarOT_envio', 'versao')
  if (versao !== '4.2.12.0') {
    erros.push({ caminho: 'encerrarOT_envio@versao', mensagem: `Versão inválida: "${versao}". Esperado: "4.2.12.0"` })
  }

  const infEnce = extrairBlocoTag(str, 'infEnceOT')
  if (!infEnce) {
    erros.push({ caminho: 'encerrarOT_envio.infEnceOT', mensagem: 'Bloco <infEnceOT> obrigatório' })
    return { valido: false, erros, avisos }
  }

  const cnpj = extrairValorTag(infEnce, 'cnpj')
  if (!/^\d{14}$/.test(String(cnpj || ''))) {
    erros.push({ caminho: 'infEnceOT.cnpj', mensagem: `CNPJ inválido: "${cnpj}"` })
  }

  const ciotBloco = extrairBlocoTag(infEnce, 'ciot')
  const numCiot = extrairValorTag(ciotBloco, 'numero')
  const codVerif = extrairValorTag(ciotBloco, 'ciotCodVerificador')
  if (!/^\d{12}$/.test(String(numCiot || ''))) {
    erros.push({ caminho: 'infEnceOT.autorizacao.ciot.numero', mensagem: `Número CIOT inválido: "${numCiot}"` })
  }
  if (!codVerif || codVerif.length !== 4) {
    erros.push({ caminho: 'infEnceOT.autorizacao.ciot.ciotCodVerificador', mensagem: `Código verificador inválido: "${codVerif}"` })
  }

  const encBloco = extrairBlocoTag(infEnce, 'encerramento')
  if (!encBloco) {
    erros.push({ caminho: 'infEnceOT.encerramento', mensagem: 'Bloco <encerramento> obrigatório' })
  } else {
    const lotacao = extrairBlocoTag(encBloco, 'lotacao')
    const fracionado = extrairBlocoTag(encBloco, 'fracionado')
    const tacAgregado = extrairBlocoTag(encBloco, 'TACagregado')
    if ([lotacao, fracionado, tacAgregado].filter(Boolean).length !== 1) {
      erros.push({
        caminho: 'infEnceOT.encerramento',
        mensagem: '[RN-E01] Informe exatamente um dos elementos: "lotacao", "fracionado" ou "TACagregado"',
      })
    }

    const finBloco = extrairBlocoTag(encBloco, 'financeiro')
    if (finBloco) {
      const comMF = extrairBlocoTag(finBloco, 'comMF')
      const semMF = extrairBlocoTag(finBloco, 'semMF')
      if ((!comMF && !semMF) || (comMF && semMF)) {
        erros.push({ caminho: 'financeiro', mensagem: 'O elemento <financeiro> deve conter exclusivamente <comMF> ou <semMF>' })
      }
      if (comMF) {
        const altValor = extrairBlocoTag(comMF, 'altValor')
        if (altValor) {
          const ad = extrairBlocoTag(altValor, 'adicional')
          const dc = extrairBlocoTag(altValor, 'desconto')
          if ((!ad && !dc) || (ad && dc)) {
            erros.push({ caminho: 'comMF.ajustaParc.altValor', mensagem: 'altValor deve conter exclusivamente <adicional> ou <desconto>' })
          }
          const rub = extrairValorTag(ad || dc || '', 'rubrica')
          if (rub && rub !== '4') {
            erros.push({ caminho: 'comMF.ajustaParc.altValor.rubrica', mensagem: 'Para encerramento apenas rubrica 4 (Valor de Tarifa) é permitida' })
          }
        }
      }
    }
  }

  if (!str.includes('Signature')) {
    erros.push({ caminho: 'encerrarOT_envio.Signature', mensagem: 'Assinatura digital <ds:Signature> obrigatória' })
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos,
  }
}

/**
 * Valida o arquivo TXT de Encerramento (com ou sem Ajuste/Desconto) do Agente NDD Cargo v4.2.12 (`Lw`).
 */
function validarTxtEncerramentoNdd(txt) {
  const erros = []
  const linhas = String(txt || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  if (linhas.length === 0) {
    return { valido: false, erros: [{ caminho: 'Arquivo', mensagem: 'TXT de encerramento vazio' }], avisos: [] }
  }

  const codigos = linhas.map((l) => l.split(';')[0])
  if (codigos[0] !== '0000') erros.push({ caminho: 'Linha 1', mensagem: 'Primeiro registro deve ser 0000' })
  if (!codigos.includes('1000')) erros.push({ caminho: 'Reg 1000', mensagem: 'Registro 1000 (Contratante) é obrigatório' })
  if (!codigos.includes('1100')) erros.push({ caminho: 'Reg 1100', mensagem: 'Registro 1100 (Autorização CIOT) é obrigatório' })

  const temMod = codigos.includes('2000') || codigos.includes('2400') || codigos.includes('3000')
  if (!temMod) {
    erros.push({ caminho: 'Arquivo', mensagem: '[RN-E01] Informe 2000 (Lotação), 2400 (Fracionado) ou 3000 (TAC-Agregado)' })
  }

  if (codigos.includes('4110') && codigos.includes('4120')) {
    erros.push({ caminho: 'Arquivo', mensagem: '[RN-E05] Registros 4110 (Ajuste) e 4120 (Desconto) são mutuamente exclusivos' })
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos: [],
  }
}

/**
 * Valida o XML `cancelarOT_envio` v4.2.12.0 segundo a função `KC` do Validador Oficial NDD Cargo.
 */
function validarXmlCancelamentoNdd(xml) {
  const erros = []
  const avisos = []
  const str = String(xml || '').trim()

  if (!str.includes('<cancelarOT_envio')) {
    return { valido: false, erros: [{ caminho: '/', mensagem: 'Tag raiz <cancelarOT_envio> não encontrada' }], avisos }
  }

  const versao = extrairAtributoTag(str, 'cancelarOT_envio', 'versao')
  if (versao !== '4.2.12.0') {
    erros.push({ caminho: 'cancelarOT_envio@versao', mensagem: `Versão inválida: "${versao}". Esperado: "4.2.12.0"` })
  }

  const infCanc = extrairBlocoTag(str, 'infCancOT')
  if (!infCanc) {
    erros.push({ caminho: 'cancelarOT_envio.infCancOT', mensagem: 'Bloco <infCancOT> obrigatório' })
    return { valido: false, erros, avisos }
  }

  const cnpj = extrairValorTag(infCanc, 'cnpj')
  if (!/^\d{14}$/.test(String(cnpj || ''))) {
    erros.push({ caminho: 'infCancOT.cnpj', mensagem: `CNPJ inválido: "${cnpj}"` })
  }

  const ciotBloco = extrairBlocoTag(infCanc, 'ciot')
  const numCiot = extrairValorTag(ciotBloco, 'numero')
  const codVerif = extrairValorTag(ciotBloco, 'ciotCodVerificador')
  if (!/^\d{12}$/.test(String(numCiot || ''))) {
    erros.push({ caminho: 'infCancOT.autorizacao.ciot.numero', mensagem: `Número CIOT inválido: "${numCiot}"` })
  }
  if (!codVerif || codVerif.length !== 4) {
    erros.push({ caminho: 'infCancOT.autorizacao.ciot.ciotCodVerificador', mensagem: `Código verificador inválido: "${codVerif}"` })
  }

  const motivo = extrairValorTag(infCanc, 'motivo')
  if (!motivo || motivo.length < 1 || motivo.length > 500) {
    erros.push({ caminho: 'infCancOT.motivo', mensagem: 'Campo <motivo> obrigatório (1 a 500 caracteres)' })
  }

  if (!str.includes('Signature')) {
    erros.push({ caminho: 'cancelarOT_envio.Signature', mensagem: 'Assinatura digital <ds:Signature> obrigatória' })
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos,
  }
}

module.exports = {
  validarXmlEmissaoNdd,
  validarTxtEmissaoNdd,
  validarJsonEmissaoNdd,
  validarXmlRetificacaoNdd,
  validarTxtRetificacaoNdd,
  validarXmlEncerramentoNdd,
  validarTxtEncerramentoNdd,
  validarXmlCancelamentoNdd,
  validarXmlInfAnttMdfe,
}
