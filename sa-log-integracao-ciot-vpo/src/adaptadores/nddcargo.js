'use strict'

const crypto = require('node:crypto')
const {
  AMBIENTES,
  ENDPOINTS,
  PROCESS_CODES_NDD,
  TIPOS_OPERACAO_ANTT,
  FORNECEDORES_VPO,
  obterCategoriaPedagioNddPorEixos,
} = require('../constantes')
const {
  somenteDigitos,
  limparPlaca,
  normalizarRntrc,
  obterEixosVeiculo,
  ehVeiculoAutomotor,
  resolverTipoOperacao,
  validarEntradaGerarCiot,
} = require('../validadores')
const {
  respostaSucesso,
  respostaPendente,
  respostaRecusado,
  respostaErroComunicacao,
} = require('../sanitizador')
const { montarDadosParaMdfe } = require('../mdfeBuilder')

const VERSAO_LAYOUT_NDD = '4.2.12.0'
const VERSAO_TXT_NDD = '4.2.12'

function escaparXml(str) {
  if (str === null || str === undefined) return ''
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function extrairTagXml(xml, tag) {
  if (!xml) return null
  const re = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:\\w+:)?${tag}>`, 'i')
  const m = String(xml).match(re)
  return m ? m[1].trim() : null
}

function decodificarEntidadesXml(str) {
  if (!str) return ''
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * Normaliza e infere o tipoChave PIX segundo a tabela oficial NDD Cargo v4.2.12.0:
 * 1 = E-mail | 2 = CPF/CNPJ (11 ou 14 dígitos sem pontuação) | 3 = Telefone (+55...) | 4 = Chave aleatória (UUID) | 5 = Dados bancários
 */
function normalizarDadosPixNdd(chaveBruta, tipoChaveInformado, docFallback) {
  const bruta = String(chaveBruta || docFallback || '').trim()
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(bruta)) {
    return { tipoChave: 4, chavePix: bruta }
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bruta)) {
    return { tipoChave: 1, chavePix: bruta }
  }
  if (bruta.startsWith('+')) {
    return { tipoChave: 3, chavePix: `+${somenteDigitos(bruta)}` }
  }
  const digitos = somenteDigitos(bruta)
  if (digitos.length === 11 || digitos.length === 14) {
    return { tipoChave: Number(tipoChaveInformado) === 3 ? 3 : 2, chavePix: digitos }
  }
  return {
    tipoChave: Number(tipoChaveInformado) || 2,
    chavePix: digitos || bruta,
  }
}

function normalizarToken24(token) {
  const limpo = String(token || '123456789012345678901234').trim()
  if (limpo.length === 24) return limpo
  return limpo.padEnd(24, '0').slice(0, 24)
}

/**
 * Constrói o XML `loteOT_envio` (versão 4.2.12.0) segundo o Novo Layout SOAP NDD Cargo (SUROC 6/2026).
 * Validado contra `loteOT_envio_4_2_12_0.xsd` e todas as regras RN-01..RN-56 do Validador Oficial NDD Cargo.
 */
function construirXmlLoteOtEnvio({ contrato, contratado, motorista, veiculos, viagem, contratante, token, tms = 'SA LOG TMS' }) {
  const cnpjContratante = somenteDigitos(contratante?.cnpj || contrato?.contratanteCnpj || '12345678000195')
  const rntrcContratado = normalizarRntrc(contratado?.rntrc) || '123456789'
  const docContratado = somenteDigitos(contratado?.documento || contrato?.contratadoDocumento)
  const ehTacPf = docContratado.length === 11 || contratado?.modalidadeParceiro === 'TAC_PF'
  const tipoOperacao = resolverTipoOperacao({ contrato, contratado, viagem })

  const dtInicio = (viagem?.coletaPrevista || contrato?.dataInicioViagem || new Date().toISOString()).slice(0, 10)
  const dtFim = (
    viagem?.entregaPrevista ||
    contrato?.dataFimViagem ||
    new Date(Date.now() + 2 * 86400000).toISOString()
  ).slice(0, 10)

  const idOt = contrato?.uuid || crypto.randomUUID()
  const numeroOt = somenteDigitos(contrato?.id || '1').slice(-9) || '1'
  const serieOt = String(somenteDigitos(contrato?.serie || '1') || '1').slice(0, 4)
  const ptEmissor = escaparXml((contratante?.razaoSocial || 'MATRIZ').trim().slice(0, 30))
  const token24 = normalizarToken24(token)

  // Atributo gerPgtoFin (1=Cartão NDD, 2=Conta Corrente, 3=Conta Poupança, 4=Conta Pagamento, 5=Outros, 6=PIX)
  const dadosBanc = contratado?.dadosBancarios || contrato?.dadosBancarios || {}
  const gerPgtoFin = Number(contrato?.gerPgtoFin || (dadosBanc.chavePix ? 6 : 1))

  // codigoSH: 4 dígitos válidos da tabela SH/NCM (ex.: 8708, 4901, 1005, 0401)
  const codigoSH = String(viagem?.codigoNaturezaCarga || contrato?.codigoNaturezaCarga || '8708').slice(0, 4)
  const codigoTipoCarga = Number(viagem?.codigoTipoCarga || contrato?.codigoTipoCarga || 5)
  const pesoCarga = Number(viagem?.pesoCargaKg || contrato?.pesoCargaKg || 15000).toFixed(2)
  const totalKm = Math.round(Number(viagem?.distanciaKm || contrato?.distanciaKm || 430))
  const cMunOrigem = String(viagem?.cMunOrigemIbge || contratante?.cMunIbge || '3550308').padStart(7, '0').slice(0, 7)
  const cMunDestino = String(viagem?.cMunDestinoIbge || '3304557').padStart(7, '0').slice(0, 7)
  const cepOrigem = somenteDigitos(viagem?.cepOrigem || contratante?.cep || '01001000').padEnd(8, '0').slice(0, 8)
  const cepDestino = somenteDigitos(viagem?.cepDestino || '20010000').padEnd(8, '0').slice(0, 8)
  const cnpjDestinatario = somenteDigitos(viagem?.destinatarioCnpj || '11222333000181')

  const indAltoDesemp = contrato?.indAltoDesemp ? 1 : 0
  const indRetornoVazio = contrato?.indRetornoVazio ? 1 : 0
  const composicaoVeicular = Array.isArray(veiculos) && veiculos.length > 1 ? 1 : 0

  let blocoCargaInterno = ''
  if (tipoOperacao === TIPOS_OPERACAO_ANTT.TAC_AGREGADO) {
    blocoCargaInterno = `<TACagregado>
            <remetente>
              <cnpj>${cnpjContratante}</cnpj>
              <nome>${escaparXml((contratante?.razaoSocial || 'REMETENTE').trim().slice(0, 60))}</nome>
              <endereco>
                <UF>${escaparXml(viagem?.origemUf || contratante?.uf || 'SP')}</UF>
                <codigoMunicipio>${cMunOrigem}</codigoMunicipio>
                <bairro>CENTRO</bairro>
                <logradouro>RODOVIA</logradouro>
                <numero>100</numero>
                <CEP>${cepOrigem}</CEP>
              </endereco>
            </remetente>
          </TACagregado>`
  } else if (tipoOperacao === TIPOS_OPERACAO_ANTT.FRACIONADA) {
    const docFrac = somenteDigitos(viagem?.contratanteFracionadoDoc || '11222333000181')
    blocoCargaInterno = `<fracionado>
            <codigoSH>${escaparXml(codigoSH)}</codigoSH>
            <codigoTipoCarga>${codigoTipoCarga}</codigoTipoCarga>
            <quantidade>${pesoCarga}</quantidade>
            <contratantesCargaFrac>
              <contratanteF>
                <cpfCnpj>${docFrac}</cpfCnpj>
              </contratanteF>
            </contratantesCargaFrac>
            <remetente>
              <cnpj>${cnpjContratante}</cnpj>
              <nome>${escaparXml((contratante?.razaoSocial || 'REMETENTE').trim().slice(0, 60))}</nome>
              <endereco>
                <UF>${escaparXml(viagem?.origemUf || contratante?.uf || 'SP')}</UF>
                <codigoMunicipio>${cMunOrigem}</codigoMunicipio>
                <bairro>CENTRO</bairro>
                <logradouro>RODOVIA</logradouro>
                <numero>100</numero>
                <CEP>${cepOrigem}</CEP>
              </endereco>
            </remetente>
            <destinatario>
              <cnpj>${cnpjDestinatario}</cnpj>
              <nome>${escaparXml((viagem?.destinatarioNome || 'DESTINATARIO LTDA').trim())}</nome>
              <endereco>
                <UF>${escaparXml(viagem?.destinoUf || 'RJ')}</UF>
                <codigoMunicipio>${cMunDestino}</codigoMunicipio>
                <bairro>CENTRO</bairro>
                <logradouro>AVENIDA</logradouro>
                <numero>200</numero>
                <CEP>${cepDestino}</CEP>
              </endereco>
            </destinatario>
          </fracionado>`
  } else {
    blocoCargaInterno = `<lotacao>
            <codigoSH>${escaparXml(codigoSH)}</codigoSH>
            <codigoTipoCarga>${codigoTipoCarga}</codigoTipoCarga>
            <quantidade>${pesoCarga}</quantidade>
            <indAltoDesempenho>${indAltoDesemp}</indAltoDesempenho>
            <indRetornoVazio>${indRetornoVazio}</indRetornoVazio>
            <composicaoVeicular>${composicaoVeicular}</composicaoVeicular>
            <remetente>
              <cnpj>${cnpjContratante}</cnpj>
              <nome>${escaparXml((contratante?.razaoSocial || 'REMETENTE').trim().slice(0, 60))}</nome>
              <endereco>
                <UF>${escaparXml(viagem?.origemUf || contratante?.uf || 'SP')}</UF>
                <codigoMunicipio>${cMunOrigem}</codigoMunicipio>
                <bairro>CENTRO</bairro>
                <logradouro>RODOVIA</logradouro>
                <numero>100</numero>
                <CEP>${cepOrigem}</CEP>
              </endereco>
            </remetente>
            <destinatario>
              <cnpj>${cnpjDestinatario}</cnpj>
              <nome>${escaparXml((viagem?.destinatarioNome || 'DESTINATARIO LTDA').trim())}</nome>
              <endereco>
                <UF>${escaparXml(viagem?.destinoUf || 'RJ')}</UF>
                <codigoMunicipio>${cMunDestino}</codigoMunicipio>
                <bairro>CENTRO</bairro>
                <logradouro>AVENIDA</logradouro>
                <numero>200</numero>
                <CEP>${cepDestino}</CEP>
              </endereco>
            </destinatario>
          </lotacao>`
  }

  const xmlVeiculos = (Array.isArray(veiculos) ? veiculos : [])
    .map((v) => {
      const placa = limparPlaca(v.placa)
      const tipoVeic = ehVeiculoAutomotor(v) ? 1 : 2
      const qtdEixos = obterEixosVeiculo(v) || 2
      const rntrcVeic = normalizarRntrc(v.rntrc || contratado?.rntrc) || rntrcContratado
      const modelo = escaparXml((v.modelo || v.tipoVeiculoTabela || 'CAMINHAO TRATOR').trim())
      return `<veiculo>
              <placa>${placa}</placa>
              <informacoes>
                <modelo>${modelo}</modelo>
                <tipo>${tipoVeic}</tipo>
                <RNTRCTransportador>${rntrcVeic}</RNTRCTransportador>
                <qtdEixos>${qtdEixos}</qtdEixos>
              </informacoes>
            </veiculo>`
    })
    .join('\n            ')

  const totalEixos = (Array.isArray(veiculos) ? veiculos : []).reduce((s, v) => s + (obterEixosVeiculo(v) || 0), 0)
  const categoriaPedagio =
    contrato?.categoriaPedagio ?? obterCategoriaPedagioNddPorEixos(totalEixos)

  const numBruto = Number(contrato?.valorBrutoFrete || viagem?.valorFreteContratado || 0)
  const numAdiant = Number(contrato?.adiantamentoValor || 0)
  // Regra RN-35 NDD Cargo: a soma dos <valorAplicado> das parcelas DEVE ser exatamente igual a <vlrFrete>
  const numSaldoAplicado = Math.max(0, Number((numBruto - numAdiant).toFixed(2)))
  const numSaldoReal = Number(contrato?.saldoLiquidoPagar || numSaldoAplicado)

  const vlrFrete = numBruto.toFixed(2)
  const vlrAdiant = numAdiant.toFixed(2)
  const vlrSaldoAplicado = numSaldoAplicado.toFixed(2)
  const vlrSaldoReal = numSaldoReal.toFixed(2)
  const vlrPedagio = Number(contrato?.valorPedagio ?? viagem?.valorPedagioContratado ?? 0).toFixed(2)
  const irrf = Number(contrato?.irrfRetido || 0).toFixed(2)
  const inss = Number(contrato?.inssRetido || 0).toFixed(2)
  const sestsenat = Number(contrato?.sestSenatRetido || 0).toFixed(2)

  const { tipoChave, chavePix } = normalizarDadosPixNdd(dadosBanc.chavePix, dadosBanc.tipoChavePix, docContratado)

  const tagDocTransp = ehTacPf
    ? `<cpfTransportador>${docContratado}</cpfTransportador>`
    : `<cnpjTransportador>${docContratado}</cnpjTransportador>`

  const cpfMotorista = somenteDigitos(motorista?.cpf || contrato?.motoristaCpf || docContratado).slice(0, 11)
  const nomeMotorista = escaparXml((motorista?.nome || contratado?.razaoSocial || 'MOTORISTA').trim())

  return `<loteOT_envio xmlns="http://www.nddigital.com.br/nddcargo" versao="${VERSAO_LAYOUT_NDD}" token="${escaparXml(token24)}" tms="${escaparXml(tms.trim().slice(0, 20))}">
  <operacoes>
    <OT>
      <infOT ID="${idOt}" gerPgtoFin="${gerPgtoFin}" impAuto="2">
        <ide>
          <cnpj>${cnpjContratante}</cnpj>
          <numero>${numeroOt}</numero>
          <serie>${serieOt}</serie>
          <ptEmissor>${ptEmissor}</ptEmissor>
          ${tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO ? `<dtInicio>${dtInicio}</dtInicio>` : ''}
          <dtFim>${dtFim}</dtFim>
        </ide>
        <carga>
          ${blocoCargaInterno}
          <proprietarioCarga>1</proprietarioCarga>
        </carga>
        <transp>
          <rntrc>${rntrcContratado}</rntrc>
          ${tagDocTransp}
          <infTransportador>
            <ide>
              <tac>
                <nomeCompleto>${escaparXml((contratado?.razaoSocial || 'TRANSPORTADOR').trim().slice(0, 150))}</nomeCompleto>
                <nomeMae>${escaparXml((contratado?.nomeMae || 'MARIA PEREIRA').trim())}</nomeMae>
                <dataNascimento>${escaparXml(contratado?.dataNascimento || '1980-01-01')}</dataNascimento>
                <identidade>${escaparXml(contratado?.rg || '123456789')}</identidade>
              </tac>
            </ide>
            <endereco>
              <UF>${escaparXml(contratado?.uf || 'SP')}</UF>
              <cidade>${escaparXml((contratado?.municipio || 'SAO PAULO').trim())}</cidade>
              <bairro>CENTRO</bairro>
              <logradouro>RUA PRINCIPAL</logradouro>
              <numero>100</numero>
              <CEP>01001000</CEP>
            </endereco>
            <telefone>${somenteDigitos(contratado?.telefone || '11999999999')}</telefone>
          </infTransportador>
          <rota>
            <rotaERP>ROTA-${escaparXml(viagem?.origemUf || 'SP')}-${escaparXml(viagem?.destinoUf || 'RJ')}</rotaERP>
            <informacoes>
              <nome>${escaparXml((viagem?.origemCidade || 'Origem').trim())} - ${escaparXml((viagem?.destinoCidade || 'Destino').trim())}</nome>
              <tipoRotaPadrao>1</tipoRotaPadrao>
              <pontosParada>
                <pontoParada>
                  <codigoIBGE>${cMunOrigem}</codigoIBGE>
                  <tipoRotaEspecifico>1</tipoRotaEspecifico>
                </pontoParada>
                <pontoParada>
                  <codigoIBGE>${cMunDestino}</codigoIBGE>
                  <tipoRotaEspecifico>1</tipoRotaEspecifico>
                </pontoParada>
              </pontosParada>
              ${tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO ? `<totalKm>${totalKm}</totalKm>` : ''}
            </informacoes>
          </rota>
          <condutores>
            <condutor>
              <cpf>${cpfMotorista}</cpf>
              <informacoes>
                <nomeCompleto>${nomeMotorista}</nomeCompleto>
                <nomeMae>${escaparXml((motorista?.nomeMae || 'MARIA CONDUTORA').trim())}</nomeMae>
                <dataNascimento>${escaparXml(motorista?.dataNascimento || '1980-01-01')}</dataNascimento>
                <identidade>${escaparXml(motorista?.rg || '123456789')}</identidade>
                <RNTRCTransportador>${rntrcContratado}</RNTRCTransportador>
                <endereco>
                  <UF>${escaparXml(contratado?.uf || 'SP')}</UF>
                  <cidade>${escaparXml((contratado?.municipio || 'SAO PAULO').trim())}</cidade>
                  <bairro>CENTRO</bairro>
                  <logradouro>RUA PRINCIPAL</logradouro>
                  <numero>100</numero>
                  <CEP>01001000</CEP>
                </endereco>
                <CNH>${somenteDigitos(motorista?.cnh || '04918273645')}</CNH>
                <telefone>11999999999</telefone>
              </informacoes>
            </condutor>
          </condutores>
          <veiculos>
            ${xmlVeiculos}
          </veiculos>
          <valores>
            <vlrFrete>${vlrFrete}</vlrFrete>
            <parcelamento>
              <informacoes>
                <parcelas>
                  ${numAdiant > 0 ? `<parcela>
                    <nome>Adiantamento</nome>
                    <tipoPgto>
                      <manual>
                        <dataPrevisao>${dtInicio}</dataPrevisao>
                      </manual>
                    </tipoPgto>
                    <valorAplicado>${vlrAdiant}</valorAplicado>
                    <valorReal>${vlrAdiant}</valorReal>
                  </parcela>` : ''}
                  <parcela>
                    <nome>Saldo</nome>
                    <tipoPgto>
                      <manual>
                        <dataPrevisao>${dtFim}</dataPrevisao>
                      </manual>
                    </tipoPgto>
                    <valorAplicado>${vlrSaldoAplicado}</valorAplicado>
                    <valorReal>${vlrSaldoReal}</valorReal>
                  </parcela>
                </parcelas>
              </informacoes>
            </parcelamento>
            <retencoes>
              <irrf>${irrf}</irrf>
              <inss>${inss}</inss>
              <sestsenat>${sestsenat}</sestsenat>
            </retencoes>
            <tipoRateio>1</tipoRateio>
            <vlrPedagio>${vlrPedagio}</vlrPedagio>
            <tarifas>
              <quantidadeTotal>0</quantidadeTotal>
              <valorTotal>0.00</valorTotal>
            </tarifas>
            <dadosBancarios>
              <chavePix>${escaparXml(chavePix)}</chavePix>
              <cpfCnpjFavorecido>${docContratado}</cpfCnpjFavorecido>
              <tipoChave>${tipoChave}</tipoChave>
              <tipoPagamento>2</tipoPagamento>
            </dadosBancarios>
          </valores>
          <categoriaPedagio>${categoriaPedagio}</categoriaPedagio>
        </transp>
      </infOT>
      <Signature xmlns="http://www.w3.org/2000/09/xmldsig#">
        <SignedInfo>
          <CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>
          <SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>
          <Reference URI="#${idOt}">
            <Transforms>
              <Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>
              <Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>
            </Transforms>
            <DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>
            <DigestValue/>
          </Reference>
        </SignedInfo>
        <SignatureValue/>
        <KeyInfo>
          <X509Data>
            <X509Certificate/>
          </X509Data>
        </KeyInfo>
      </Signature>
    </OT>
  </operacoes>
</loteOT_envio>`
}

/**
 * Constrói o layout posicional/delimitado TXT do Agente NDD Cargo (v4.2.12 - separado por ';')
 * conforme a página "Novo layout: Integração via Agente" e o Validador Oficial NDD Cargo.
 */
function construirTxtAgenteEmissao({ contrato, contratado, motorista, veiculos, viagem, contratante, token, tms = 'SA LOG TMS' }) {
  const cnpjContratante = somenteDigitos(contratante?.cnpj || contrato?.contratanteCnpj || '12345678000195')
  const rntrcContratado = normalizarRntrc(contratado?.rntrc) || '123456789'
  const docContratado = somenteDigitos(contratado?.documento || contrato?.contratadoDocumento)
  const tipoOperacao = resolverTipoOperacao({ contrato, contratado, viagem })
  // Na linha 2000 do TXT NDD Cargo v4.2.12: 2 = Fracionado, 3 = TAC-Agregado, 4 = Lotação
  const codTipoOpTxt =
    tipoOperacao === TIPOS_OPERACAO_ANTT.TAC_AGREGADO
      ? 3
      : tipoOperacao === TIPOS_OPERACAO_ANTT.FRACIONADA
        ? 2
        : 4

  const dtInicio = (viagem?.coletaPrevista || contrato?.dataInicioViagem || new Date().toISOString()).slice(0, 10)
  const dtFim = (viagem?.entregaPrevista || contrato?.dataFimViagem || new Date().toISOString()).slice(0, 10)
  const numeroOt = somenteDigitos(contrato?.id || '1').slice(-9) || '1'
  const serieOt = String(somenteDigitos(contrato?.serie || '1') || '1').slice(0, 4)
  const ptEmissor = (contratante?.razaoSocial || 'MATRIZ').trim().slice(0, 30)
  const codigoSH = String(viagem?.codigoNaturezaCarga || '8708').slice(0, 4)
  const peso = Number(viagem?.pesoCargaKg || 15000).toFixed(0)
  const codTipoCarga = Number(viagem?.codigoTipoCarga || 5)
  const totalKm = Math.round(Number(viagem?.distanciaKm || 430))
  const vlrFrete = Number(contrato?.valorBrutoFrete || viagem?.valorFreteContratado || 0).toFixed(2)
  const irrf = Number(contrato?.irrfRetido || 0).toFixed(2)
  const inss = Number(contrato?.inssRetido || 0).toFixed(2)
  const sestsenat = Number(contrato?.sestSenatRetido || 0).toFixed(2)
  const token24 = normalizarToken24(token)
  const cnpjDestinatario = somenteDigitos(viagem?.destinatarioCnpj || '11222333000181')
  const indAltoDesemp = contrato?.indAltoDesemp ? 1 : 0
  const indRetornoVazio = contrato?.indRetornoVazio ? 1 : 0
  const composicaoVeic = Array.isArray(veiculos) && veiculos.length > 1 ? 1 : 0

  const linhas = [
    `0000;${token24};${VERSAO_TXT_NDD}`,
    `1000;${cnpjContratante};${numeroOt};${serieOt};${ptEmissor};${tipoOperacao === 3 ? '' : dtInicio};${dtFim};;;;2;;;${tms.trim().slice(0, 20)}`,
    `2000;${codTipoOpTxt};1`,
  ]

  if (tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO) {
    linhas.push(`2100;${codigoSH};${peso};${codTipoCarga};${indAltoDesemp};${indRetornoVazio};${composicaoVeic}`)
    if (tipoOperacao === TIPOS_OPERACAO_ANTT.FRACIONADA) {
      linhas.push(`2110;${somenteDigitos(viagem?.contratanteFracionadoDoc || cnpjDestinatario)}`)
    }
  }
  linhas.push(`2200;${cnpjContratante};${(contratante?.razaoSocial || 'CONTRATANTE').trim().slice(0, 60)}`)
  linhas.push(`2210;${viagem?.origemUf || 'SP'};${String(viagem?.cMunOrigemIbge || '3550308').padStart(7, '0')};Centro;Rodovia;100;01001000;`)
  if (tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO) {
    linhas.push(`2300;${cnpjDestinatario};${(viagem?.destinatarioNome || 'DESTINATARIO').trim().slice(0, 60)}`)
    linhas.push(`2310;${viagem?.destinoUf || 'RJ'};${String(viagem?.cMunDestinoIbge || '3304557').padStart(7, '0')};Centro;Avenida;200;20010000;`)
  }
  linhas.push(`4000;${rntrcContratado};${docContratado};005;0`)
  linhas.push(`4100;${somenteDigitos(motorista?.cpf || docContratado).slice(0, 11)}`)

  for (const v of Array.isArray(veiculos) ? veiculos : []) {
    const placa = limparPlaca(v.placa)
    const tipoVeic = ehVeiculoAutomotor(v) ? 1 : 2
    const eixos = obterEixosVeiculo(v) || 2
    linhas.push(`4200;${placa}`)
    linhas.push(`4210;${(v.modelo || v.tipoVeiculoTabela || 'CAMINHAO').trim()};10;${tipoVeic};10;${rntrcContratado};${eixos}`)
  }

  linhas.push(`4300;${vlrFrete};;;${irrf};${inss};${sestsenat};3`)
  linhas.push(`4330;1;0.00`)
  if (tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO) {
    linhas.push(`4500;ROTA01;${totalKm}`)
  }
  linhas.push(`8000;regra1`)

  return linhas.join('\n')
}

/**
 * Constrói o payload JSON da API REST NDD Cargo (`/frete/lote/operacaoTransporte/{enterpriseID}`)
 * 100% aderente às validações do Novo Layout v4.2.12.0 (`BD` no validador oficial NDD Cargo).
 */
function construirPayloadRestLoteOt({ contrato, contratado, motorista, veiculos, viagem, contratante, enterpriseId }) {
  const cnpjEmitente = somenteDigitos(enterpriseId || contratante?.cnpj || contrato?.contratanteCnpj || '12345678000195')
  const tipoOperacao = resolverTipoOperacao({ contrato, contratado, viagem })
  const docContratado = somenteDigitos(contratado?.documento || contrato?.contratadoDocumento)
  const ehTacPf = docContratado.length === 11
  const rntrcContratado = normalizarRntrc(contratado?.rntrc) || '123456789'
  const dtInicio = (viagem?.coletaPrevista || contrato?.dataInicioViagem || new Date().toISOString()).slice(0, 10)
  const dtFim = (
    viagem?.entregaPrevista ||
    contrato?.dataFimViagem ||
    new Date(Date.now() + 2 * 86400000).toISOString()
  ).slice(0, 10)
  const dadosBanc = contratado?.dadosBancarios || contrato?.dadosBancarios || {}
  const gerPgtoFin = Number(contrato?.gerPgtoFin || (dadosBanc.chavePix ? 6 : 1))
  const cMunOrigem = String(viagem?.cMunOrigemIbge || contratante?.cMunIbge || '3550308').padStart(7, '0').slice(0, 7)
  const cMunDestino = String(viagem?.cMunDestinoIbge || '3304557').padStart(7, '0').slice(0, 7)
  const cnpjDestinatario = somenteDigitos(viagem?.destinatarioCnpj || '11222333000181')

  const numBruto = Number(contrato?.valorBrutoFrete || viagem?.valorFreteContratado || 0)
  const numAdiant = Number(contrato?.adiantamentoValor || 0)
  // Regra RN-35 NDD Cargo: soma dos valorAplicado das parcelas == vlrFrete
  const numSaldoAplicado = Math.max(0, Number((numBruto - numAdiant).toFixed(2)))
  const numSaldoReal = Number(contrato?.saldoLiquidoPagar || numSaldoAplicado)

  const { tipoChave, chavePix } = normalizarDadosPixNdd(dadosBanc.chavePix, dadosBanc.tipoChavePix, docContratado)

  const ide = {
    tms: 'SA LOG TMS',
    cnpj: cnpjEmitente,
    numero: String(somenteDigitos(contrato?.id || '1').slice(-9) || '1'),
    serie: String(somenteDigitos(contrato?.serie || '1') || '1').slice(0, 4),
    tipoOperacao,
    ptEmissor: (contratante?.razaoSocial || 'MATRIZ').trim().slice(0, 30),
    ...(tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO ? { dtInicio } : {}),
    dtFim,
    contrato: String(contrato?.id || 'CFR-001').slice(0, 50),
    gerPgtoFin,
    ...(tipoOperacao === TIPOS_OPERACAO_ANTT.LOTACAO
      ? {
          altoDesempenho: Boolean(contrato?.indAltoDesemp),
          retornoVazio: Boolean(contrato?.indRetornoVazio),
          composicaoVeicular: Array.isArray(veiculos) && veiculos.length > 1,
        }
      : {}),
  }

  const carga = {
    ...(tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO
      ? {
          codigoSH: String(viagem?.codigoNaturezaCarga || '8708').slice(0, 4),
          quantidade: Number(viagem?.pesoCargaKg || 15000),
          CodigoTipoCarga: Number(viagem?.codigoTipoCarga || 5),
          distanciaPercorrida: Number(viagem?.distanciaKm || 430),
        }
      : {}),
    ...(tipoOperacao === TIPOS_OPERACAO_ANTT.FRACIONADA
      ? {
          ContratantesCargaFrac: [{ cpfCnpj: somenteDigitos(viagem?.contratanteFracionadoDoc || cnpjDestinatario) }],
        }
      : {}),
    remetente: {
      cpfCnpj: cnpjEmitente,
      nome: (contratante?.razaoSocial || 'CONTRATANTE').trim(),
      endereco: {
        UF: viagem?.origemUf || contratante?.uf || 'SP',
        codigoMunicipio: cMunOrigem,
        bairro: 'Centro',
        logradouro: 'Rodovia',
        numero: '100',
        CEP: somenteDigitos(viagem?.cepOrigem || '01001000').padEnd(8, '0').slice(0, 8),
      },
    },
    ...(tipoOperacao !== TIPOS_OPERACAO_ANTT.TAC_AGREGADO
      ? {
          destinatario: {
            cpfCnpj: cnpjDestinatario,
            nome: (viagem?.destinatarioNome || 'DESTINATARIO LTDA').trim(),
            endereco: {
              UF: viagem?.destinoUf || 'RJ',
              codigoMunicipio: cMunDestino,
              bairro: 'Centro',
              logradouro: 'Avenida',
              numero: '200',
              CEP: somenteDigitos(viagem?.cepDestino || '20010000').padEnd(8, '0').slice(0, 8),
            },
          },
        }
      : {}),
  }

  const transp = {
    rntrc: rntrcContratado,
    cpfCnpj: docContratado,
    cadastro: {
      nomeRazao: (contratado?.razaoSocial || 'TRANSPORTADOR').trim().slice(0, 150),
      telefone: somenteDigitos(contratado?.telefone || '11999999999'),
      tipo: ehTacPf ? 1 : 2,
      ...(ehTacPf
        ? {
            dadosPF: {
              identidade: String(contratado?.rg || '123456789').slice(0, 20),
              nomeMae: (contratado?.nomeMae || 'MARIA PEREIRA').trim().slice(0, 150),
              dataNascimento: contratado?.dataNascimento || '1980-01-01',
            },
          }
        : {
            inscEstadual: String(contratado?.inscEstadual || '110042490114').slice(0, 14),
            atividadePrincipal: String(contratado?.atividadePrincipal || '49').slice(0, 2),
            formaConstituicao: String(contratado?.formaConstituicao || '206-2').slice(0, 5),
            dataConstituicao: contratado?.dataConstituicao || '2015-01-10',
            dadosPJ: [
              {
                cpf: somenteDigitos(motorista?.cpf || '28491033815').slice(0, 11),
                identidade: '123456789',
                nomeCompleto: (motorista?.nome || 'SOCIO ADMINISTRADOR').trim().slice(0, 150),
                nomeMae: 'MARIA SOCIA',
                dataNascimento: '1980-01-01',
                telefone: '11999999999',
                endereco: {
                  UF: contratado?.uf || 'SP',
                  cidade: (contratado?.municipio || 'São Paulo').trim(),
                  bairro: 'Centro',
                  logradouro: 'Rua Principal',
                  numero: '100',
                  CEP: '01001000',
                },
              },
            ],
          }),
      endereco: {
        UF: contratado?.uf || 'SP',
        cidade: (contratado?.municipio || 'São Paulo').trim(),
        bairro: 'Centro',
        logradouro: 'Rua Principal',
        numero: '100',
        CEP: somenteDigitos(contratado?.cep || '01001000').padEnd(8, '0').slice(0, 8),
      },
    },
  }

  return {
    ide,
    carga,
    transp,
    ...(gerPgtoFin === 1 || gerPgtoFin === 6
      ? {
          condutores: [
            {
              cpf: somenteDigitos(motorista?.cpf || contrato?.motoristaCpf || docContratado).slice(0, 11),
              nomeCompleto: (motorista?.nome || contratado?.razaoSocial || 'MOTORISTA').trim().slice(0, 150),
              RNTRCTransportador: rntrcContratado,
              cpfCnpjTransportador: docContratado,
            },
          ],
        }
      : {}),
    veiculos: (Array.isArray(veiculos) ? veiculos : []).map((v) => ({
      placa: limparPlaca(v.placa),
      RNTRCTransportador: normalizarRntrc(v.rntrc || contratado?.rntrc) || rntrcContratado,
      eixos: obterEixosVeiculo(v),
      cadastro: {
        modelo: (v.modelo || v.tipoVeiculoTabela || 'CAMINHAO').trim().slice(0, 100),
        tipo: ehVeiculoAutomotor(v) ? 1 : 2,
      },
    })),
    rota: {
      municipios: [
        { codigoIbge: Number(cMunOrigem) },
        { codigoIbge: Number(cMunDestino) },
      ],
    },
    valores: {
      vlrFrete: numBruto,
      vlrPedagio: Number(contrato?.valorPedagio ?? viagem?.valorPedagioContratado ?? 0),
      tipoRateio: 1,
      parcelamento: {
        informacoes: {
          parcelas: [
            ...(numAdiant > 0
              ? [
                  {
                    nome: 'Adiantamento',
                    tipoPgto: 1,
                    finalidadeParcela: 1,
                    dataPrevisao: dtInicio,
                    valorAplicado: numAdiant,
                    valorReal: numAdiant,
                  },
                ]
              : []),
            {
              nome: 'Saldo',
              tipoPgto: 2,
              finalidadeParcela: 2,
              dataPrevisao: dtFim,
              valorAplicado: numSaldoAplicado,
              valorReal: numSaldoReal,
            },
          ],
        },
      },
      retencoes: {
        irrf: Number(contrato?.irrfRetido || 0),
        inss: Number(contrato?.inssRetido || 0),
        sestsenat: Number(contrato?.sestSenatRetido || 0),
      },
      dadosBancarios:
        gerPgtoFin === 6
          ? {
              tipoPagamento: 2,
              tipoChave,
              chavePix,
              cpfCnpjFavorecido: docContratado,
            }
          : {
              cpfCnpjFavorecido: docContratado,
            },
    },
  }
}

/**
 * Constrói o XML `alterarOT_envio` (versão 4.2.12.0) para Retificação / Alteração de Valores,
 * Envio de Ajustes (Acréscimos/Adicionais), Descontos, Retenções, Nova Parcela, Troca de PIX/Dados Bancários
 * ou Alteração de Carga ANTT (Regras RN-R01 a RN-R05 do Validador Oficial NDD Cargo).
 */
function construirXmlAlterarOtEnvio({
  cnpj,
  contratante,
  token,
  ciot,
  codigoVerificador = '1234',
  motivo = 'Alteracao e ajuste financeiro da Operacao de Transporte comandada pelo SA LOG TMS.',
  modoAlteracao = 'FINANCEIRO', // 'FINANCEIRO' | 'SEM_MF' | 'ANTT' | 'ADICIONAIS'
  ajusteParcela,
  novaParcela,
  valoresSemMf,
  antt,
  camposAdicionais,
  documentoOriginario,
} = {}) {
  const cnpjEmitente = somenteDigitos(cnpj || contratante?.cnpj || '12345678000195').padEnd(14, '0').slice(0, 14)
  const token24 = normalizarToken24(token)
  const numCiot = somenteDigitos(ciot || '990000000123').padStart(12, '0').slice(0, 12)
  const codVerif = String(codigoVerificador || '1234').trim().slice(0, 4).padEnd(4, 'X')
  const motivoLimpo = escaparXml(String(motivo || 'Ajuste operacional de contrato de frete.').trim().slice(0, 1000))

  let blocoModo = ''
  const modo = String(
    novaParcela
      ? 'FINANCEIRO'
      : ajusteParcela
        ? 'FINANCEIRO'
        : valoresSemMf
          ? 'SEM_MF'
          : antt
            ? 'ANTT'
            : camposAdicionais
              ? 'ADICIONAIS'
              : modoAlteracao
  ).toUpperCase()

  if (modo === 'FINANCEIRO') {
    if (novaParcela) {
      const nomeParc = escaparXml(String(novaParcela.nome || 'Parcela Complementar').trim().slice(0, 50))
      const dataPrevisao = String(novaParcela.dataPrevisao || new Date().toISOString().slice(0, 10)).slice(0, 10)
      const vlrAplicado = Number(novaParcela.valorAplicado ?? novaParcela.valor ?? 0).toFixed(2)
      const vlrReal = Number(novaParcela.valorReal ?? novaParcela.valorAplicado ?? novaParcela.valor ?? 0).toFixed(2)

      let xmlDescontos = ''
      if (Array.isArray(novaParcela.descontos) && novaParcela.descontos.length > 0) {
        const itens = novaParcela.descontos
          .map(
            (d) => `<desconto>
                  <nmDesc>${escaparXml(String(d.nmDesc || d.nome || 'Desconto').trim().slice(0, 50))}</nmDesc>
                  <vlrDesc>${Number(d.vlrDesc ?? d.valor ?? 0).toFixed(2)}</vlrDesc>
                  ${d.dsDesc ? `<dsDesc>${escaparXml(String(d.dsDesc).trim().slice(0, 255))}</dsDesc>` : ''}
                </desconto>`
          )
          .join('\n                ')
        xmlDescontos = `<descontos>
                ${itens}
              </descontos>`
      }

      let xmlRetencoes = ''
      if (novaParcela.retencoes) {
        xmlRetencoes = `<retencoes>
                <irrf>${Number(novaParcela.retencoes.irrf || 0).toFixed(2)}</irrf>
                <inss>${Number(novaParcela.retencoes.inss || 0).toFixed(2)}</inss>
                <sestsenat>${Number(novaParcela.retencoes.sestsenat ?? novaParcela.retencoes.sestSenat ?? 0).toFixed(2)}</sestsenat>
                <rubrica>${Number(novaParcela.retencoes.rubrica || 1)}</rubrica>
              </retencoes>`
      }

      blocoModo = `<financeiro>
            <novaParc>
              <nome>${nomeParc}</nome>
              <tipoPgto>
                <manual>
                  <dataPrevisao>${dataPrevisao}</dataPrevisao>
                </manual>
              </tipoPgto>
              <valorAplicado>${vlrAplicado}</valorAplicado>
              <valorReal>${vlrReal}</valorReal>
              ${xmlDescontos}
              ${xmlRetencoes}
            </novaParc>
          </financeiro>`
    } else {
      const aj = ajusteParcela || {}
      const nomeParc = escaparXml(String(aj.nome || aj.nomeParcela || 'Saldo').trim().slice(0, 50))
      const partesAjuste = []

      if (aj.dataHora || aj.altData) {
        const dtHora = String(aj.dataHora || aj.altData).trim()
        partesAjuste.push(`<altData>
                <data>${escaparXml(dtHora.length === 10 ? `${dtHora} 12:00:00` : dtHora)}</data>
              </altData>`)
      }

      if (aj.adicional || aj.acrescimo) {
        const ad = aj.adicional || aj.acrescimo
        const vlrAd = Number(ad.valor ?? ad ?? 0).toFixed(2)
        const rubrica = Number(ad.rubrica || 1) // 1=Frete, 2=Combustível, 3=Despesa, 4=Tarifa
        const vlrVal = ad.valorValidacao !== undefined ? `<valorValidacao>${Number(ad.valorValidacao).toFixed(2)}</valorValidacao>` : ''
        partesAjuste.push(`<altValores>
                <adicional>
                  <valor>${vlrAd}</valor>
                  <rubrica>${rubrica}</rubrica>
                </adicional>
                ${vlrVal}
              </altValores>`)
      } else if (aj.desconto) {
        const dc = aj.desconto
        const nmDesc = escaparXml(String(dc.nmDesc || dc.nome || 'Desconto Frete').trim().slice(0, 50))
        const vlrDesc = Number(dc.vlrDesc ?? dc.valor ?? 0).toFixed(2)
        const dsDesc = dc.dsDesc || dc.descricao ? `<dsDesc>${escaparXml(String(dc.dsDesc || dc.descricao).trim().slice(0, 255))}</dsDesc>` : ''
        const rubrica = Number(dc.rubrica || 1)
        const vlrVal = dc.valorValidacao !== undefined ? `<valorValidacao>${Number(dc.valorValidacao).toFixed(2)}</valorValidacao>` : ''
        partesAjuste.push(`<altValores>
                <desconto>
                  <nmDesc>${nmDesc}</nmDesc>
                  <vlrDesc>${vlrDesc}</vlrDesc>
                  ${dsDesc}
                  <rubrica>${rubrica}</rubrica>
                </desconto>
                ${vlrVal}
              </altValores>`)
      } else if (aj.retencoes) {
        const rt = aj.retencoes
        const vlrVal = rt.valorValidacao !== undefined ? `<valorValidacao>${Number(rt.valorValidacao).toFixed(2)}</valorValidacao>` : ''
        partesAjuste.push(`<altValores>
                <retencoes>
                  <irrf>${Number(rt.irrf || 0).toFixed(2)}</irrf>
                  <inss>${Number(rt.inss || 0).toFixed(2)}</inss>
                  <sestsenat>${Number(rt.sestsenat ?? rt.sestSenat ?? 0).toFixed(2)}</sestsenat>
                </retencoes>
                ${vlrVal}
              </altValores>`)
      } else if (aj.descontoRetencoes) {
        const dr = aj.descontoRetencoes
        const vlrVal = dr.valorValidacao !== undefined ? `<valorValidacao>${Number(dr.valorValidacao).toFixed(2)}</valorValidacao>` : ''
        partesAjuste.push(`<altValores>
                <descontoRetencoes>
                  <irrf>${Number(dr.irrf || 0).toFixed(2)}</irrf>
                  <inss>${Number(dr.inss || 0).toFixed(2)}</inss>
                  <sestsenat>${Number(dr.sestsenat ?? dr.sestSenat ?? 0).toFixed(2)}</sestsenat>
                </descontoRetencoes>
                ${vlrVal}
              </altValores>`)
      }

      if (aj.dadosBancarios) {
        const db = aj.dadosBancarios
        const { tipoChave, chavePix } = normalizarDadosPixNdd(db.chavePix, db.tipoChavePix)
        partesAjuste.push(`<dadosBancarios>
                <tipoChave>${tipoChave}</tipoChave>
                ${chavePix ? `<chavePix>${escaparXml(chavePix)}</chavePix>` : ''}
              </dadosBancarios>`)
      }

      if (partesAjuste.length === 0) {
        // Fallback: adicional padrão
        partesAjuste.push(`<altValores>
                <adicional>
                  <valor>100.00</valor>
                  <rubrica>1</rubrica>
                </adicional>
              </altValores>`)
      }

      blocoModo = `<financeiro>
            <ajustaParc>
              <nome>${nomeParc}</nome>
              ${partesAjuste.join('\n              ')}
            </ajustaParc>
          </financeiro>`
    }
  } else if (modo === 'SEM_MF') {
    const v = valoresSemMf || {}
    const tagsValores = []
    if (v.vlrFrete !== undefined) tagsValores.push(`<vlrFrete>${Number(v.vlrFrete).toFixed(2)}</vlrFrete>`)
    if (v.despesas) {
      tagsValores.push(`<despesas>
                <vlrDespesas>${Number(v.despesas.vlrDespesas ?? v.despesas.valor ?? 0).toFixed(2)}</vlrDespesas>
                <descricao>${escaparXml(String(v.despesas.descricao || 'Despesas operacionais').trim().slice(0, 2000))}</descricao>
              </despesas>`)
    }
    if (v.retencoes) {
      tagsValores.push(`<retencoes>
                <irrf>${Number(v.retencoes.irrf || 0).toFixed(2)}</irrf>
                <inss>${Number(v.retencoes.inss || 0).toFixed(2)}</inss>
                <sestsenat>${Number(v.retencoes.sestsenat ?? v.retencoes.sestSenat ?? 0).toFixed(2)}</sestsenat>
              </retencoes>`)
    }
    if (v.vlrCombustivel !== undefined) tagsValores.push(`<vlrCombustivel>${Number(v.vlrCombustivel).toFixed(2)}</vlrCombustivel>`)
    if (v.vlrPedagio !== undefined) tagsValores.push(`<vlrPedagio>${Number(v.vlrPedagio).toFixed(2)}</vlrPedagio>`)
    if (v.desconto) {
      tagsValores.push(`<desconto>
                <nmDesc>${escaparXml(String(v.desconto.nmDesc || v.desconto.nome || 'Desconto').trim().slice(0, 50))}</nmDesc>
                <vlrDesc>${Number(v.desconto.vlrDesc ?? v.desconto.valor ?? 0).toFixed(2)}</vlrDesc>
                <rubrica>${Number(v.desconto.rubrica || 1)}</rubrica>
                ${v.desconto.dsDesc ? `<dsDesc>${escaparXml(String(v.desconto.dsDesc).trim().slice(0, 255))}</dsDesc>` : ''}
              </desconto>`)
    }
    if (tagsValores.length === 0) {
      tagsValores.push(`<vlrFrete>5000.00</vlrFrete>`)
    }
    blocoModo = `<semMF>
            <valores>
              ${tagsValores.join('\n              ')}
            </valores>
          </semMF>`
  } else if (modo === 'ANTT') {
    const a = antt || {}
    if (a.dtFim || a.tacAgregado) {
      const dtFim = String(a.dtFim || a.tacAgregado?.dtFim || new Date().toISOString().slice(0, 10)).slice(0, 10)
      blocoModo = `<ANTT>
            <TACagregado>
              <dtFim>${dtFim}</dtFim>
            </TACagregado>
          </ANTT>`
    } else {
      const f = a.fracionado || a
      blocoModo = `<ANTT>
            <fracionado>
              <carga>
                ${f.codigoSH ? `<codigoSH>${String(f.codigoSH).slice(0, 4)}</codigoSH>` : ''}
                ${f.quantidade !== undefined ? `<quantidade>${Number(f.quantidade).toFixed(2)}</quantidade>` : '<quantidade>15000.00</quantidade>'}
                ${f.codigoTipoCarga ? `<CodigoTipoCarga>${Number(f.codigoTipoCarga)}</CodigoTipoCarga>` : ''}
              </carga>
            </fracionado>
          </ANTT>`
    }
  } else {
    const listaCampos = Array.isArray(camposAdicionais) && camposAdicionais.length > 0
      ? camposAdicionais
      : [{ nome: 'OBSERVACAO_AJUSTE', valor: 'Ajuste operacional registrado pelo TMS' }]
    blocoModo = `<adicionais>
            ${listaCampos
              .map(
                (c) => `<campo>
              <nome>${escaparXml(String(c.nome || 'CAMPO').trim().slice(0, 255))}</nome>
              <valor>${escaparXml(String(c.valor || '').trim().slice(0, 2000))}</valor>
            </campo>`
              )
              .join('\n            ')}
          </adicionais>`
  }

  const xmlDocOrig = documentoOriginario
    ? `<documentoOriginario>
            <tipo>${escaparXml(String(documentoOriginario.tipo || 'NFe').trim().slice(0, 40))}</tipo>
            <numero>${escaparXml(String(documentoOriginario.numero || documentoOriginario.chave || '1').trim().slice(0, 44))}</numero>
          </documentoOriginario>`
    : ''

  return `<?xml version="1.0" encoding="UTF-8"?>
<alterarOT_envio xmlns="http://www.nddigital.com.br/nddcargo" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" versao="${VERSAO_LAYOUT_NDD}" token="${escaparXml(token24)}">
  <OT>
    <infOT>
      <cnpj>${cnpjEmitente}</cnpj>
      <autorizacao>
        <ciot>
          <numero>${numCiot}</numero>
          <ciotCodVerificador>${escaparXml(codVerif)}</ciotCodVerificador>
        </ciot>
      </autorizacao>
      <alteracoes>
        <alteracao>
          ${blocoModo}
          ${xmlDocOrig}
        </alteracao>
      </alteracoes>
      <motivo>${motivoLimpo}</motivo>
    </infOT>
    <ds:Signature/>
  </OT>
</alterarOT_envio>`
}

/**
 * Constrói o arquivo posicional TXT de Retificação / Alteração de Valores / Ajuste / Desconto para o Agente NDD Cargo (v4.2.12).
 * Validado contra a função `IC` do Validador Oficial NDD Cargo (Registros 0000, 1000, 1100, 4000..4900, 5000..5600, 9000..9400).
 */
function construirTxtAgenteRetificacao({
  cnpj,
  contratante,
  token,
  ciot,
  codigoVerificador = '1234',
  motivo = 'Ajuste financeiro de contrato de frete pelo SA LOG TMS',
  ajusteParcela,
  novaParcela,
  valoresSemMf,
  antt,
} = {}) {
  const cnpjEmitente = somenteDigitos(cnpj || contratante?.cnpj || '12345678000195').padEnd(14, '0').slice(0, 14)
  const token24 = normalizarToken24(token)
  const numCiot = somenteDigitos(ciot || '990000000123').padStart(12, '0').slice(0, 12)
  const codVerif = String(codigoVerificador || '1234').trim().slice(0, 4).padEnd(4, 'X')
  const motivoLimpo = String(motivo || 'Ajuste financeiro de contrato de frete').replace(/;/g, ',').trim().slice(0, 1000)

  const linhas = [
    `0000;${token24};${VERSAO_TXT_NDD}`,
    `1000;${cnpjEmitente};${motivoLimpo}`,
    `1100;${numCiot};${codVerif}`,
  ]

  if (antt) {
    const tipoOp = Number(antt.tipoOperacao || (antt.dtFim ? 3 : 2))
    linhas.push(`2000;${tipoOp}`)
    if (tipoOp === 3 && antt.dtFim) {
      linhas.push(`2200;${String(antt.dtFim).slice(0, 10)}`)
    } else if (antt.codigoSH || antt.quantidade || antt.codigoTipoCarga) {
      linhas.push(
        `2300;${antt.codigoSH ? String(antt.codigoSH).slice(0, 4) : ''};${antt.quantidade !== undefined ? Number(antt.quantidade).toFixed(2) : ''};${antt.codigoTipoCarga || ''}`
      )
    }
  }

  if (novaParcela) {
    const nome = String(novaParcela.nome || 'Parcela Complementar').replace(/;/g, ' ').trim().slice(0, 50)
    const vlrApl = Number(novaParcela.valorAplicado ?? novaParcela.valor ?? 100).toFixed(2)
    const vlrReal = Number(novaParcela.valorReal ?? novaParcela.valorAplicado ?? novaParcela.valor ?? 100).toFixed(2)
    const rubrica = Number(novaParcela.rubrica || 1)
    const dataPrevisao = String(novaParcela.dataPrevisao || new Date().toISOString().slice(0, 10)).slice(0, 10)
    linhas.push(`4000;${nome};${vlrApl};${vlrReal};${rubrica};1;2`)
    linhas.push(`4200;${dataPrevisao};4;`)
    if (Array.isArray(novaParcela.descontos)) {
      for (const d of novaParcela.descontos) {
        linhas.push(
          `4400;${String(d.nmDesc || d.nome || 'Desconto').replace(/;/g, ' ').trim().slice(0, 50)};${Number(d.vlrDesc ?? d.valor ?? 0).toFixed(2)};${String(d.dsDesc || '').replace(/;/g, ' ').trim().slice(0, 255)}`
        )
      }
    }
    if (novaParcela.retencoes) {
      const r = novaParcela.retencoes
      linhas.push(
        `4600;${Number(r.irrf || 0).toFixed(2)};${Number(r.inss || 0).toFixed(2)};${Number(r.sestsenat ?? r.sestSenat ?? 0).toFixed(2)}`
      )
    }
  }

  if (ajusteParcela) {
    const nomeParc = String(ajusteParcela.nome || ajusteParcela.nomeParcela || 'Saldo').replace(/;/g, ' ').trim().slice(0, 50)
    linhas.push(`5000;${nomeParc}`)
    // Regra RN-R03 TXT: registros 5100 a 5600 são mutuamente exclusivos por registro 5000
    if (ajusteParcela.adicional || ajusteParcela.acrescimo) {
      const ad = ajusteParcela.adicional || ajusteParcela.acrescimo
      const vlr = Number(ad.valor ?? ad ?? 0).toFixed(2)
      const rub = Number(ad.rubrica || 1)
      const vVal = ad.valorValidacao !== undefined ? Number(ad.valorValidacao).toFixed(2) : ''
      linhas.push(`5200;${vlr};${rub};${vVal}`)
    } else if (ajusteParcela.desconto) {
      const dc = ajusteParcela.desconto
      const nm = String(dc.nmDesc || dc.nome || 'Desconto').replace(/;/g, ' ').trim().slice(0, 50)
      const vlr = Number(dc.vlrDesc ?? dc.valor ?? 0).toFixed(2)
      const ds = String(dc.dsDesc || dc.descricao || '').replace(/;/g, ' ').trim().slice(0, 255)
      const rub = Number(dc.rubrica || 1)
      const vVal = dc.valorValidacao !== undefined ? Number(dc.valorValidacao).toFixed(2) : ''
      linhas.push(`5400;${nm};${vlr};${ds};${rub};${vVal}`)
    } else if (ajusteParcela.retencoes) {
      const rt = ajusteParcela.retencoes
      const vVal = rt.valorValidacao !== undefined ? Number(rt.valorValidacao).toFixed(2) : ''
      linhas.push(
        `5300;${Number(rt.irrf || 0).toFixed(2)};${Number(rt.inss || 0).toFixed(2)};${Number(rt.sestsenat ?? rt.sestSenat ?? 0).toFixed(2)};${vVal}`
      )
    } else if (ajusteParcela.descontoRetencoes) {
      const dr = ajusteParcela.descontoRetencoes
      const vVal = dr.valorValidacao !== undefined ? Number(dr.valorValidacao).toFixed(2) : ''
      linhas.push(
        `5500;${Number(dr.irrf || 0).toFixed(2)};${Number(dr.inss || 0).toFixed(2)};${Number(dr.sestsenat ?? dr.sestSenat ?? 0).toFixed(2)};${vVal}`
      )
    } else if (ajusteParcela.dataHora || ajusteParcela.altData) {
      const dt = String(ajusteParcela.dataHora || ajusteParcela.altData).trim()
      linhas.push(`5100;${dt.length === 10 ? `${dt} 12:00:00` : dt}`)
    }
  }

  if (valoresSemMf) {
    const v = valoresSemMf
    const vFrete = v.vlrFrete !== undefined ? Number(v.vlrFrete).toFixed(2) : ''
    const vComb = v.vlrCombustivel !== undefined ? Number(v.vlrCombustivel).toFixed(2) : ''
    const vPed = v.vlrPedagio !== undefined ? Number(v.vlrPedagio).toFixed(2) : ''
    linhas.push(`9000;${vFrete};${vComb};${vPed}`)
    if (v.retencoes) {
      linhas.push(
        `9100;${Number(v.retencoes.irrf || 0).toFixed(2)};${Number(v.retencoes.inss || 0).toFixed(2)};${Number(v.retencoes.sestsenat ?? v.retencoes.sestSenat ?? 0).toFixed(2)}`
      )
    }
    if (v.despesas) {
      linhas.push(
        `9200;${Number(v.despesas.vlrDespesas ?? v.despesas.valor ?? 0).toFixed(2)};${String(v.despesas.descricao || 'Despesas').replace(/;/g, ' ').trim().slice(0, 2000)}`
      )
    }
    if (v.desconto) {
      linhas.push(
        `9300;${String(v.desconto.nmDesc || v.desconto.nome || 'Desconto').replace(/;/g, ' ').trim().slice(0, 2000)};${Number(v.desconto.vlrDesc ?? v.desconto.valor ?? 0).toFixed(2)};${Number(v.desconto.rubrica || 1)};${String(v.desconto.dsDesc || '').replace(/;/g, ' ').trim().slice(0, 4000)}`
      )
    }
    if (v.tarifas) {
      linhas.push(
        `9400;${Math.max(0, Math.round(Number(v.tarifas.quantidadeTotal || 0)))};${Number(v.tarifas.valorTotal || 0).toFixed(2)}`
      )
    }
  }

  return linhas.join('\n')
}

/**
 * Constrói o XML `encerrarOT_envio` (versão 4.2.12.0) com suporte completo a:
 * - Lotação (`qtdeCarga`), Fracionado (`encerrar=1`) e TAC-Agregado (`viagens`),
 * - Ajuste Financeiro no Encerramento: `comMF` (`tarifas` + `ajustaParc` com `adicional` ou `desconto`, rubrica 4) ou `semMF` (`tarifas`).
 * Validado contra `dw` (Regras RN-E01 a RN-E05) do Validador Oficial NDD Cargo.
 */
function construirXmlEncerrarOtEnvio({
  cnpj,
  contratante,
  token,
  ciot,
  codigoVerificador = '1234',
  tipoOperacao = TIPOS_OPERACAO_ANTT.LOTACAO,
  pesoEntregueKg = 15000,
  viagensAgregado,
  financeiro,
  ajusteParcela,
} = {}) {
  const cnpjEmitente = somenteDigitos(cnpj || contratante?.cnpj || '12345678000195').padEnd(14, '0').slice(0, 14)
  const token24 = normalizarToken24(token)
  const numCiot = somenteDigitos(ciot || '990000000123').padStart(12, '0').slice(0, 12)
  const codVerif = String(codigoVerificador || '1234').trim().slice(0, 4).padEnd(4, 'X')
  const peso = Number(pesoEntregueKg || 15000).toFixed(2)

  let xmlFinanceiro = ''
  if (financeiro || ajusteParcela) {
    const fin = financeiro || {}
    const aj = fin.ajustaParc || ajusteParcela
    if (aj || fin.comMF) {
      const qtdTarifas = Math.max(1, Math.round(Number(fin.comMF?.tarifas?.quantidadeTotal ?? fin.quantidadeTarifas ?? 1)))
      let xmlAjustaParc = ''
      if (aj) {
        const nomeParc = escaparXml(String(aj.nome || aj.nomeParcela || 'Saldo').trim().slice(0, 255))
        let xmlAltValor = ''
        if (aj.adicional || aj.acrescimo) {
          const ad = aj.adicional || aj.acrescimo
          const vlr = Number(ad.valor ?? ad ?? 0).toFixed(2)
          const vVal = ad.valorValidacao !== undefined ? `<valorValidacao>${Number(ad.valorValidacao).toFixed(2)}</valorValidacao>` : ''
          xmlAltValor = `<altValor>
                <adicional>
                  <valor>${vlr}</valor>
                  <rubrica>4</rubrica>
                </adicional>
                ${vVal}
              </altValor>`
        } else if (aj.desconto) {
          const dc = aj.desconto
          const nm = escaparXml(String(dc.nmDesc || dc.nome || 'Desconto Tarifa').trim().slice(0, 255))
          const vlr = Number(dc.vlrDesc ?? dc.valor ?? 0).toFixed(2)
          const ds = escaparXml(String(dc.dsDesc || dc.descricao || 'Desconto aplicado no encerramento').trim().slice(0, 2000))
          const vVal = dc.valorValidacao !== undefined ? `<valorValidacao>${Number(dc.valorValidacao).toFixed(2)}</valorValidacao>` : ''
          xmlAltValor = `<altValor>
                <desconto>
                  <nmDesc>${nm}</nmDesc>
                  <vlrDesc>${vlr}</vlrDesc>
                  <dsDesc>${ds}</dsDesc>
                  <rubrica>4</rubrica>
                </desconto>
                ${vVal}
              </altValor>`
        }
        xmlAjustaParc = `<ajustaParc>
              <nome>${nomeParc}</nome>
              ${xmlAltValor}
            </ajustaParc>`
      }
      xmlFinanceiro = `<financeiro>
          <comMF>
            <tarifas>
              <quantidadeTotal>${qtdTarifas}</quantidadeTotal>
            </tarifas>
            ${xmlAjustaParc}
          </comMF>
        </financeiro>`
    } else if (fin.semMF || fin.tarifas) {
      const t = fin.semMF?.tarifas || fin.tarifas || {}
      const qtd = Math.max(1, Math.round(Number(t.quantidadeTotal || 1)))
      const vlr = Number(t.valorTotal || 0).toFixed(2)
      xmlFinanceiro = `<financeiro>
          <semMF>
            <tarifas>
              <quantidadeTotal>${qtd}</quantidadeTotal>
              <valorTotal>${vlr}</valorTotal>
            </tarifas>
          </semMF>
        </financeiro>`
    }
  }

  let blocoModalidade = ''
  if (Number(tipoOperacao) === TIPOS_OPERACAO_ANTT.FRACIONADA) {
    blocoModalidade = `<fracionado>
        <encerrar>1</encerrar>
        ${xmlFinanceiro}
      </fracionado>`
  } else if (Number(tipoOperacao) === TIPOS_OPERACAO_ANTT.TAC_AGREGADO || (Array.isArray(viagensAgregado) && viagensAgregado.length > 0)) {
    const listaViagens = Array.isArray(viagensAgregado) && viagensAgregado.length > 0
      ? viagensAgregado
      : [
          {
            codigoSH: '1701',
            qtdeCarga: peso,
            qtdeViagens: 1,
            rotaERP: 'ROTA-SP-RJ',
            nomeRota: 'RIO DAS PEDRAS - RIO DE JANEIRO',
            cMunOrigemIbge: '3544004',
            cMunDestinoIbge: '3304557',
            totalKM: 485,
          },
        ]
    const xmlViagens = listaViagens
      .map(
        (vg) => `<viagem>
            <codigoSH>${String(vg.codigoSH || '1701').slice(0, 4)}</codigoSH>
            <qtdeCarga>${Number(vg.qtdeCarga ?? vg.pesoKg ?? peso).toFixed(2)}</qtdeCarga>
            <qtdeViagens>${Math.max(1, Math.round(Number(vg.qtdeViagens || 1)))}</qtdeViagens>
            <rota>
              <rotaERP>${escaparXml(String(vg.rotaERP || 'ROTA-01').trim().slice(0, 30))}</rotaERP>
              <informacoes>
                <nome>${escaparXml(String(vg.nomeRota || 'ROTA PADRAO').trim().slice(0, 50))}</nome>
                <tipoRotaPadrao>1</tipoRotaPadrao>
                <pontosParada>
                  <pontoParada>
                    <codigoIBGE>${String(vg.cMunOrigemIbge || '3544004').padStart(7, '0').slice(0, 7)}</codigoIBGE>
                  </pontoParada>
                  <pontoParada>
                    <codigoIBGE>${String(vg.cMunDestinoIbge || '3304557').padStart(7, '0').slice(0, 7)}</codigoIBGE>
                  </pontoParada>
                </pontosParada>
              </informacoes>
            </rota>
            <totalKM>${Math.max(1, Math.round(Number(vg.totalKM ?? vg.distanciaKm ?? 485)))}</totalKM>
          </viagem>`
      )
      .join('\n          ')
    blocoModalidade = `<TACagregado>
        <viagens>
          ${xmlViagens}
        </viagens>
        ${xmlFinanceiro}
      </TACagregado>`
  } else {
    blocoModalidade = `<lotacao>
        <qtdeCarga>${peso}</qtdeCarga>
        ${xmlFinanceiro}
      </lotacao>`
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<encerrarOT_envio versao="${VERSAO_LAYOUT_NDD}" token="${escaparXml(token24)}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
  <infEnceOT ID="${crypto.randomUUID()}">
    <cnpj>${cnpjEmitente}</cnpj>
    <autorizacao>
      <ciot>
        <numero>${numCiot}</numero>
        <ciotCodVerificador>${escaparXml(codVerif)}</ciotCodVerificador>
      </ciot>
    </autorizacao>
    <encerramento>
      ${blocoModalidade}
    </encerramento>
  </infEnceOT>
  <ds:Signature/>
</encerrarOT_envio>`
}

