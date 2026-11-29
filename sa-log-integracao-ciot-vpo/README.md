# `sa-log-integracao-ciot-vpo` — Módulo de Integração CIOT/PEF e Vale-Pedágio Obrigatório (VPO)

Módulo isolado, *stateless*, sem dependências externas (`zero-dependency`), escrito em **Node.js 20 (CommonJS)** para integração do **SA LOG TMS** com **IPEFs / FVPs** (**NDD Cargo v4.2.12.0** via API REST, WebService SOAP 1.2 CrossTalk e Agente Local TXT/XML) e com o WebService direto da **ANTT PEF v1.1** (Piso Mínimo de Frete — Portaria SUROC nº 6/2026 e MP nº 1.343/2026).

---

## 1. Tempestade de Ideias (Brainstorming) & Decisão de Arquitetura

Após análise integral do manual oficial da ANTT (`dcs_pef_v1-1.pdf` — *Documento de Contrato de Serviço - Pagamento Eletrônico de Frete - Versão Piso Mínimo de Frete v1.1*) e das documentações da **NDD Tech / NDD Cargo** para o novo layout 2026 (**v4.2.12.0**), mapeamos **4 caminhos técnicos possíveis** para o SA LOG:

### Comparativo das 4 Opções de Integração

| Critério | Opção A: NDD Cargo API REST (JSON) | Opção B: NDD Cargo WebService SOAP 1.2 (`ExchangeMessage` / XML v4.2.12.0) | Opção C: NDD Cargo Agente de Integração (TXT/XML v4.2.12) | Opção D: ANTT PEF Direto (REST v1.1) |
| :--- | :--- | :--- | :--- | :--- |
| **Autenticação** | OAuth2 (`client_credentials`) + Bearer JWT + `EnterpriseID` na URL + Header `User-Agent` obrigatório | Token de 24 caracteres + **Assinatura XML-DSig (ICP-Brasil A1)** na tag interna (`infLoteOT`, `infEncerrarOT`, etc.) + IP fixo liberado no WAF | Aplicativo Windows local da NDD monitorando pastas (`EnvLote_*.txt` ou `.xml` com cabeçalho `0000;token;4.2.12`) | Certificado Digital ICP-Brasil (mTLS / Token) **apenas para empresas homologadas como IPEF** ou embarcadores com regime especial |
| **Vale-Pedágio (VPO)** | **Sim** (`/consulta/consultaRoteirizador`, `/valePedagio/comprar`, `/valePedagio/cancelar`) | **Sim** (`ProcessCode` `2008`, `2021`, `1005`, `2005` ou embutido no `loteOT_envio` `<infValePedagio>`) | **Sim** (embutido nos registros `1400`/`1410`/`1420` do TXT ou `<infValePedagio>` do XML) | **Não** (a ANTT recepciona a declaração do CIOT, mas não vende créditos de TAG Sem Parar/ConectCar/Veloe) |
| **Pagamento de Frete (PIX / Cartão / Conta)** | **Sim** (`/frete/lote/operacaoTransporte/{enterpriseID}/pagarParcela`, `/consultarStatusParcela`) | **Sim** (`ProcessCode` `2019` `pagamentoImediatoOT_envio` e `2022` `consultarStatusOT_envio`) | Limitado (focado em emissão, encerramento e cancelamento via arquivos) | **Não** (apenas registra os dados bancários/PIX informados) |
| **Aderência ao SA LOG (Node.js + Express + SQLite)** | **Altíssima** (JSON nativo, assíncrono com `guid`, sem dependência de daemon Windows ou C14N XML-DSig complexo) | **Média/Alta** (exige envelope CrossTalk `1000`/`2027` + XML v4.2.12.0 assinado em duas etapas: Envio + Consulta de Retorno) | **Baixa para Cloud / Alta para On-Premise** (útil apenas como contingência offline ou exportação manual de lote) | **Baixa** (não resolve compra de VPO nem liquidação financeira via PIX/Cartão) |

### Decisão Arquitetural Recomendada ("O Melhor Caminho")

Adotamos o **Padrão Strategy Multi-Adaptador** sob uma **interface única (`criarOperadora`)**:

1. **Caminho Principal Recomendado em Produção (`NDDCARGO` / `NDDCARGO_REST`)**:
   - Utiliza a **API REST JSON da NDD Cargo** (`https://integra-api-hmg.nddcargo.com.br`), que já contempla todas as exigências da **Portaria SUROC nº 6/2026** (vigência em **24/05/2026**) e da **MP nº 1.343/2026**: separação em `lotacao`, `fracionado` e `tacAgregado`, obrigatoriedade de `qtdEixos`, `totalKm`, `codigoTipoCarga` (1 a 12), `codigoSH` (4 dígitos), indicadores operacionais (`indAltoDesempenho`, `indRetornoVazio`, `composicaoVeicular`), roteirizador de praças, compra de VPO via TAG e pagamento via PIX (`gerPgtoFin = 6`) ou Cartão NDD (`gerPgtoFin = 1`).
2. **Caminho SOAP 1.2 CrossTalk v4.2.12.0 (`NDDCARGO_SOAP`) Incluso e Pronto**:
   - Caso a conta da SA LOG na NDD Cargo esteja habilitada no modelo clássico WebService SOAP (`ExchangeMessage` -> `Send`), o módulo já constrói o envelope SOAP 1.2 completo, o `CrossTalk_Message` (`ProcessCode` `1000`, `1001`, `1002`, `2019`, `2022`, `2027`) e os XMLs oficiais da versão **`4.2.12.0`** (`loteOT_envio`, `encerrarOT_envio`, `cancelarOT_envio`, `pagamentoImediatoOT_envio`), além de aceitar uma função de assinatura `assinarXmlFn` (para assinar com o certificado A1 que o SA LOG já possui para o MDF-e).
3. **Gerador TXT Agente v4.2.12 (`construirTxtAgenteEmissao`) Incluso**:
   - Caso o operador queira exportar o arquivo `.txt` no layout posicional/delimitado do Agente NDD Cargo (`0000;<token>;4.2.12` com registros `1000`, `1100`, `1110`, `1120`, `1140`, `1200`, `1220`, `1300`, `1310`, `1330`, `1400`, `1410`, `9999`), a função está pronta e testada.
4. **Adaptador Direto ANTT PEF v1.1 (`ANTT_PEF`) Incluso**:
   - Implementa os endpoints REST oficiais do manual `dcs_pef_v1-1.pdf` (`DeclaracaoOperacaoTransporte`, `ConsultarCIOTGerado`, `EncerramentoOperacaoTransporte`, `CancelamentoOperacaoTransporte`) aplicando rigorosamente as regras de validação `B1` a `B122` e `C1`.
5. **Pré-Validador Determinístico Local (`src/validadores.js`)**:
   - Antes de qualquer chamada de rede (ou no modo `SIMULADO`), o módulo valida CPF/CNPJ (dígitos verificadores), RNTRC (normalização automática de 8 para 9 dígitos com zero à esquerda conforme Regra B60 da ANTT), placas (antiga e Mercosul, vedando duplicidade na composição conforme Regra B5), limites de eixos por veículo (2 a 4 para tração/automotor e 1 a 4 para implemento rebocado conforme Regra B101), restrição de espécies de pagamento para TAC/Equiparado (Regra B100) e alerta de Piso Mínimo de Frete (Regra B80).

---

## 2. Estrutura do Módulo