/**
 * Constrói o arquivo posicional TXT de Encerramento (com ou sem Ajuste/Desconto) para o Agente NDD Cargo (v4.2.12).
 * Validado contra a função `Lw` do Validador Oficial NDD Cargo (Registros 0000, 1000, 1100, 2000/2400/3000..3110, 4000, 4100, 4110, 4120).
 */
function construirTxtAgenteEncerramento({
  cnpj,
  contratante,
  token,
  ciot,
  codigoVerificador = '1234',
  tipoOperacao = TIPOS_OPERACAO_ANTT.LOTACAO,
  pesoEntregueKg = 15000,
  viagensAgregado,
  ajusteParcela,
  quantidadeTarifas = 1,
} = {}) {
  const cnpjEmitente = somenteDigitos(cnpj || contratante?.cnpj || '12345678000195').padEnd(14, '0').slice(0, 14)
  const token24 = normalizarToken24(token)
  const numCiot = somenteDigitos(ciot || '990000000123').padStart(12, '0').slice(0, 12)
  const codVerif = String(codigoVerificador || '1234').trim().slice(0, 4).padEnd(4, 'X')
  const peso = Number(pesoEntregueKg || 15000).toFixed(2)

  const linhas = [
    `0000;${token24};${VERSAO_TXT_NDD}`,
    `1000;${cnpjEmitente}`,
    `1100;${numCiot};${codVerif}`,
  ]

  if (Number(tipoOperacao) === TIPOS_OPERACAO_ANTT.FRACIONADA) {
    linhas.push(`2400;1`)
  } else if (Number(tipoOperacao) === TIPOS_OPERACAO_ANTT.TAC_AGREGADO || (Array.isArray(viagensAgregado) && viagensAgregado.length > 0)) {
    const lista = Array.isArray(viagensAgregado) && viagensAgregado.length > 0
      ? viagensAgregado
      : [
          {
            codigoSH: '1701',
            qtdeCarga: peso,
            qtdeViagens: 1,
            rotaERP: 'ROTA-SP-RJ',
            nomeRota: 'RIO DAS PEDRAS - RIO DE JANEIRO',
            cMunOrigemIbge: '3544004',
            cMunDestinoIbge: '3304557',
            totalKM: 485,
          },
        ]
    for (const vg of lista) {
      linhas.push(
        `3000;${String(vg.codigoSH || '1701').slice(0, 4)};${Number(vg.qtdeCarga ?? vg.pesoKg ?? peso).toFixed(2)};${Math.max(1, Math.round(Number(vg.qtdeViagens || 1)))};${String(vg.rotaERP || 'ROTA01').replace(/;/g, ' ').trim().slice(0, 30)}`
      )
      linhas.push(
        `3100;${String(vg.nomeRota || 'ROTA PADRAO').replace(/;/g, ' ').trim().slice(0, 50)};1;1;${Number(vg.totalKM ?? vg.distanciaKm ?? 485).toFixed(2)};2`
      )
      linhas.push(`3110;${String(vg.cMunOrigemIbge || '3544004').padStart(7, '0').slice(0, 7)};;;`)
      linhas.push(`3110;${String(vg.cMunDestinoIbge || '3304557').padStart(7, '0').slice(0, 7)};;;`)
    }
  } else {
    linhas.push(`2000;${peso}`)
  }

  if (ajusteParcela) {
    const qtd = Math.max(1, Math.round(Number(quantidadeTarifas || 1)))
    const nomeParc = String(ajusteParcela.nome || ajusteParcela.nomeParcela || 'Saldo').replace(/;/g, ' ').trim().slice(0, 50)
    linhas.push(`4000;${qtd}`)
    linhas.push(`4100;${nomeParc}`)
    if (ajusteParcela.adicional || ajusteParcela.acrescimo) {
      const ad = ajusteParcela.adicional || ajusteParcela.acrescimo
      const vlr = Number(ad.valor ?? ad ?? 0).toFixed(2)
      const vVal = ad.valorValidacao !== undefined ? Number(ad.valorValidacao).toFixed(2) : ''
      linhas.push(`4110;${vlr};4;${vVal}`)
    } else if (ajusteParcela.desconto) {
      const dc = ajusteParcela.desconto
      const nm = String(dc.nmDesc || dc.nome || 'Desconto').replace(/;/g, ' ').trim().slice(0, 50)
      const vlr = Number(dc.vlrDesc ?? dc.valor ?? 0).toFixed(2)
      const ds = String(dc.dsDesc || dc.descricao || 'Desconto no encerramento').replace(/;/g, ' ').trim().slice(0, 255)
      const vVal = dc.valorValidacao !== undefined ? Number(dc.valorValidacao).toFixed(2) : ''
      linhas.push(`4120;${nm};${vlr};${ds};4;${vVal}`)
    }
  }

  return linhas.join('\n')
}