```text
sa-log-integracao-ciot-vpo/
├── index.js                         # Fábrica principal criarOperadora(config) e reexportações
├── package.json                     # Configuração CommonJS, Node >= 20, zero dependências externas
├── README.md                        # Documentação completa, arquitetura e mapeamento para o SA LOG
├── src/
│   ├── constantes.js                # Tabelas de domínio ANTT PEF v1.1, NDD Cargo v4.2.12.0 e MDF-e 3.00b
│   ├── sanitizador.js               # Padronizador de retorno e redação automática de segredos em bruto.envio/resposta
│   ├── validadores.js               # Validações ANTT (B1..B122) e normalizadores (RNTRC 9 dígitos, placas, eixos)
│   ├── mdfeBuilder.js               # Conversor de CIOT + VPO + Contratante + Pagamento + XML <infANTT> para o MDF-e 3.00b
│   ├── validadorOficialNdd.js       # Motor de validação oficial NDD Cargo v4.2.12.0 (RN-01..RN-56) e MDF-e 3.00b
│   └── adaptadores/
│       ├── simulado.js              # Adaptador SIMULADO completo com ciclo de vida em memória e erros realistas
│       ├── nddcargo.js              # Adaptador REAL NDD Cargo (REST JSON + SOAP 1.2 CrossTalk v4.2.12.0 + TXT Agente)
│       └── anttPef.js               # Adaptador REAL ANTT PEF v1.1 direto (DeclaracaoOperacaoTransporte)
├── scripts/
│   └── ensaio_completo_homologacao.js # Script de ensaio completo (CTF Fictício + Placas + VPO + CIOT + PIX + MDF-e)
├── exemplos/
│   ├── gerados_ensaio/              # Artefatos prontos gerados pelo ensaio (XML SOAP, TXT Agente, JSON REST, MDF-e <infANTT>)
│   ├── nddcargo_rest_respostas.json # Respostas reais gravadas da API REST NDD Cargo v4.2.12.0
│   ├── nddcargo_soap_respostas.json # Envelopes SOAP 1.2 CrossTalk v4.2.12.0 gravados
│   ├── antt_pef_respostas.json      # Respostas reais gravadas do WebService ANTT PEF v1.1
│   ├── loteOT_envio_4_2_12_0.xsd    # Schema XSD oficial NDD Cargo v4.2.12.0
│   ├── ex_emissao_lotacao_tac_pix.xml
│   ├── ex_emissao_lotacao_tac_pix.json
│   ├── ex_emissao_lotacao.txt
│   ├── ex_encerra_lotacao.xml
│   └── ex_cancelamento.xml
└── test/
    ├── simulado.test.js             # Testes de ponta a ponta do modo SIMULADO e validações de rejeição
    ├── real_gravado.test.js         # Testes offline do modo REAL (REST, SOAP, TXT e ANTT PEF) + sanitização de segredos
    └── homologacao_layouts_ndd_mdfe.test.js # Homologação oficial dos layouts gerados contra RN-01..RN-56 NDD e MDF-e 3.00b
```

---

## 3. Como Executar os Testes e o Ensaio de Homologação

Requer apenas **Node.js 20+** (nenhum `npm install` é necessário pois não há dependências externas):

```bash
cd sa-log-integracao-ciot-vpo
npm test
npm run ensaio
```

---

## 4. Como Usar no SA LOG TMS (Interface da Seção 6)

```js
const { criarOperadora } = require('./sa-log-integracao-ciot-vpo');

// Inicialização conforme Seção 6.1 do HANDOFF_CIOT_VPO.md (modo SIMULADO por padrão)
const operadora = criarOperadora({
  provedor: 'NDDCARGO',         // 'NDDCARGO' | 'NDDCARGO_REST' | 'NDDCARGO_SOAP' | 'NDDCARGO_AGENTE' | 'ANTT_PEF'
  modo: 'SIMULADO',             // 'SIMULADO' (padrão seguro) | 'REAL'
  ambiente: 'HOMOLOGACAO',      // 'HOMOLOGACAO' | 'PRODUCAO'
  credenciais: {
    enterpriseId: '12345678000199',
    token: process.env.NDDCARGO_TOKEN,
    clientId: process.env.NDDCARGO_CLIENT_ID,
    clientSecret: process.env.NDDCARGO_CLIENT_SECRET,
    userAgent: 'SALOG-TMS/1.0 (suporte@salog.com.br)'
  },
  contratante: {
    cnpj: '12.345.678/0001-99',
    razaoSocial: 'SA LOG TRANSPORTES E LOGISTICA LTDA',
    rntrc: '12345678',
    uf: 'SP',
    cMunIbge: '3550308'
  }
});
```

### Exemplo 1: Emitir, Consultar, Pagar e Encerrar CIOT (Seção 6.2)

```js
// 1. Gerar CIOT (recebe exatamente os objetos da Seção 3 do SA LOG)
const resCiot = await operadora.gerarCiot({
  contrato: {
    id: 'CFR-2026-0001',
    valorBrutoFrete: 5530,
    valorPedagio: 485,
    inssRetido: 121.66,
    sestSenatRetido: 27.65,
    irrfRetido: 0,
    totalRetencoes: 149.31,
    adiantamentoValor: 3871,
    saldoLiquidoPagar: 1509.69
  },
  contratado: {
    id: 'PAR-PROP-01',
    tipoDocumento: 'CPF',
    documento: '318.442.918-04',
    razaoSocial: 'JOSE CARLOS PEREIRA TRANSPORTES (TAC AGREGADO)',
    rntrc: '44910234', // Normalizado automaticamente para 9 dígitos ('044910234')
    modalidadeParceiro: 'TAC_PF',
    vinculoOperacional: 'AGREGADO',
    dadosBancarios: {
      banco: '341 - Itaú',
      agencia: '0412',
      conta: '88412-9',
      chavePix: '318.442.918-04'
    }
  },
  motorista: {
    id: 'MOT-01',
    nome: 'JOSE CARLOS PEREIRA',
    cpf: '284.910.338-15',
    cnh: '04918273645'
  },
  veiculos: [
    { placa: 'FGH4J21', papel: 'TRACAO', rntrc: '44910234', qtdEixos: 3, codigoFornecedorTag: 2 },
    { placa: 'FGH5K99', papel: 'IMPLEMENTO', rntrc: '44910234', qtdEixos: 3 }
  ],
  viagem: {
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
    codigoNaturezaCarga: '8708',
    codigoTipoCarga: 5
  }
});

// 2. Consultar CIOT
const consulta = await operadora.consultarCiot({ ciot: resCiot.dados.ciot });

// 3. Registrar pagamento (ADIANTAMENTO | SALDO | QUITACAO)
const pgto = await operadora.registrarPagamento({
  ciot: resCiot.dados.ciot,
  tipo: 'ADIANTAMENTO',
  valor: 3871,
  meio: 'PIX',
  dadosBancarios: { chavePix: '318.442.918-04' }
});

// 4. Encerrar CIOT
const encerramento = await operadora.encerrarCiot({
  ciot: resCiot.dados.ciot,
  valorFinal: 5530,
  pesoEntregueKg: 24500
});
```

### Exemplo 2: Cotar, Comprar Vale-Pedágio e Montar Dados para o MDF-e 3.00b (Seção 6.2 e 6.3)