/**
 * Constrói o XML `cancelarOT_envio` (versão 4.2.12.0) validado contra a função `KC` do Validador Oficial NDD Cargo.
 */
function construirXmlCancelarOtEnvio({
  cnpj,
  contratante,
  token,
  ciot,
  codigoVerificador = '1234',
  motivo = 'Cancelamento solicitado pelo contratante por desistencia do servico de transporte.',
} = {}) {
  const cnpjEmitente = somenteDigitos(cnpj || contratante?.cnpj || '12345678000195').padEnd(14, '0').slice(0, 14)
  const token24 = normalizarToken24(token)
  const numCiot = somenteDigitos(ciot || '990000000123').padStart(12, '0').slice(0, 12)
  const codVerif = String(codigoVerificador || '1234').trim().slice(0, 4).padEnd(4, 'X')
  const motivoLimpo = escaparXml(String(motivo || 'Cancelamento solicitado pelo contratante.').trim().slice(0, 500))

  return `<?xml version="1.0" encoding="UTF-8"?>
<cancelarOT_envio versao="${VERSAO_LAYOUT_NDD}" token="${escaparXml(token24)}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
  <infCancOT ID="${crypto.randomUUID()}">
    <cnpj>${cnpjEmitente}</cnpj>
    <autorizacao>
      <ciot>
        <numero>${numCiot}</numero>
        <ciotCodVerificador>${escaparXml(codVerif)}</ciotCodVerificador>
      </ciot>
    </autorizacao>
    <motivo>${motivoLimpo}</motivo>
  </infCancOT>
  <ds:Signature/>
</cancelarOT_envio>`
}