```js
// 1. Cotar pedágio da rota
const cotacao = await operadora.cotarPedagio({
  viagem: { origemCidade: 'Rio das Pedras', origemUf: 'SP', destinoCidade: 'Rio de Janeiro', destinoUf: 'RJ', distanciaKm: 435 },
  veiculos: [
    { placa: 'FGH4J21', papel: 'TRACAO', qtdEixos: 3, codigoFornecedorTag: 2 },
    { placa: 'FGH5K99', papel: 'IMPLEMENTO', qtdEixos: 3 }
  ]
});

// 2. Comprar VPO via TAG
const vpo = await operadora.comprarValePedagio({
  viagem: { id: 'PV-2026-0002', origemCidade: 'Rio das Pedras', origemUf: 'SP', destinoCidade: 'Rio de Janeiro', destinoUf: 'RJ', distanciaKm: 435 },
  veiculos: [
    { placa: 'FGH4J21', papel: 'TRACAO', qtdEixos: 3, codigoFornecedorTag: 2 },
    { placa: 'FGH5K99', papel: 'IMPLEMENTO', qtdEixos: 3 }
  ],
  pagador: { cnpj: '12.345.678/0001-99' }
});

// 3. Consultar ou Cancelar VPO
await operadora.consultarValePedagio({ nCompra: vpo.dados.nCompra });
// await operadora.cancelarValePedagio({ nCompra: vpo.dados.nCompra, motivo: 'Reprogramação de veículo' });

// 4. Gerar o bloco pronto para o gerador de XML do MDF-e 3.00b do SA LOG (Seção 6.3)
const mdfeRes = await operadora.dadosParaMdfe({
  ciot: resCiot.dados.ciot,
  valesPedagio: [vpo.dados],
  contrato: {
    id: 'CFR-2026-0001',
    valorBrutoFrete: 5530,
    valorPedagio: 485,
    totalRetencoes: 149.31,
    adiantamentoValor: 3871,
    saldoLiquidoPagar: 1509.69
  },
  contratante: { cnpj: '12.345.678/0001-99', razaoSocial: 'SA LOG TRANSPORTES E LOGISTICA LTDA' },
  contratado: { documento: '318.442.918-04', razaoSocial: 'JOSE CARLOS PEREIRA TRANSPORTES', dadosBancarios: { chavePix: '318.442.918-04' } },
  veiculos: [
    { placa: 'FGH4J21', papel: 'TRACAO', qtdEixos: 3 },
    { placa: 'FGH5K99', papel: 'IMPLEMENTO', qtdEixos: 3 }
  ]
});
// mdfeRes.dados contém { ciotList, valePedagioList, categCombVeic, infContratanteList, infPagList }
```

---

## 5. Lista de Campos que o SA LOG Precisa Ter e Ainda Não Tem (Entregável 6)

Com base no cruzamento entre a Seção 3 do `HANDOFF_CIOT_VPO.md` e os manuais oficiais **ANTT PEF v1.1** e **NDD Cargo v4.2.12.0**, o banco SQLite / formulários do SA LOG precisam ser enriquecidos com os seguintes campos antes de plugar o modo `REAL`:

### 5.1. No Cadastro de Veículos (`veiculos`)
1. **`qtd_eixos` (`NumeroEixos` / `qtdEixos`)** *(Obrigatório — Crítico)*:
   - Exigido por veículo na declaração do CIOT (ANTT Regra B101 e NDD Cargo v4.2.12.0): deve ser de **2 a 4** para veículo automotor (`TRACAO`) e de **1 a 4** para implemento rodoviário rebocado (`IMPLEMENTO`).
   - Também determina o cálculo da tag `<categCombVeic>` do MDF-e 3.00b (`02` a `14`) e a categoria de pedágio NDD Cargo (`0` a `16`).
2. **`modelo`** *(Obrigatório na NDD Cargo)*:
   - Descrição do modelo do veículo (ex.: `SCANIA R450`, `SR RANDON`), exigida no cadastro de veículos do lote NDD Cargo.
3. **`codigo_fornecedor_tag`** *(Obrigatório quando usa VPO via TAG)*:
   - Código da operadora da TAG instalada no veículo: `1` = ConectCar, `2` = Sem Parar / Via Fácil, `3` = Veloe, `4` = Move Mais, `5` = Ticket Log.
4. **`codigo_tag_ativacao`** *(Opcional / Condicional)*:
   - Identificador da TAG quando exigido pela fornecedora de VPO.

### 5.2. No Cadastro de Parceiros Contratados (TAC / ETC) e Motoristas
1. **`equiparado_tac` (boolean)** *(Obrigatório para classificar a operação)*:
   - Define se uma ETC possui até 3 veículos automotores no RNTRC, equiparando-se a TAC para fins de obrigatoriedade de CIOT por viagem e restrições de pagamento.
2. **`tipo_chave_pix` e `instituicao_pix`** *(Obrigatórios para pagamento PIX na NDD Cargo — `gerPgtoFin = 6`)*:
   - `tipo_chave_pix`: `1` = CPF/CNPJ, `2` = E-mail, `3` = Telefone (`+55...`), `4` = Chave Aleatória (`EVP`).
   - `instituicao_pix`: Nome ou ISPB do banco recebedor do PIX.
3. **Dados cadastrais estendidos do Transportador e Condutor (`<infTransportador>` e `<condutor>` na NDD Cargo)**:
   - `data_nascimento`, `nome_mae`, `rg_identidade`, `cep`, `logradouro`, `numero`, `bairro`, `codigo_municipio_ibge`. A NDD Cargo exige esses campos quando há movimentação financeira / abertura de conta ou pagamento via IPEF.

### 5.3. Na Programação de Viagem (PV) / Programação de Carga (PC)
1. **`distancia_km` (`totalKm` / `DistanciaPercorrida`)** *(Obrigatório na Portaria SUROC nº 6/2026)*:
   - Distância total em quilômetros entre origem e destino (inteiro > 0), usada pela ANTT para validar o **Piso Mínimo de Frete** nas operações de Lotação (`1`) e Carga Fracionada (`2`).
2. **`codigo_natureza_carga` (`codigoSH` / `CodigoNaturezaCarga`)** *(Obrigatório)*:
   - Código de **4 dígitos** da Posição do Sistema Harmonizado (SH / 4 primeiros dígitos do NCM da mercadoria predominante, ex.: `0401`, `1005`).
3. **`codigo_tipo_carga` (`TipoCarga` / `codigoTipoCarga`)** *(Obrigatório na Portaria SUROC nº 6/2026)*:
   - Código de `1` a `12` conforme tabela oficial da ANTT:
     - `1` = Granel sólido | `2` = Granel líquido | `3` = Frigorificada | `4` = Conteinerizada | `5` = Carga Geral | `6` = Neogranel | `7` = Perigosa (granel sólido) | `8` = Perigosa (granel líquido) | `9` = Perigosa (frigorificada) | `10` = Perigosa (conteinerizada) | `11` = Perigosa (carga geral) | `12` = Carga Granel Pressurizada.
4. **`peso_carga_kg` (`PesoCarga`)** *(Obrigatório)*:
   - Peso bruto total da carga em quilogramas (até 2 casas decimais).
5. **`cmun_origem_ibge`, `cep_origem`, `cmun_destino_ibge`, `cep_destino`** *(Obrigatórios)*:
   - Código IBGE de 7 dígitos dos municípios de origem e destino (para ANTT PEF e MDF-e) e CEPs de 8 dígitos (exigidos pelo roteirizador de pedágio da NDD Cargo).
6. **`destinatario_cnpj` (`Destinatario`)** *(Obrigatório para Lotação e Fracionado — Regra B66 da ANTT)*:
   - CPF/CNPJ do destinatário da carga.

### 5.4. No Contrato de Frete (`contratos_frete`)
1. **`ciot_cod_verificador` (4 caracteres alfanuméricos)** *(Crítico)*:
   - Além dos 12 dígitos do número do CIOT, a ANTT emite um **Código Verificador de 4 dígitos/caracteres** (totalizando o protocolo de 16 posições). Esse código verificador é **obrigatório** para encerrar, cancelar, retificar e pagar parcelas tanto na NDD Cargo quanto na ANTT.
2. **`ciot_guid_operadora` e `ciot_ide_transacao`**:
   - Identificadores assíncronos da transação na NDD Cargo (`guid` retornado no HTTP 202 do REST ou `ideTransacao` no XML/SOAP).
3. **`tipo_operacao` (`1=Lotação`, `2=Fracionada`, `3=TAC-Agregado`)** e **Indicadores Operacionais (`ind_alto_desempenho`, `ind_retorno_vazio`, `composicao_veicular`)**:
   - Exigidos no novo layout 2026 para enquadramento correto na tabela de Piso Mínimo de Frete da ANTT.