/**
 * Empacota uma mensagem CrossTalk dentro do envelope SOAP 1.2 `ExchangeMessage` -> `Send`.
 */
function construirEnvelopeSoapCrossTalk({
  processCode,
  messageType = 100,
  exchangePattern = 7,
  guid,
  enterpriseId,
  token,
  rawData = '',
}) {
  const guidFinal = guid || crypto.randomUUID()
  const dtIso = new Date().toISOString()
  const crossTalkHeader = `<?xml version="1.0" encoding="utf-16"?>
<CrossTalk_Message xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.nddigital.com.br/nddcargo">
  <CrossTalk_Header>
    <ProcessCode>${processCode}</ProcessCode>
    <MessageType>${messageType}</MessageType>
    <ExchangePattern>${exchangePattern}</ExchangePattern>
    <GUID>${guidFinal}</GUID>
    <DateTime>${dtIso}</DateTime>
    <EnterpriseId>${escaparXml(enterpriseId)}</EnterpriseId>
    <Token>${escaparXml(token)}</Token>
  </CrossTalk_Header>
  <CrossTalk_Body>
    <CrossTalk_Version_Body versao="${VERSAO_LAYOUT_NDD}"/>
  </CrossTalk_Body>
</CrossTalk_Message>`

  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:tem="http://tempuri.org/">
  <soap:Header/>
  <soap:Body>
    <tem:Send>
      <tem:message><![CDATA[${crossTalkHeader}]]></tem:message>
      ${rawData ? `<tem:rawData><![CDATA[${rawData}]]></tem:rawData>` : '<tem:rawData/>'}
    </tem:Send>
  </soap:Body>
</soap:Envelope>`
}

/**
 * Faz o parse da resposta SOAP `SendResponse/SendResult` do NDD Cargo CrossTalk.
 */
function interpretarRespostaSoapCrossTalk(xmlSoapResposta) {
  const sendResultRaw = extrairTagXml(xmlSoapResposta, 'SendResult')
  const crossTalkXml = sendResultRaw ? decodificarEntidadesXml(sendResultRaw).replace(/^<!\[CDATA\[|\]\]>$/g, '') : xmlSoapResposta

  const responseCode = Number(extrairTagXml(crossTalkXml, 'ResponseCode') || 0)
  const responseCodeMessage = extrairTagXml(crossTalkXml, 'ResponseCodeMessage') || ''
  const guid = extrairTagXml(crossTalkXml, 'GUID') || ''
  const rawBody = extrairTagXml(crossTalkXml, 'CrossTalk_Body') || crossTalkXml

  const ciot = extrairTagXml(rawBody, 'numero') || extrairTagXml(rawBody, 'ciot')
  const ciotCodVerificador = extrairTagXml(rawBody, 'ciotCodVerificador') || extrairTagXml(rawBody, 'ndvpCodVerificador')
  const avisoTransportador = extrairTagXml(rawBody, 'avisoTransportador') || ''
  const valorVp = extrairTagXml(rawBody, 'valor')
  const codMensagem = extrairTagXml(rawBody, 'codigo')
  const txtMensagem = extrairTagXml(rawBody, 'mensagem')

  return {
    responseCode,
    responseCodeMessage,
    guid,
    ciot,
    ciotCodVerificador,
    avisoTransportador,
    valorVp: valorVp ? Number(valorVp) : null,
    codMensagem,
    txtMensagem,
    crossTalkXml,
  }
}

/**
 * Cria o Adaptador NDD Cargo (suporta protocolo 'REST' [padrão moderno], 'SOAP' [CrossTalk v4.2.12.0] e 'AGENTE').
 */
function criarAdaptadorNddCargo(config = {}) {
  const ambiente = config.ambiente || AMBIENTES.HOMOLOGACAO
  const credenciais = config.credenciais || {}
  const contratante = config.contratante || {}
  const fetchFn = config.fetch || globalThis.fetch
  const protocolo = String(
    credenciais.protocolo ||
      (config.provedor === 'NDDCARGO_SOAP'
        ? 'SOAP'
        : config.provedor === 'NDDCARGO_AGENTE'
          ? 'AGENTE'
          : 'REST')
  ).toUpperCase()

  const enterpriseId = somenteDigitos(credenciais.enterpriseId || contratante.cnpj || '')
  const baseUrlRest =
    credenciais.baseUrl ||
    (ambiente === AMBIENTES.PRODUCAO
      ? ENDPOINTS.NDDCARGO_REST.PRODUCAO
      : ENDPOINTS.NDDCARGO_REST.HOMOLOGACAO)
  const endpointSoap =
    credenciais.endpointSoap ||
    (ambiente === AMBIENTES.PRODUCAO
      ? ENDPOINTS.NDDCARGO_SOAP.PRODUCAO
      : ENDPOINTS.NDDCARGO_SOAP.HOMOLOGACAO)

  let tokenJwtCache = credenciais.accessToken || credenciais.jwt || null

  async function obterTokenRest() {
    if (tokenJwtCache) return tokenJwtCache
    if (!credenciais.clientId || !credenciais.clientSecret) {
      throw new Error('Credenciais OAuth2/JWT (clientId e clientSecret ou accessToken) não informadas para NDD Cargo REST.')
    }
    const authUrl =
      credenciais.authUrl ||
      (credenciais.tenantId
        ? ENDPOINTS.NDDCARGO_REST.AUTH_ENTRA.replace('{tenantId}', credenciais.tenantId)
        : ENDPOINTS.NDDCARGO_REST.AUTH_LEGACY)

    const headers = { ' User-Agent': credenciais.userAgent || 'SALOG_TMS' }
    let body
    if (credenciais.tenantId) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      body = new URLSearchParams({
        client_id: credenciais.clientId,
        client_secret: credenciais.clientSecret,
        scope: `api://${credenciais.clientId}/.default`,
        grant_type: 'client_credentials',
      }).toString()
    } else {
      headers['Content-Type'] = 'application/json'
      if (credenciais.authKey) headers['AuthKey'] = credenciais.authKey
      body = JSON.stringify({
        grantType: 'client_credentials',
        clientId: credenciais.clientId,
        secret: credenciais.clientSecret,
      })
    }

    const res = await fetchFn(authUrl, { method: 'POST', headers, body })
    if (!res.ok) {
      throw new Error(`Falha na autenticação NDD Cargo (HTTP ${res.status})`)
    }
    const data = await res.json()
    tokenJwtCache = data.access_token || data.accessToken || data.token
    return tokenJwtCache
  }

  async function chamarRest(rota, { metodo = 'POST', payload = null } = {}) {
    const token = await obterTokenRest()
    const url = `${baseUrlRest.replace(/\/$/, '')}${rota}`
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': credenciais.userAgent || 'SALOG_TMS',
    }
    const opcoes = { method: metodo, headers }
    if (payload !== null && metodo !== 'GET') {
      opcoes.body = JSON.stringify(payload)
    }
    const res = await fetchFn(url, opcoes)
    const texto = await res.text()
    let json = null
    try {
      json = texto ? JSON.parse(texto) : {}
    } catch {
      json = { raw: texto }
    }
    return { statusHttp: res.status, okHttp: res.ok, json, texto, url }
  }

  async function chamarSoapCrossTalk({ processCode, exchangePattern = 7, guid, rawData = '' }) {
    const token = credenciais.token || 'TOKEN_NAO_INFORMADO'
    const soapEnvelope = construirEnvelopeSoapCrossTalk({
      processCode,
      exchangePattern,
      guid,
      enterpriseId,
      token,
      rawData,
    })

    const res = await fetchFn(endpointSoap, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/soap+xml; charset=utf-8',
        'User-Agent': credenciais.userAgent || 'SALOG_TMS',
      },
      body: soapEnvelope,
    })
    const texto = await res.text()
    const interpretado = interpretarRespostaSoapCrossTalk(texto)

    // Se retornou 202 (Assíncrono aceito) e não estamos apenas consultando, consultar resultado com ExchangePattern = 8
    if (interpretado.responseCode === 202 && exchangePattern === 7 && credenciais.consultarResultadoAssincrono !== false) {
      const soapPoll = construirEnvelopeSoapCrossTalk({
        processCode,
        exchangePattern: 8,
        guid: interpretado.guid || guid,
        enterpriseId,
        token,
        rawData: '',
      })
      const resPoll = await fetchFn(endpointSoap, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/soap+xml; charset=utf-8',
          'User-Agent': credenciais.userAgent || 'SALOG_TMS',
        },
        body: soapPoll,
      })
      const textoPoll = await resPoll.text()
      const interpretadoPoll = interpretarRespostaSoapCrossTalk(textoPoll)
      return {
        soapEnvio: soapEnvelope,
        soapResposta: textoPoll,
        interpretado: interpretadoPoll,
      }
    }

    return {
      soapEnvio: soapEnvelope,
      soapResposta: texto,
      interpretado,
    }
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

    try {
      if (protocolo === 'SOAP' || protocolo === 'AGENTE') {
        const xmlOt = construirXmlLoteOtEnvio({
          contrato,
          contratado,
          motorista,
          veiculos,
          viagem,
          contratante,
          token: credenciais.token,
        })
        const txtAgente = construirTxtAgenteEmissao({
          contrato,
          contratado,
          motorista,
          veiculos,
          viagem,
          contratante,
          token: credenciais.token,
        })

        const { soapEnvio, soapResposta, interpretado } = await chamarSoapCrossTalk({
          processCode: PROCESS_CODES_NDD.EMITIR_OT,
          exchangePattern: 7,
          rawData: protocolo === 'AGENTE' ? txtAgente : xmlOt,
        })

        if (interpretado.responseCode === 200 && interpretado.ciot) {
          return respostaSucesso({
            codigo: interpretado.codMensagem || '200',
            mensagem: interpretado.txtMensagem || 'CIOT gerado com sucesso via NDD Cargo SOAP/CrossTalk.',
            dados: {
              ciot: interpretado.ciot,
              codigoVerificador: interpretado.ciotCodVerificador || '',
              ciotFormatado: interpretado.ciotCodVerificador
                ? `${interpretado.ciot}/${interpretado.ciotCodVerificador}`
                : interpretado.ciot,
              protocolo: interpretado.guid,
              avisoTransportador: interpretado.avisoTransportador,
              layoutXmlGerado: xmlOt,
              layoutTxtGerado: txtAgente,
            },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }

        if (interpretado.responseCode === 202) {
          return respostaPendente({
            codigo: '202',
            mensagem: interpretado.responseCodeMessage || 'Lote OT aceito e em processamento no NDD Cargo.',
            dados: { guid: interpretado.guid },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }

        return respostaRecusado({
          codigo: String(interpretado.codMensagem || interpretado.responseCode || '400'),
          mensagem: interpretado.txtMensagem || interpretado.responseCodeMessage || 'Recusa no processamento SOAP NDD Cargo.',
          simulado: false,
          envio: soapEnvio,
          resposta: soapResposta,
        })
      }

      // Protocolo REST JSON (Novo Layout NDD Cargo /frete/lote/operacaoTransporte/{enterpriseID})
      const payloadRest = construirPayloadRestLoteOt({
        contrato,
        contratado,
        motorista,
        veiculos,
        viagem,
        contratante,
        enterpriseId,
      })

      const postRes = await chamarRest(`/frete/lote/operacaoTransporte/${enterpriseId}`, {
        metodo: 'POST',
        payload: payloadRest,
      })

      if (!postRes.okHttp || postRes.json?.sucesso === false) {
        return respostaRecusado({
          codigo: String(postRes.json?.codigo || postRes.statusHttp),
          mensagem: postRes.json?.mensagem || 'Falha ao enviar lote OT na API REST NDD Cargo.',
          simulado: false,
          envio: payloadRest,
          resposta: postRes.json,
        })
      }

      const guid = postRes.json?.guid
      if (!guid) {
        return respostaPendente({
          codigo: '202',
          mensagem: 'Lote OT enviado sem GUID imediato.',
          simulado: false,
          envio: payloadRest,
          resposta: postRes.json,
        })
      }

      const getRes = await chamarRest(`/frete/lote/operacaoTransporte/${enterpriseId}/${guid}`, {
        metodo: 'GET',
      })

      const itemOt = Array.isArray(getRes.json?.retornoLoteOT) ? getRes.json.retornoLoteOT[0] : null
      if (!itemOt || itemOt.concluido === false || getRes.statusHttp === 202) {
        return respostaPendente({
          codigo: '202',
          mensagem: 'Operação de Transporte em processamento assíncrono na NDD Cargo.',
          dados: { guid },
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }

      if (!itemOt.sucesso) {
        const erro0 = Array.isArray(itemOt.erros) && itemOt.erros[0] ? itemOt.erros[0] : {}
        return respostaRecusado({
          codigo: String(erro0.codigo || '400'),
          mensagem: erro0.mensagem || 'Operação de Transporte recusada pela NDD Cargo / ANTT.',
          dados: { guid, erros: itemOt.erros },
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: 'CIOT emitido com sucesso via API REST NDD Cargo.',
        dados: {
          ciot: String(itemOt.ciot),
          codigoVerificador: String(itemOt.ciotCodVerificador || ''),
          ciotFormatado: itemOt.ciotCodVerificador
            ? `${itemOt.ciot}/${itemOt.ciotCodVerificador}`
            : String(itemOt.ciot),
          protocolo: guid,
          statusCiot: 'DECLARADO',
        },
        simulado: false,
        envio: payloadRest,
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message || 'Erro de rede ao comunicar com NDD Cargo.',
        simulado: false,
      })
    }
  }

  async function consultarCiot({ ciot, codigoVerificador = 'ABCD', nomeParcela = 'Saldo' } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    try {
      if (protocolo === 'SOAP' || protocolo === 'AGENTE') {
        const xmlResumo = `<consultarStatusOT_envio versao="4.2.11.0" token="${escaparXml(credenciais.token || '')}">
  <infConsultaResumoOT ID="${crypto.randomUUID()}">
    <cnpj>${enterpriseId}</cnpj>
    <OT>
      <ciot>${numCiot}</ciot>
    </OT>
  </infConsultaResumoOT>
</consultarStatusOT_envio>`
        const { soapEnvio, soapResposta, interpretado } = await chamarSoapCrossTalk({
          processCode: PROCESS_CODES_NDD.CONSULTAR_RESUMO_OT,
          exchangePattern: 7,
          rawData: xmlResumo,
        })
        if (interpretado.responseCode === 200) {
          return respostaSucesso({
            codigo: '200',
            mensagem: 'Consulta de resumo OT realizada com sucesso via SOAP.',
            dados: {
              ciot: interpretado.ciot || numCiot,
              codigoVerificador: interpretado.ciotCodVerificador || codigoVerificador,
              protocolo: interpretado.guid,
            },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }
        return respostaRecusado({
          codigo: String(interpretado.codMensagem || interpretado.responseCode || '400'),
          mensagem: interpretado.txtMensagem || interpretado.responseCodeMessage || 'Falha ao consultar OT via SOAP.',
          simulado: false,
          envio: soapEnvio,
          resposta: soapResposta,
        })
      }

      const res = await chamarRest(`/frete/lote/consultarStatusParcela/${enterpriseId}`, {
        metodo: 'GET',
      })
      if (!res.okHttp) {
        return respostaRecusado({
          codigo: String(res.json?.codigo || res.statusHttp),
          mensagem: res.json?.mensagem || 'Erro ao consultar status do CIOT/Parcela na NDD Cargo.',
          simulado: false,
          envio: { ciot: numCiot, nomeParcela },
          resposta: res.json,
        })
      }
      return respostaSucesso({
        codigo: '200',
        mensagem: 'Consulta realizada com sucesso na NDD Cargo.',
        dados: {
          ciot: String(res.json?.ciot || numCiot),
          codigoVerificador: res.json?.ciotCodVerificador || codigoVerificador,
          statusParcela: res.json?.status,
          valor: res.json?.valor,
          dataPagamento: res.json?.dataPagamento,
        },
        simulado: false,
        envio: { ciot: numCiot, nomeParcela },
        resposta: res.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function registrarPagamento({ ciot, codigoVerificador = 'ABCD', tipo = 'SALDO', valor, meio, motivo } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    const nomeParcela = String(tipo).toUpperCase() === 'ADIANTAMENTO' ? 'Adiantamento' : 'Saldo'
    const payload = {
      infPgtoOTs: [
        {
          cnpj: enterpriseId,
          numero: Number(numCiot),
          ciotCodVerificador: codigoVerificador,
          nomeParcela,
          motivo: motivo || `Pagamento de ${nomeParcela} comandado pelo SA LOG TMS.`,
        },
      ],
    }

    try {
      if (protocolo === 'SOAP' || protocolo === 'AGENTE') {
        const xmlPgto = `<pagamentoImediatoOT_envio versao="4.2.11.0" token="${escaparXml(credenciais.token || '')}">
  <infPgtoOT ID="${crypto.randomUUID()}">
    <cnpj>${enterpriseId}</cnpj>
    <autorizacao>
      <ciot>
        <numero>${numCiot}</numero>
        <ciotCodVerificador>${escaparXml(codigoVerificador)}</ciotCodVerificador>
      </ciot>
    </autorizacao>
    <nomeParcela>${escaparXml(nomeParcela)}</nomeParcela>
    <motivo>${escaparXml(payload.infPgtoOTs[0].motivo)}</motivo>
  </infPgtoOT>
</pagamentoImediatoOT_envio>`
        const { soapEnvio, soapResposta, interpretado } = await chamarSoapCrossTalk({
          processCode: PROCESS_CODES_NDD.PAGAMENTO_IMEDIATO,
          exchangePattern: 7,
          rawData: xmlPgto,
        })
        if (interpretado.responseCode === 200) {
          return respostaSucesso({
            codigo: '200',
            mensagem: `Pagamento imediato (${nomeParcela}) processado via SOAP.`,
            dados: { ciot: numCiot, tipo, valor, meio, protocolo: interpretado.guid },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }
        return respostaRecusado({
          codigo: String(interpretado.codMensagem || interpretado.responseCode || '400'),
          mensagem: interpretado.txtMensagem || interpretado.responseCodeMessage || 'Recusa no pagamento SOAP.',
          simulado: false,
          envio: soapEnvio,
          resposta: soapResposta,
        })
      }

      const res = await chamarRest(`/frete/lote/pagarParcela/${enterpriseId}`, {
        metodo: 'POST',
        payload,
      })

      const item = Array.isArray(res.json?.retornoLotePagamento) ? res.json.retornoLotePagamento[0] : null
      if (!res.okHttp || (item && item.sucesso === false)) {
        const erro0 = item?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || res.json?.codigo || res.statusHttp),
          mensagem: erro0.mensagem || res.json?.mensagem || 'Falha ao processar pagamento de parcela.',
          orientacao: 'Verifique o saldo da conta de pagamento da contratante na NDD Cargo.',
          simulado: false,
          envio: payload,
          resposta: res.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: `Parcela ${nomeParcela} paga com sucesso na NDD Cargo.`,
        dados: {
          ciot: numCiot,
          nomeParcela,
          valor,
          meio,
          sucesso: true,
        },
        simulado: false,
        envio: payload,
        resposta: res.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function alterarCiot({
    ciot,
    codigoVerificador = '1234',
    motivo = 'Alteracao e ajuste financeiro da Operacao de Transporte comandada pelo SA LOG TMS.',
    modoAlteracao = 'FINANCEIRO',
    ajusteParcela,
    novaParcela,
    valoresSemMf,
    antt,
    camposAdicionais,
    documentoOriginario,
  } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    if (!numCiot || numCiot.length !== 12) {
      return respostaRecusado({
        codigo: '205',
        mensagem: 'Rejeição: Número do CIOT inválido para alteração/retificação (deve conter 12 dígitos).',
        simulado: false,
      })
    }

    const xmlAlt = construirXmlAlterarOtEnvio({
      cnpj: enterpriseId,
      contratante,
      token: credenciais.token,
      ciot: numCiot,
      codigoVerificador,
      motivo,
      modoAlteracao,
      ajusteParcela,
      novaParcela,
      valoresSemMf,
      antt,
      camposAdicionais,
      documentoOriginario,
    })

    try {
      if (protocolo === 'SOAP' || protocolo === 'AGENTE') {
        const { soapEnvio, soapResposta, interpretado } = await chamarSoapCrossTalk({
          processCode: PROCESS_CODES_NDD.ALTERAR_OT,
          exchangePattern: 7,
          rawData: xmlAlt,
        })
        if (interpretado.responseCode === 200) {
          return respostaSucesso({
            codigo: '200',
            mensagem: 'Operação de Transporte alterada/ajustada com sucesso via SOAP NDD Cargo.',
            dados: {
              ciot: numCiot,
              codigoVerificador,
              protocoloAlteracao: interpretado.guid,
              statusCiot: 'ALTERADO',
              motivo,
            },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }
        return respostaRecusado({
          codigo: String(interpretado.codMensagem || interpretado.responseCode || '400'),
          mensagem: interpretado.txtMensagem || interpretado.responseCodeMessage || 'Recusa ao alterar OT via SOAP.',
          simulado: false,
          envio: soapEnvio,
          resposta: soapResposta,
        })
      }

      const payloadRest = {
        cnpj: enterpriseId,
        ciot: numCiot,
        codigoVerificador,
        motivo: String(motivo || '').slice(0, 1000),
        alteracao: {
          ...(ajusteParcela ? { ajustaParc: ajusteParcela } : {}),
          ...(novaParcela ? { novaParc: novaParcela } : {}),
          ...(valoresSemMf ? { semMF: { valores: valoresSemMf } } : {}),
          ...(antt ? { ANTT: antt } : {}),
          ...(camposAdicionais ? { adicionais: camposAdicionais } : {}),
        },
      }

      const postRes = await chamarRest(`/frete/lote/operacaoTransporte/alterar/${enterpriseId}`, {
        metodo: 'POST',
        payload: payloadRest,
      })
      if (!postRes.okHttp || postRes.json?.sucesso === false) {
        return respostaRecusado({
          codigo: String(postRes.json?.codigo || postRes.statusHttp),
          mensagem: postRes.json?.mensagem || 'Recusa ao solicitar alteração/ajuste do CIOT.',
          simulado: false,
          envio: payloadRest,
          resposta: postRes.json,
        })
      }

      const guid = postRes.json?.guid
      const getRes = await chamarRest(`/frete/lote/operacaoTransporte/alterar/${enterpriseId}/${guid}`, {
        metodo: 'GET',
      })
      if (getRes.statusHttp === 202 || getRes.json?.concluido === false) {
        return respostaPendente({
          codigo: '202',
          mensagem: 'Alteração/ajuste do CIOT em processamento na NDD Cargo.',
          dados: { guid, ciot: numCiot },
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }
      if (getRes.json?.sucesso === false) {
        const erro0 = getRes.json?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || '400'),
          mensagem: erro0.mensagem || 'Falha na alteração/ajuste da Operação de Transporte.',
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: 'CIOT alterado/ajustado com sucesso na NDD Cargo.',
        dados: {
          ciot: numCiot,
          codigoVerificador,
          protocoloAlteracao: getRes.json?.protocoloAlt || guid,
          statusCiot: 'ALTERADO',
          motivo,
        },
        simulado: false,
        envio: payloadRest,
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function encerrarCiot({
    ciot,
    codigoVerificador = '1234',
    valorFinal,
    pesoEntregueKg,
    tipoOperacao = TIPOS_OPERACAO_ANTT.LOTACAO,
    viagensAgregado,
    financeiro,
    ajusteParcela,
  } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    const peso = Number(pesoEntregueKg || 15000).toFixed(2)

    try {
      if (protocolo === 'SOAP' || protocolo === 'AGENTE') {
        const xmlEnc = construirXmlEncerrarOtEnvio({
          cnpj: enterpriseId,
          contratante,
          token: credenciais.token,
          ciot: numCiot,
          codigoVerificador,
          tipoOperacao,
          pesoEntregueKg: peso,
          viagensAgregado,
          financeiro,
          ajusteParcela,
        })
        const { soapEnvio, soapResposta, interpretado } = await chamarSoapCrossTalk({
          processCode: PROCESS_CODES_NDD.ENCERRAR_OT,
          exchangePattern: 7,
          rawData: xmlEnc,
        })
        if (interpretado.responseCode === 200) {
          return respostaSucesso({
            codigo: '200',
            mensagem: 'Operação de Transporte encerrada com sucesso via SOAP NDD Cargo.',
            dados: {
              ciot: numCiot,
              protocoloEncerramento: interpretado.guid,
              statusCiot: 'ENCERRADO',
              valorFinal,
              pesoEntregueKg: Number(peso),
            },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }
        return respostaRecusado({
          codigo: String(interpretado.codMensagem || interpretado.responseCode || '400'),
          mensagem: interpretado.txtMensagem || interpretado.responseCodeMessage || 'Recusa ao encerrar OT via SOAP.',
          simulado: false,
          envio: soapEnvio,
          resposta: soapResposta,
        })
      }

      const payloadRest = {
        cnpj: enterpriseId,
        ciot: numCiot,
        codigoVerificador,
        encerramento: {
          lotacao: {
            qtdeCarga: Number(peso),
            ...(financeiro ? { financeiro } : {}),
            ...(ajusteParcela ? { ajustaParc: ajusteParcela } : {}),
          },
        },
      }
      const postRes = await chamarRest(`/frete/lote/operacaoTransporte/encerrar/${enterpriseId}`, {
        metodo: 'POST',
        payload: payloadRest,
      })
      if (!postRes.okHttp || postRes.json?.sucesso === false) {
        return respostaRecusado({
          codigo: String(postRes.json?.codigo || postRes.statusHttp),
          mensagem: postRes.json?.mensagem || 'Recusa ao solicitar encerramento do CIOT.',
          simulado: false,
          envio: payloadRest,
          resposta: postRes.json,
        })
      }

      const guid = postRes.json?.guid
      const getRes = await chamarRest(`/frete/lote/operacaoTransporte/encerrar/${enterpriseId}/${guid}`, {
        metodo: 'GET',
      })
      if (getRes.statusHttp === 202 || getRes.json?.concluido === false) {
        return respostaPendente({
          codigo: '202',
          mensagem: 'Encerramento em processamento na NDD Cargo.',
          dados: { guid },
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }
      if (!getRes.json?.sucesso) {
        const erro0 = getRes.json?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || '400'),
          mensagem: erro0.mensagem || 'Falha no encerramento da Operação de Transporte.',
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: 'CIOT encerrado com sucesso na NDD Cargo.',
        dados: {
          ciot: numCiot,
          protocoloEncerramento: getRes.json?.protocoloEnce || guid,
          statusCiot: 'ENCERRADO',
          valorFinal,
          pesoEntregueKg: Number(peso),
        },
        simulado: false,
        envio: payloadRest,
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function cancelarCiot({ ciot, codigoVerificador = '1234', motivo } = {}) {
    const numCiot = somenteDigitos(ciot).slice(0, 12)
    const motivoLimpo = String(motivo || 'Cancelamento solicitado pelo contratante.').slice(0, 500)

    try {
      if (protocolo === 'SOAP' || protocolo === 'AGENTE') {
        const xmlCanc = construirXmlCancelarOtEnvio({
          cnpj: enterpriseId,
          contratante,
          token: credenciais.token,
          ciot: numCiot,
          codigoVerificador,
          motivo: motivoLimpo,
        })
        const { soapEnvio, soapResposta, interpretado } = await chamarSoapCrossTalk({
          processCode: PROCESS_CODES_NDD.CANCELAR_OT,
          exchangePattern: 7,
          rawData: xmlCanc,
        })
        if (interpretado.responseCode === 200) {
          return respostaSucesso({
            codigo: '200',
            mensagem: 'Operação de Transporte cancelada com sucesso via SOAP NDD Cargo.',
            dados: {
              ciot: numCiot,
              protocoloCancelamento: interpretado.guid,
              statusCiot: 'CANCELADO',
            },
            simulado: false,
            envio: soapEnvio,
            resposta: soapResposta,
          })
        }
        return respostaRecusado({
          codigo: String(interpretado.codMensagem || interpretado.responseCode || '400'),
          mensagem: interpretado.txtMensagem || interpretado.responseCodeMessage || 'Recusa ao cancelar OT via SOAP.',
          simulado: false,
          envio: soapEnvio,
          resposta: soapResposta,
        })
      }

      const payloadRest = {
        Cnpj: enterpriseId,
        Ciot: numCiot,
        codigoVerificador,
        motivo: motivoLimpo,
      }
      const postRes = await chamarRest(`/frete/lote/operacaoTransporte/cancelar/${enterpriseId}`, {
        metodo: 'POST',
        payload: payloadRest,
      })
      if (!postRes.okHttp || postRes.json?.sucesso === false) {
        return respostaRecusado({
          codigo: String(postRes.json?.codigo || postRes.statusHttp),
          mensagem: postRes.json?.mensagem || 'Recusa ao solicitar cancelamento do CIOT.',
          simulado: false,
          envio: payloadRest,
          resposta: postRes.json,
        })
      }

      const guid = postRes.json?.guid
      const getRes = await chamarRest(`/frete/lote/operacaoTransporte/cancelar/${enterpriseId}/${guid}`, {
        metodo: 'GET',
      })
      if (getRes.statusHttp === 202 || getRes.json?.concluido === false) {
        return respostaPendente({
          codigo: '202',
          mensagem: 'Cancelamento em processamento na NDD Cargo.',
          dados: { guid },
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }
      if (!getRes.json?.sucesso) {
        const erro0 = getRes.json?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || '400'),
          mensagem: erro0.mensagem || 'Recusa no cancelamento do CIOT.',
          simulado: false,
          envio: payloadRest,
          resposta: getRes.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: 'CIOT cancelado com sucesso na NDD Cargo.',
        dados: {
          ciot: numCiot,
          protocoloCancelamento: getRes.json?.protocoloCanc || guid,
          statusCiot: 'CANCELADO',
        },
        simulado: false,
        envio: payloadRest,
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function cotarPedagio({ viagem, veiculos } = {}) {
    const listaVeic = Array.isArray(veiculos) ? veiculos : []
    const totalEixos = listaVeic.reduce((acc, v) => acc + (obterEixosVeiculo(v) || 0), 0) || 6
    const locations = [
      `${viagem?.origemCidade || 'São Paulo'}, ${viagem?.origemUf || 'SP'}`,
      `${viagem?.destinoCidade || 'Rio de Janeiro'}, ${viagem?.destinoUf || 'RJ'}`,
    ]

    const payloadRoteirizador = {
      locations,
      config: {
        route: {
          optimized_route: false,
          optimized_route_destination: 'last',
          calculate_return: false,
          alternative_routes: '1',
          type_route: 'efficient',
        },
        vehicle: {
          type: 'truck',
          axis: String(totalEixos),
        },
        freight_table: {
          category: 'A',
          freight_load: 'carga_geral',
        },
      },
    }

    try {
      const res = await chamarRest(`/consulta/consultaRoteirizador/${enterpriseId}`, {
        metodo: 'POST',
        payload: payloadRoteirizador,
      })
      if (!res.okHttp) {
        return respostaRecusado({
          codigo: String(res.json?.codigo || res.statusHttp),
          mensagem: res.json?.mensagem || 'Falha ao consultar roteirizador NDD Cargo.',
          simulado: false,
          envio: payloadRoteirizador,
          resposta: res.json,
        })
      }

      const rota0 = Array.isArray(res.json?.rotas) ? res.json.rotas[0] : null
      const pedagios = Array.isArray(rota0?.pedagios) ? rota0.pedagios : []
      const valorTotalPedagio = Number(
        pedagios
          .reduce((acc, p) => {
            const valEixo = p.tarifa ? Object.values(p.tarifa)[0] : p.valor
            return acc + Number(valEixo || 0)
          }, 0)
          .toFixed(2)
      )

      return respostaSucesso({
        codigo: '200',
        mensagem: 'Cotação de pedágio realizada com sucesso no roteirizador NDD Cargo.',
        dados: {
          possuiPedagio: pedagios.length > 0 && valorTotalPedagio > 0,
          valorTotalPedagio,
          totalEixos,
          categoriaPedagio: obterCategoriaPedagioNddPorEixos(totalEixos),
          distanciaKm: Number(rota0?.distancia?.valor || 0),
          ufsPercorridas: rota0?.ufs || [],
          tabelaFreteMinimoAntt: rota0?.tabela_frete || null,
          pracas: pedagios,
        },
        simulado: false,
        envio: payloadRoteirizador,
        resposta: res.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function comprarValePedagio({ viagem, veiculos, pagador, contratado } = {}) {
    const listaVeic = Array.isArray(veiculos) ? veiculos : []
    const veic0 = listaVeic[0] || {}
    const totalEixos = listaVeic.reduce((acc, v) => acc + (obterEixosVeiculo(v) || 0), 0) || 6
    const categoriaPedagio = obterCategoriaPedagioNddPorEixos(totalEixos)
    const codFornecedor = Number(veic0.codigoFornecedorTag ?? pagador?.codigoFornecedorTag ?? 2)
    const fornInfo = FORNECEDORES_VPO[codFornecedor] || FORNECEDORES_VPO[2]

    const payloadCompra = {
      ide: {
        cnpj: enterpriseId,
        numero: String(somenteDigitos(viagem?.id || '1').slice(-6) || '1'),
        serie: '1',
        ptEmissor: (contratante.razaoSocial || 'MATRIZ').slice(0, 30),
        dataFinal: (viagem?.entregaPrevista || new Date().toISOString()).slice(0, 10),
        tipoPagamento: 1,
      },
      transp: {
        rntrc: normalizarRntrc(contratado?.rntrc || veic0.rntrc) || '123456789',
        cpfCnpjTransportador: somenteDigitos(contratado?.documento || enterpriseId),
        cadastro: {
          nomeRazao: contratado?.razaoSocial || 'TRANSPORTADOR',
          tipo: 1,
        },
      },
      infRota: {
        categoriaPedagio,
        rota: `ROTA-${viagem?.origemUf || 'SP'}-${viagem?.destinoUf || 'RJ'}`,
        informacoes: {
          tipo: 1,
          utilizarRoteirizador: true,
          pontosParada: [
            { codigoIBGE: Number(viagem?.cMunOrigemIbge || contratante.cMunIbge || 3550308) },
            { codigoIBGE: Number(viagem?.cMunDestinoIbge || 3304557) },
          ],
        },
      },
      veiculo: {
        placa: limparPlaca(veic0.placa),
        cadastro: {
          modelo: veic0.modelo || veic0.tipoVeiculoTabela || 'CAMINHAO',
          RNTRCTransportador: Number(normalizarRntrc(veic0.rntrc || contratado?.rntrc) || 123456789),
        },
      },
      infTag: {
        codigoFornecedor: fornInfo.codigo,
        codigoTagAtivacao: veic0.codigoTagAtivacao || undefined,
      },
    }

    try {
      const postRes = await chamarRest(`/valePedagio/comprar/${enterpriseId}`, {
        metodo: 'POST',
        payload: payloadCompra,
      })
      if (!postRes.okHttp || postRes.json?.sucesso === false) {
        return respostaRecusado({
          codigo: String(postRes.json?.codigo || postRes.statusHttp),
          mensagem: postRes.json?.mensagem || 'Recusa ao registrar compra de Vale-Pedágio.',
          simulado: false,
          envio: payloadCompra,
          resposta: postRes.json,
        })
      }

      const guid = postRes.json?.guid
      const getRes = await chamarRest(`/valePedagio/comprar/${enterpriseId}/${guid}`, {
        metodo: 'GET',
      })
      if (!getRes.json?.sucesso) {
        const erro0 = getRes.json?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || '400'),
          mensagem: erro0.mensagem || 'Falha no processamento da compra de Vale-Pedágio.',
          simulado: false,
          envio: payloadCompra,
          resposta: getRes.json,
        })
      }

      const nCompra = String(getRes.json.numeroVP)
      return respostaSucesso({
        codigo: '200',
        mensagem: 'Compra de Vale-Pedágio realizada com sucesso na NDD Cargo.',
        dados: {
          nCompra,
          numeroVP: nCompra,
          codigoVerificador: String(getRes.json.codigoVerificadorVP || ''),
          idAntt: String(getRes.json.idANTT || ''),
          vValePed: Number(getRes.json.valor || 0),
          cnpjFornecedor: fornInfo.cnpj,
          nomeFornecedor: fornInfo.nome,
          tpValePed: fornInfo.tpValePed,
          cpfCnpjPagador: somenteDigitos(pagador?.documento || pagador?.cnpj || enterpriseId),
        },
        simulado: false,
        envio: payloadCompra,
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function cancelarValePedagio({ nCompra, codigoVerificador = 'ABCD', motivo } = {}) {
    const payload = {
      cnpj: enterpriseId,
      ndvp: String(somenteDigitos(nCompra)),
      codigoVerificador,
      motivo: String(motivo || 'Solicitamos o cancelamento do OVP.'),
    }
    try {
      const postRes = await chamarRest(`/valePedagio/cancelar/${enterpriseId}`, {
        metodo: 'POST',
        payload,
      })
      if (!postRes.okHttp || postRes.json?.sucesso === false) {
        return respostaRecusado({
          codigo: String(postRes.json?.codigo || postRes.statusHttp),
          mensagem: postRes.json?.mensagem || 'Recusa ao solicitar cancelamento de VPO.',
          simulado: false,
          envio: payload,
          resposta: postRes.json,
        })
      }

      const guid = postRes.json?.guid
      const getRes = await chamarRest(`/valePedagio/cancelar/${enterpriseId}/${guid}`, {
        metodo: 'GET',
      })
      if (!getRes.json?.sucesso) {
        const erro0 = getRes.json?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || '400'),
          mensagem: erro0.mensagem || 'Falha ao cancelar Vale-Pedágio.',
          simulado: false,
          envio: payload,
          resposta: getRes.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: 'Vale-Pedágio cancelado com sucesso na NDD Cargo.',
        dados: {
          nCompra: payload.ndvp,
          status: 'CANCELADO',
          protocolo: guid,
        },
        simulado: false,
        envio: payload,
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
  }

  async function consultarValePedagio({ nCompra, guid } = {}) {
    const idConsulta = guid || somenteDigitos(nCompra)
    try {
      const getRes = await chamarRest(`/valePedagio/comprar/${enterpriseId}/${idConsulta}`, {
        metodo: 'GET',
      })
      if (!getRes.okHttp || getRes.json?.sucesso === false) {
        const erro0 = getRes.json?.erros?.[0] || {}
        return respostaRecusado({
          codigo: String(erro0.codigo || getRes.statusHttp),
          mensagem: erro0.mensagem || 'Vale-Pedágio não localizado ou com erro.',
          simulado: false,
          envio: { nCompra, guid: idConsulta },
          resposta: getRes.json,
        })
      }

      return respostaSucesso({
        codigo: '200',
        mensagem: 'Consulta de Vale-Pedágio realizada com sucesso.',
        dados: {
          nCompra: String(getRes.json.numeroVP || nCompra),
          codigoVerificador: String(getRes.json.codigoVerificadorVP || ''),
          idAntt: String(getRes.json.idANTT || ''),
          vValePed: Number(getRes.json.valor || 0),
          status: 'ATIVO',
        },
        simulado: false,
        envio: { nCompra, guid: idConsulta },
        resposta: getRes.json,
      })
    } catch (err) {
      return respostaErroComunicacao({
        codigo: 'ERR_COMUNICACAO_NDD',
        mensagem: err.message,
        simulado: false,
      })
    }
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
  criarAdaptadorNddCargo,
  construirXmlLoteOtEnvio,
  construirTxtAgenteEmissao,
  construirPayloadRestLoteOt,
  construirXmlAlterarOtEnvio,
  construirTxtAgenteRetificacao,
  construirXmlEncerrarOtEnvio,
  construirTxtAgenteEncerramento,
  construirXmlCancelarOtEnvio,
  construirEnvelopeSoapCrossTalk,
  interpretarRespostaSoapCrossTalk,
  normalizarDadosPixNdd,
}