4. **`aviso_transportador`**:
   - Texto legal retornado pela ANTT (`AvisoTransportador`) que deve obrigatoriamente ser impresso no Contrato/Documento de Operação de Transporte entregue ao motorista (conforme Seção 4.1.1, pág. 28 do `dcs_pef_v1-1.pdf`).
5. **Campos completos do Vale-Pedágio (`vpo_n_compra`, `vpo_cod_verificador`, `vpo_id_antt`, `vpo_cnpj_fornecedor`, `vpo_tp_vale_ped`)**:
   - Atualmente o SA LOG só armazena se há pedágio e o valor. Para gerar o grupo `<valePed>` do MDF-e 3.00b sem rejeição na SEFAZ, é obrigatório gravar `CNPJForn`, `CNPJPg`, `nCompra`, `vValePed` e `tpValePed` (`01`=TAG, `02`=Cupom, `03`=Cartão, `04`=Leitura de placa).

---

## 6. Lista de "A Confirmar" — Regras Legais, Campos da Operadora e Prazos (Entregável 5 e Respostas da Seção 9)

Abaixo estão todos os pontos identificados nos documentos oficiais que dependem de confirmação comercial/jurídica ou de homologação junto à operadora escolhida:

### 6.1. Regras Legais e Normativas (ANTT)
1. **Marco Regulatório 2026 (`dcs_pef_v1-1.pdf` vs Resolução 5.862/2019)**:
   - O documento oficial anexado (`dcs_pef_v1-1.pdf`) cita na capa e no histórico de revisões a **Resolução ANTT nº 5.892/2019** (além da conhecida **Resolução ANTT nº 5.862/2019**), a **Medida Provisória nº 1.343/2026 (Piso Mínimo de Frete)** e a **Portaria SUROC nº 6/2026** (com entrada em vigor do novo layout em **24/05/2026**).
   - **A confirmar com a contabilidade/jurídico da SA LOG**: qual texto normativo exato deve constar nas cláusulas impressas do Contrato de Frete da SA LOG após 24/05/2026.
2. **Divergência documental entre as Regras B11 e B96 do manual da ANTT (`dcs_pef_v1-1.pdf`)**:
   - Na página 21, a **Regra B11** afirma que a `DataInicioViagem` (quando não for contingência) não pode ser anterior a **15 minutos** nem posterior a **5 minutos** do horário atual de Brasília; porém, na página 24, a **Regra B96** afirma que a `DataInicioViagem` não pode ser anterior a **168 horas (7 dias)** em relação à data atual, e a **Regra B13** permite até **30 dias no futuro**.
   - **A confirmar em homologação**: na prática das IPEFs (NDD Cargo), aplica-se a janela de até 168h retroativas (para reenvio/contingência) e até 30 dias futuros para programação de viagem. O módulo valida o limite futuro de 30 dias por padrão e permite ativar a checagem estrita de 168h via flag `validarJanelaRetroativa168h: true`.
3. **Obrigatoriedade de CIOT para ETC Não-Equiparada**:
   - Pela regra geral da ANTT, o CIOT é obrigatório na contratação de **TAC** e **ETC Equiparada a TAC** (até 3 veículos). Na contratação de **ETC comum** (mais de 3 veículos), a emissão de CIOT na modalidade Lotação/Fracionada passou a ser monitorada para fins de **Piso Mínimo de Frete (MP 1.343/2026)**.
   - **A confirmar com o setor fiscal da SA LOG**: se a SA LOG emitirá CIOT para **100% dos contratos** (inclusive ETC comum) ou apenas para TAC e ETC Equiparada.
4. **Isenção de VPO em Veículo Vazio**:
   - Quando `indRetornoVazio = true` ou o deslocamento é de veículo vazio, há isenção de pagamento de Vale-Pedágio Obrigatório na legislação do VPO, mas o MDF-e de veículo vazio possui regras próprias na SEFAZ. **A confirmar** o fluxo operacional da SA LOG para viagens vazias.

### 6.2. Prazos Operacionais (ANTT / NDD Cargo)
1. **Prazo para Cancelamento do CIOT**:
   - **ANTT (Regras B35 e B36)**: até **24 horas** após a `DataInicioViagem` informada na declaração **e** desde que o CIOT ainda não tenha sido consultado pela fiscalização da ANTT.
   - **NDD Cargo (Código de Erro `664`)**: bloqueia o cancelamento se **qualquer parcela financeira já tiver sido paga** (`ADIANTAMENTO` ou `SALDO`) ou se houver VPO ativo não cancelado.
   - **A confirmar**: se a operadora contratada exige o cancelamento prévio e separado do VPO antes de enviar o `cancelarCiot` ou se o cancelamento da OT já estorna o VPO automaticamente quando ainda não utilizado nas praças.
2. **Prazo para Encerramento do CIOT**:
   - **Lotação (`1`) e Carga Fracionada (`2`)**: o encerramento manual (`encerrarCiot`) é exigido sobretudo quando houver **alteração de valores, impostos, acréscimos ou descontos** em relação ao declarado inicialmente. Segundo o manual da NDD Cargo v4.2.12.0, se não houver alteração, o sistema encerra automaticamente **5 dias após a data prevista de término da viagem**.
   - **TAC-Agregado (`3`)**: o encerramento é **sempre obrigatório** em até **30 dias** após o início da viagem (Regras B25, B30 e B33 da ANTT — pendências acima de 30/60 dias bloqueiam a emissão de novos CIOTs para o mesmo CNPJ contratante).
3. **Prazo para Cancelamento de Vale-Pedágio Obrigatório (VPO)**:
   - Varia conforme a fornecedora de TAG (Sem Parar, ConectCar, Veloe, Move Mais) e exige que o crédito ainda não tenha sido consumido em praça de pedágio. **A confirmar** o prazo máximo de estorno no contrato comercial da SA LOG com a NDD Cargo / fornecedora de TAG.

### 6.3. Infraestrutura e Credenciais NDD Cargo (Respostas à Seção 9 do Handoff)
1. **Qual canal da NDD Cargo a SA LOG contratará?**
   - **Se API REST (`NDDCARGO_REST`)**: solicitar à NDD Tech o `Client ID`, `Client Secret`, `Tenant ID` (OAuth2), `EnterpriseID` (CNPJ matriz/filial) e solicitar ao suporte NDD a **liberação do header `User-Agent`** (`SALOG-TMS/1.0`) no firewall de produção (`https://integra-api.nddcargo.com.br`).
   - **Se WebService SOAP (`NDDCARGO_SOAP`)**: solicitar o `Token` de 24 caracteres da empresa, liberar o **IP fixo de saída do servidor do SA LOG** junto à NDD Tech e configurar a assinatura XML-DSig usando o mesmo certificado **ICP-Brasil A1 (`.pfx`)** que o SA LOG já utiliza para o MDF-e.
2. **Ordem recomendada no SA LOG (CIOT vs VPO vs MDF-e)**:
   - **Passo 1**: Emitir o CIOT (`gerarCiot`) e aguardar o status `AUTORIZADO` (obtendo o número de 12 dígitos + código verificador de 4 dígitos).
   - **Passo 2**: Cotar (`cotarPedagio`) e comprar o Vale-Pedágio (`comprarValePedagio`) vinculando ao contrato/CIOT (ou emitir CIOT + VPO em chamada única na NDD Cargo quando usar lote integrado).
   - **Passo 3**: Chamar `dadosParaMdfe(...)` e injetar `ciotList`, `valePedagioList`, `categCombVeic`, `infContratanteList` e `infPagList` no gerador de XML do MDF-e 3.00b antes de transmitir à SEFAZ.
   - **Passo 4**: Na liquidação do adiantamento e do saldo (após entrega do canhoto), chamar `registrarPagamento(...)`.
   - **Passo 5**: Caso haja diferença de peso/quebra/estadia ou seja operação TAC-Agregado, chamar `encerrarCiot(...)`.
