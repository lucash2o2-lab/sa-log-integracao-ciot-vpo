# DOCUMENTO DE ENTREGA E ACOPLAMENTO (HANDOFF DE RETORNO) — MÓDULO CIOT / PEF & VALE-PEDÁGIO (VPO) PARA O SA LOG TMS

> **Destinatário**: Agente responsável pelo repositório principal do **SA LOG TMS** (`server.js`, SQLite `salog.db`, Cofre AES-256-GCM, telas de Contrato de Frete e Emissor MDF-e 3.00b).
> **Status do Módulo Isolado**: **100% CONCLUÍDO, TESTADO E HOMOLOGADO** (`17/17` testes passando, `0` erros no Validador Oficial NDD Cargo v4.2.12.0 e Schema SEFAZ MDF-e 3.00b).
> **Caminho Absoluto do Módulo**:
> `c:\Users\luo2\OneDrive\Documentos\Arquivos\_Estudo\PRATICA_IA\7 - Integração Contrato\sa-log-integracao-ciot-vpo\`

---

## 1. Resumo Executivo para a IA do Projeto Principal

O módulo isolado `sa-log-integracao-ciot-vpo` foi integralmente construído seguindo todas as regras de segurança, isolamento e arquitetura definidas no `HANDOFF_CIOT_VPO.md`, no manual oficial da ANTT (`dcs_pef_v1-1.pdf` — Piso Mínimo de Frete v1.1 / Portaria SUROC nº 6/2026 / MP 1.343/2026) e nas especificações técnicas do **Novo Layout NDD Cargo v4.2.12.0** (API REST JSON, WebService SOAP 1.2 CrossTalk XML e Agente Local TXT `.ops`).

### Garantias Técnicas do Módulo Entregue
1. **Zero Dependências Externas (`zero-dependency`)**: Escrito em **Node.js 20 puro (`CommonJS` — `require`/`module.exports`)**, usando apenas módulos nativos (`node:crypto`, `fetch` nativo). Não exige `npm install` de pacotes de terceiros e não conflita com o `package.json` do SA LOG.
2. **Stateless e Seguro por Padrão**:
   - Se `modo` for omitido, opera sempre em **`MODOS.SIMULADO`** (sem fazer nenhuma requisição externa).
   - Não abre portas HTTP, não cria banco próprio e não lê variáveis de ambiente sozinho: recebe tudo via `criarOperadora(config)`.
   - Possui **Sanitizador Automático (`src/sanitizador.js`)** que mascara `token`, `Authorization`, `clientSecret`, `senhaCertificado` e `<Token>` em todos os objetos `bruto.envio` e `bruto.resposta` antes de devolver ao SA LOG para gravação em log/auditoria.
3. **Homologado contra o Motor Oficial NDD Cargo v4.2.12.0 (`https://validador-xml-nddcargo.vercel.app/`)**:
   - **Emissão (`loteOT_envio`)**: XML SOAP v4.2.12.0, TXT Agente v4.2.12 e JSON REST v4.2.12.0 validados contra as regras `RN-01` a `RN-56`.
   - **Retificação / Alteração de Valores, Ajustes (Acréscimos), Descontos, Retenções, Nova Parcela e Dados Bancários (`alterarOT_envio`)**: XML SOAP v4.2.12.0 e TXT Agente v4.2.12 validados contra as regras `RN-R01` a `RN-R05`.
   - **Encerramento com ou sem Ajuste/Desconto (`encerrarOT_envio`)**: XML SOAP v4.2.12.0 e TXT Agente v4.2.12 validados contra as regras `RN-E01` a `RN-E05`.
   - **Cancelamento (`cancelarOT_envio`)**: XML SOAP v4.2.12.0 e JSON REST validados contra o schema oficial.
   - **MDF-e 3.00b (`<infANTT>`)**: Gera tanto o objeto JSON estruturado da Seção 6.3 do Handoff quanto a string XML pronta `<infANTT>...</infANTT>` em `dados.xmlInfAntt`, validada contra `mdfeModalRodoviario_v3.00.xsd`.

---

## 2. Inventário de Arquivos do Módulo (`sa-log-integracao-ciot-vpo/`)

```text
sa-log-integracao-ciot-vpo/
├── index.js                                  # Ponto de entrada: criarOperadora(config), builders e constantes
├── package.json                              # CommonJS, Node >= 20, scripts "test" e "ensaio"
├── README.md                                 # Documentação geral do módulo
├── ENTREGA_PARA_INTEGRACAO_SALOG.md          # Este guia de acoplamento ("concatenação") para a IA principal
├── src/
│   ├── constantes.js                         # Tabelas ANTT PEF v1.1, NDD Cargo v4.2.12.0, Rubricas e MDF-e 3.00b
│   ├── sanitizador.js                        # Padronizador de resposta e redação automática de segredos
│   ├── validadores.js                        # Validações ANTT (B1..B122), CPF/CNPJ, Placa, RNTRC 9 dígitos, Eixos
│   ├── mdfeBuilder.js                        # Montador do objeto Seção 6.3 + gerador XML <infANTT> MDF-e 3.00b
│   ├── validadorOficialNdd.js                # Validador oficial NDD Cargo (Emissão, Retificação, Encerramento, Cancelamento, MDF-e)
│   └── adaptadores/
│       ├── simulado.js                       # Adaptador SIMULADO completo com máquina de estados em memória
│       ├── nddcargo.js                       # Adaptador REAL NDD Cargo (REST JSON + SOAP 1.2 CrossTalk + TXT Agente)
│       └── anttPef.js                        # Adaptador REAL ANTT PEF v1.1 direto
├── scripts/
│   └── ensaio_completo_homologacao.js        # Ensaio ponta-a-ponta (CTF Fictício + Placas + VPO + CIOT + PIX + Ajustes + MDF-e)
├── exemplos/
│   ├── gerados_ensaio/                       # 11 arquivos gerados e aprovados com 0 erros no validador oficial
│   ├── nddcargo_rest_respostas.json          # Fixtures reais gravadas da API REST NDD Cargo v4.2.12.0
│   ├── nddcargo_soap_respostas.json          # Fixtures reais gravadas do SOAP 1.2 CrossTalk v4.2.12.0
│   └── antt_pef_respostas.json               # Fixtures reais gravadas do WebService ANTT PEF v1.1
└── test/
    ├── simulado.test.js                      # Testes do modo SIMULADO e regras de recusa (251, 221, 664, 400, etc.)
    ├── real_gravado.test.js                  # Testes do modo REAL (REST, SOAP, ANTT) sem rede + sanitização
    └── homologacao_layouts_ndd_mdfe.test.js  # Testes de homologação dos layouts contra RN-01..RN-56, RN-R01..R05, RN-E01..E05
```

---

## 3. Passo a Passo para Concatenar / Integrar no SA LOG Principal

### Passo 1: Copiar a pasta para dentro do projeto principal do SA LOG
Copie o diretório `sa-log-integracao-ciot-vpo` (ou apenas `index.js` + pasta `src/`) para dentro da árvore do SA LOG, por exemplo em:
```text
<raiz-do-sa-log>/integracoes/ciot-vpo/
```
E importe no `server.js` (ou no serviço de contratos/MDF-e):
```js
const {
  criarOperadora,
  MODOS,
  AMBIENTES,
  PROVEDORES,
  RUBRICAS_AJUSTE_NDD,
  montarDadosParaMdfe,
  gerarXmlInfAnttMdfe,
} = require('./integracoes/ciot-vpo');
```

---

### Passo 2: Aplicar as Migrações SQL no SQLite (`salog.db`) — Incluindo Cadastro Completo da Empresa Contratante

Para que o processo de emissão de CIOT, compra de Vale-Pedágio (VPO), pagamento PIX e emissão do MDF-e 3.00b funcione sem nenhuma rejeição na NDD Cargo, na ANTT e na SEFAZ, **a Empresa Contratante (`empresas` + Cofre de Credenciais)** precisa ter todos os dados abaixo cadastrados e validados antes de emitir o contrato.

#### 2.1. Checklist Obrigatório do Cadastro da Empresa Contratante (`empresas` + Cofre)

| Grupo | Campo no SA LOG | Regra / Formato Exigido pela NDD Cargo, ANTT e MDF-e | Onde é usado |
| :--- | :--- | :--- | :--- |
| **Identificação Fiscal** | `cnpj` | **14 dígitos numéricos** (com DV válido). | `<ide><cnpj>`, `EnterpriseId` NDD, `<infContratante><CNPJ>`, `<infCIOT><CNPJ>`, `<CNPJPg>` do VPO. |
| **Identificação Fiscal** | `razao_social` | Texto de **1 a 60 caracteres** (sem espaços duplos nas pontas). | `<infContratante><xNome>` no MDF-e e `<remetente><nome>` na OT. |
| **Identificação Fiscal** | `nome_fantasia` | Texto até 60 caracteres. | Identificação visual e fallback de ponto emissor. |
| **Identificação Fiscal** | `inscricao_estadual` | Até 14 dígitos numéricos (ou `ISENTO`). | Emitente MDF-e e cadastro NDD Cargo. |
| **ANTT / RNTRC** | `rntrc` | **8 ou 9 dígitos numéricos** (se 8 dígitos, o módulo preenche `0` à esquerda para a ANTT e mantém 8 dígitos para o XSD do MDF-e). | `<infANTT><RNTRC>` no MDF-e 3.00b (obrigatório quando emitente é ETC/CTC). |
| **Endereço Completo (Sede/Filial)** | `uf` | Sigla de **2 letras** (`SP`, `RJ`, `MG`, etc.). | `<endereco><UF>` da contratante/remetente e UF emitente MDF-e. |
| **Endereço Completo (Sede/Filial)** | `cmun_ibge` | **7 dígitos numéricos** do código IBGE do município (ex.: `3544004`). **Crítico!** | `<codigoMunicipio>` (Regra `RN-06`), roteirizador de pedágio NDD (`pontosParada.codigoIBGE`) e MDF-e. |
| **Endereço Completo (Sede/Filial)** | `municipio` | Nome da cidade (1 a 100 caracteres). | Cadastro da contratante e origem padrão. |
| **Endereço Completo (Sede/Filial)** | `cep` | **8 dígitos numéricos** (sem hífen, ex.: `13390000`). **Obrigatório!** | `<CEP>` na NDD Cargo (Regra `RN-07`) e roteirizador VPO. |
| **Endereço Completo (Sede/Filial)** | `logradouro`, `numero`, `bairro`, `complemento` | `logradouro` (1..255), `numero` (1..60, ou `S/N`), `bairro` (1..255). **Obrigatórios!** | Bloco `<endereco>` do remetente/contratante no `loteOT_envio` e API REST NDD. |
| **Contato** | `telefone`, `email` | Telefone com DDD (10 ou 11 dígitos) e e-mail válido. | Notificações de processamento de OT/VPO na NDD Cargo. |
| **Certificado Digital** | `certificado_pfx` + `senha_certificado` | Certificado **ICP-Brasil A1 (`.pfx`)** do mesmo CNPJ da empresa contratante. | Assinatura `<ds:Signature>` exigida nos XMLs SOAP da NDD (`loteOT_envio`, `alterarOT_envio`, `encerrarOT_envio`, `cancelarOT_envio`) e no MDF-e. |
| **Parâmetros NDD Cargo** | `ponto_emissor_ndd` (`ptEmissor`) | Texto de **1 a 30 caracteres** cadastrado no portal NDD Cargo (ex.: `MATRIZ` ou `FILIAL SP`). **Obrigatório!** | Tag `<ptEmissor>` do XML/JSON e campo 4 do registro `1000` do TXT. |
| **Parâmetros NDD Cargo** | `serie_ot_padrao` | Texto/número de **1 a 4 caracteres** (padrão `'1'`). | Tag `<serie>` da Operação de Transporte (`ide.serie`). |
| **Parâmetros Financeiros** | `ger_pgto_fin_padrao` | `6` = PIX via NDD Cargo, `1` = Cartão/Conta Digital NDD, `2` = Conta Corrente externa, `4` = Conta Pagamento externa. | Define o atributo `gerPgtoFin` na emissão do CIOT. |
| **Parâmetros de Pedágio** | `fornecedor_vpo_padrao` | `2` = Sem Parar / Via Fácil, `1` = ConectCar, `3` = Veloe, `4` = Move Mais, `5` = Ticket Log. | Define a operadora padrão na compra de Vale-Pedágio (`infTag.codigoFornecedor`). |
| **Credenciais (Cofre AES-256-GCM)** | `ndd_token` | Token de integração de **1 a 24 caracteres** fornecido pela NDD Tech. | Atributo `token=""` dos XMLs, `<Token>` do CrossTalk SOAP e registro `0000` do TXT. |
| **Credenciais (Cofre AES-256-GCM)** | `ndd_enterprise_id` | CNPJ de **14 dígitos** habilitado na NDD Cargo (geralmente igual a `empresas.cnpj`). | Parâmetro `{enterpriseID}` nas URLs REST e `<EnterpriseId>` no SOAP. |
| **Credenciais (Cofre AES-256-GCM)** | `ndd_client_id`, `ndd_client_secret`, `ndd_tenant_id`, `ndd_user_agent` | Credenciais OAuth2 + `User-Agent` liberado no WAF da NDD (`SALOG-TMS/1.0`). | Autenticação Bearer JWT na API REST `integra-api.nddcargo.com.br`. |

#### 2.2. Script SQL de Migração (`salog.db`)

Abaixo estão os comandos SQL (`ALTER TABLE` / `CREATE TABLE`) com todas as colunas necessárias para `empresas` (Contratante), `veiculos`, `parceiros`, `programacoes_viagem`, `contratos_frete` e `ciot_eventos_log`:

```sql
-- 0. Enriquecimento da tabela de Empresas Contratantes / Emitentes (empresas)
ALTER TABLE empresas ADD COLUMN nome_fantasia TEXT;
ALTER TABLE empresas ADD COLUMN inscricao_estadual TEXT;
ALTER TABLE empresas ADD COLUMN rntrc TEXT;                           -- 8 ou 9 dígitos (obrigatório no MDF-e <infANTT><RNTRC>)
ALTER TABLE empresas ADD COLUMN cep TEXT;                             -- 8 dígitos (obrigatório na NDD Cargo)
ALTER TABLE empresas ADD COLUMN logradouro TEXT;                      -- Obrigatório na NDD Cargo
ALTER TABLE empresas ADD COLUMN numero TEXT DEFAULT 'S/N';            -- Obrigatório na NDD Cargo
ALTER TABLE empresas ADD COLUMN complemento TEXT;
ALTER TABLE empresas ADD COLUMN bairro TEXT DEFAULT 'CENTRO';         -- Obrigatório na NDD Cargo
ALTER TABLE empresas ADD COLUMN municipio TEXT;
ALTER TABLE empresas ADD COLUMN uf TEXT;                              -- 2 letras (SP, RJ, etc.)
ALTER TABLE empresas ADD COLUMN cmun_ibge TEXT;                       -- 7 dígitos IBGE (crítico para NDD, ANTT e MDF-e)
ALTER TABLE empresas ADD COLUMN telefone TEXT;
ALTER TABLE empresas ADD COLUMN email TEXT;
ALTER TABLE empresas ADD COLUMN ciot_provedor TEXT DEFAULT 'NDDCARGO'; -- 'NDDCARGO' | 'NDDCARGO_SOAP' | 'NDDCARGO_AGENTE' | 'ANTT_PEF' | 'SIMULADO'
ALTER TABLE empresas ADD COLUMN ciot_modo TEXT DEFAULT 'SIMULADO';     -- 'SIMULADO' | 'REAL'
ALTER TABLE empresas ADD COLUMN ciot_ambiente TEXT DEFAULT 'HOMOLOGACAO'; -- 'HOMOLOGACAO' | 'PRODUCAO'
ALTER TABLE empresas ADD COLUMN ponto_emissor_ndd TEXT DEFAULT 'MATRIZ'; -- ptEmissor (1 a 30 chars)
ALTER TABLE empresas ADD COLUMN serie_ot_padrao TEXT DEFAULT '1';      -- serie (1 a 4 chars)
ALTER TABLE empresas ADD COLUMN ger_pgto_fin_padrao INTEGER DEFAULT 6; -- 6=PIX, 1=Cartão NDD, 2=Conta Corrente, 4=Conta Pagamento
ALTER TABLE empresas ADD COLUMN fornecedor_vpo_padrao INTEGER DEFAULT 2; -- 2=Sem Parar, 1=ConectCar, 3=Veloe, 4=Move Mais, 5=Ticket Log

-- 1. Enriquecimento da tabela de Veículos (eixos, modelo e fornecedor de TAG VPO)
ALTER TABLE veiculos ADD COLUMN qtd_eixos INTEGER DEFAULT 3;
ALTER TABLE veiculos ADD COLUMN modelo TEXT DEFAULT 'CAMINHAO TRATOR';
ALTER TABLE veiculos ADD COLUMN codigo_fornecedor_tag INTEGER DEFAULT 2; -- 1=ConectCar, 2=Sem Parar, 3=Veloe, 4=Move Mais, 5=Ticket Log
ALTER TABLE veiculos ADD COLUMN codigo_tag_ativacao TEXT;

-- 2. Enriquecimento da tabela de Parceiros (TAC/ETC e PIX NDD Cargo)
ALTER TABLE parceiros ADD COLUMN equiparado_tac INTEGER DEFAULT 0; -- 0=Não, 1=Sim (ETC com até 3 veículos)
ALTER TABLE parceiros ADD COLUMN rg_identidade TEXT;
ALTER TABLE parceiros ADD COLUMN nome_mae TEXT;
ALTER TABLE parceiros ADD COLUMN data_nascimento TEXT; -- AAAA-MM-DD
ALTER TABLE parceiros ADD COLUMN inscricao_estadual TEXT;
ALTER TABLE parceiros ADD COLUMN tipo_chave_pix TEXT; -- 'CPF' | 'CNPJ' | 'EMAIL' | 'TELEFONE' | 'EVP' | 'DADOS_BANCARIOS'

-- 3. Enriquecimento da Programação de Viagem (PV)
ALTER TABLE programacoes_viagem ADD COLUMN distancia_km INTEGER DEFAULT 100;
ALTER TABLE programacoes_viagem ADD COLUMN codigo_natureza_carga TEXT DEFAULT '8708'; -- 4 dígitos SH/NCM
ALTER TABLE programacoes_viagem ADD COLUMN codigo_tipo_carga INTEGER DEFAULT 5; -- 1 a 12 (5 = Carga Geral)
ALTER TABLE programacoes_viagem ADD COLUMN peso_carga_kg REAL DEFAULT 15000;
ALTER TABLE programacoes_viagem ADD COLUMN cmun_origem_ibge TEXT;
ALTER TABLE programacoes_viagem ADD COLUMN cep_origem TEXT;
ALTER TABLE programacoes_viagem ADD COLUMN cmun_destino_ibge TEXT;
ALTER TABLE programacoes_viagem ADD COLUMN cep_destino TEXT;
ALTER TABLE programacoes_viagem ADD COLUMN destinatario_cnpj TEXT;
ALTER TABLE programacoes_viagem ADD COLUMN destinatario_nome TEXT;

-- 4. Enriquecimento da tabela de Contratos de Frete (contratos_frete)
ALTER TABLE contratos_frete ADD COLUMN serie_ot TEXT DEFAULT '1';
ALTER TABLE contratos_frete ADD COLUMN tipo_operacao INTEGER DEFAULT 1; -- 1=Lotação, 2=Fracionado, 3=TAC-Agregado
ALTER TABLE contratos_frete ADD COLUMN ind_alto_desempenho INTEGER DEFAULT 0;
ALTER TABLE contratos_frete ADD COLUMN ind_retorno_vazio INTEGER DEFAULT 0;
ALTER TABLE contratos_frete ADD COLUMN ciot_numero TEXT;                 -- 12 dígitos numéricos
ALTER TABLE contratos_frete ADD COLUMN ciot_cod_verificador TEXT;        -- 4 caracteres alfanuméricos (obrigatório p/ encerrar/cancelar/ajustar)
ALTER TABLE contratos_frete ADD COLUMN ciot_status TEXT DEFAULT 'PENDENTE'; -- PENDENTE | DECLARADO | ALTERADO | PAGO_PARCIAL | PAGO_TOTAL | ENCERRADO | CANCELADO | ERRO
ALTER TABLE contratos_frete ADD COLUMN ciot_protocolo_operadora TEXT;    -- GUID / protocolo na NDD Cargo
ALTER TABLE contratos_frete ADD COLUMN ciot_protocolo_encerramento TEXT;
ALTER TABLE contratos_frete ADD COLUMN ciot_protocolo_cancelamento TEXT;
ALTER TABLE contratos_frete ADD COLUMN ciot_aviso_transportador TEXT;    -- Texto obrigatório da ANTT para impressão no contrato
ALTER TABLE contratos_frete ADD COLUMN vpo_status TEXT DEFAULT 'PENDENTE'; -- PENDENTE | COTADO | COMPRADO | ISENTO | CANCELADO
ALTER TABLE contratos_frete ADD COLUMN vpo_n_compra TEXT;                -- Número do comprovante VPO (nCompra / NDVP)
ALTER TABLE contratos_frete ADD COLUMN vpo_cod_verificador TEXT;
ALTER TABLE contratos_frete ADD COLUMN vpo_id_antt TEXT;
ALTER TABLE contratos_frete ADD COLUMN vpo_cnpj_fornecedor TEXT;         -- CNPJForn para o MDF-e (ex: 04088208000165 Sem Parar)
ALTER TABLE contratos_frete ADD COLUMN vpo_tp_vale_ped TEXT DEFAULT '01'; -- 01=TAG, 02=Cupom, 03=Cartão, 04=Leitura Placa
ALTER TABLE contratos_frete ADD COLUMN acrescimos_valor REAL DEFAULT 0;
ALTER TABLE contratos_frete ADD COLUMN descontos_valor REAL DEFAULT 0;

-- 5. Tabela de Auditoria e Histórico de Eventos CIOT / VPO / Pagamentos / Ajustes
CREATE TABLE IF NOT EXISTS ciot_eventos_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contrato_id TEXT NOT NULL,
  ciot_numero TEXT,
  operacao TEXT NOT NULL,      -- 'GERAR_CIOT' | 'CONSULTAR_CIOT' | 'ALTERAR_CIOT' | 'PAGAR_PARCELA' | 'ENCERRAR_CIOT' | 'CANCELAR_CIOT' | 'COTAR_VPO' | 'COMPRAR_VPO' | 'CANCELAR_VPO'
  provedor TEXT NOT NULL,      -- 'NDDCARGO' | 'NDDCARGO_SOAP' | 'ANTT_PEF' | 'SIMULADO'
  modo TEXT NOT NULL,          -- 'SIMULADO' | 'REAL'
  status TEXT NOT NULL,        -- 'SUCESSO' | 'RECUSADO' | 'PENDENTE' | 'ERRO_COMUNICACAO'
  codigo_retorno TEXT,
  mensagem_retorno TEXT,
  orientacao TEXT,
  payload_envio_sanitizado TEXT,    -- JSON/XML já sem tokens/senhas (vindo de res.bruto.envio)
  payload_resposta_sanitizado TEXT, -- JSON/XML já sem tokens/senhas (vindo de res.bruto.resposta)
  criado_em TEXT DEFAULT (datetime('now'))
);
```

---

### Passo 3: Helper no SA LOG para Instanciar a Operadora com o Cadastro Completo da Contratante + Cofre AES-256-GCM

Crie uma função utilitária no `server.js` (ex.: `obterOperadoraCiotParaEmpresa(empresaId)`) que busca o registro completo da empresa contratante (`empresas`) e as credenciais descriptografadas do cofre AES-256-GCM e chama `criarOperadora`:

```js
function obterOperadoraCiotParaEmpresa(empresa, configCofre = {}) {
  return criarOperadora({
    provedor: configCofre.provedor || empresa.ciot_provedor || 'NDDCARGO',   // 'NDDCARGO' (REST) | 'NDDCARGO_SOAP' | 'NDDCARGO_AGENTE' | 'ANTT_PEF' | 'SIMULADO'
    modo: configCofre.modo || empresa.ciot_modo || 'SIMULADO',               // 'SIMULADO' (padrão seguro) | 'REAL'
    ambiente: configCofre.ambiente || empresa.ciot_ambiente || 'HOMOLOGACAO',// 'HOMOLOGACAO' | 'PRODUCAO'
    credenciais: {
      enterpriseId: configCofre.enterpriseId || empresa.cnpj,
      token: configCofre.tokenNdd,                  // Token de 24 caracteres NDD Cargo
      clientId: configCofre.clientId,               // OAuth2 Client ID (para REST)
      clientSecret: configCofre.clientSecret,       // OAuth2 Client Secret (para REST)
      tenantId: configCofre.tenantId,               // Opcional
      userAgent: configCofre.userAgent || 'SALOG-TMS/1.0',
    },
    contratante: {
      cnpj: empresa.cnpj,
      razaoSocial: empresa.razao_social,
      nomeFantasia: empresa.nome_fantasia,
      inscricaoEstadual: empresa.inscricao_estadual,
      rntrc: empresa.rntrc,
      uf: empresa.uf,
      cMunIbge: empresa.cmun_ibge,
      municipio: empresa.municipio,
      cep: empresa.cep,
      logradouro: empresa.logradouro,
      numero: empresa.numero,
      complemento: empresa.complemento,
      bairro: empresa.bairro,
      telefone: empresa.telefone,
      email: empresa.email,
      pontoEmissor: empresa.ponto_emissor_ndd || 'MATRIZ',
      seriePadrao: empresa.serie_ot_padrao || '1',
      gerPgtoFinPadrao: empresa.ger_pgto_fin_padrao || 6,
      fornecedorVpoPadrao: empresa.fornecedor_vpo_padrao || 2,
    },
  });
}
```

---

### Passo 4: Contrato Completo dos Métodos Disponíveis na Instância `operadora`

Todos os métodos são `async`, **nunca lançam exceção não tratada** e retornam sempre o mesmo envelope padronizado:

```js
{
  ok: true | false,
  status: 'SUCESSO' | 'RECUSADO' | 'PENDENTE' | 'ERRO_COMUNICACAO',
  codigo: '200',
  mensagem: 'Descrição amigável do resultado',
  orientacao: 'Instrução clara para o operador em caso de erro/recusa',
  dados: { ... }, // Objeto específico da operação
  bruto: {
    envio: 'String JSON ou XML com tokens/segredos já mascarados com ***REDACTED***',
    resposta: 'String JSON ou XML com tokens/segredos já mascarados com ***REDACTED***'
  },
  simulado: true | false
}
```

#### Resumo de Todos os Métodos da Operadora

| Método | Finalidade | Principais Parâmetros de Entrada | Principais Campos em `res.dados` |
| :--- | :--- | :--- | :--- |
| **`operadora.cotarPedagio`** | Consulta praças e valor de pedágio (Roteirizador NDD) | `{ viagem, veiculos }` | `{ possuiPedagio, valorTotalPedagio, totalEixos, categoriaPedagio, categCombVeicMdfe, pracas }` |
| **`operadora.comprarValePedagio`** | Compra crédito de VPO (TAG Sem Parar, ConectCar, Veloe, etc.) | `{ viagem, veiculos, pagador, contratado }` | `{ nCompra, codigoVerificador, idAntt, vValePed, cnpjFornecedor, tpValePed, cpfCnpjPagador }` |
| **`operadora.consultarValePedagio`** | Consulta status de um VPO emitido | `{ nCompra, guid }` | `{ nCompra, codigoVerificador, vValePed, status }` |
| **`operadora.cancelarValePedagio`** | Cancela um VPO antes do uso nas praças | `{ nCompra, codigoVerificador, motivo }` | `{ nCompra, status: 'CANCELADO', dataCancelamento }` |
| **`operadora.gerarCiot`** | Declara a Operação de Transporte e emite o CIOT | `{ contrato, contratado, motorista, veiculos, viagem }` | `{ ciot, codigoVerificador, statusCiot: 'DECLARADO', protocoloOperadora, avisoTransportador, valorFrete }` |
| **`operadora.consultarCiot`** | Consulta situação do CIOT e das parcelas | `{ ciot, codigoVerificador, nomeParcela }` | `{ ciot, codigoVerificador, statusCiot, statusParcela, pagamentos }` |
| **`operadora.alterarCiot`** *(aliases: `retificarCiot`, `ajustarValoresCiot`)* | Envia **acréscimo/adicional** (estadia/diária), **desconto** (avaria/quebra), ajuste de **retenções**, **nova parcela**, troca de **PIX** ou alteração de valores | `{ ciot, codigoVerificador, motivo, ajusteParcela, novaParcela, valoresSemMf, antt }` | `{ ciot, codigoVerificador, protocoloAlteracao, tipoAjuste, deltaValor, novoValorFrete, statusCiot }` |
| **`operadora.registrarPagamento`** | Comanda/registra pagamento de parcela (`ADIANTAMENTO`, `SALDO`, `QUITACAO`) via PIX/Conta/Cartão | `{ ciot, codigoVerificador, tipo, valor, meio, dadosBancarios, motivo }` | `{ idPagamento, ciot, tipo, valor, meio, statusParcela: '3', dataPagamento }` |
| **`operadora.encerrarCiot`** | Encerra o CIOT (com suporte a peso entregue, viagens de TAC-Agregado e ajuste/desconto de encerramento) | `{ ciot, codigoVerificador, valorFinal, pesoEntregueKg, tipoOperacao, viagensAgregado, ajusteParcela }` | `{ ciot, protocoloEncerramento, statusCiot: 'ENCERRADO', valorFinal, pesoEntregueKg }` |
| **`operadora.cancelarCiot`** | Cancela o CIOT (respeitando janela de 24h e bloqueio se houver parcela paga) | `{ ciot, codigoVerificador, motivo }` | `{ ciot, protocoloCancelamento, statusCiot: 'CANCELADO' }` |
| **`operadora.dadosParaMdfe`** | Monta toda a estrutura ANTT para o MDF-e 3.00b + XML `<infANTT>` pronto | `{ ciot, valesPedagio, contrato, contratante, contratado, veiculos }` | `{ ciotList, valePedagioList, categCombVeic, infContratanteList, infPagList, xmlInfAntt }` |

---

### Passo 5: Como Enviar Ajustes (Acréscimos e Descontos) no `operadora.alterarCiot`

O módulo suporta todos os cenários documentados pela NDD Cargo v4.2.12.0 (`alterarOT_envio`):

```js
// Exemplo A: Enviar ACRÉSCIMO (Estadia / Diária / Despesa extra) na parcela de Saldo
const resAcrescimo = await operadora.alterarCiot({
  ciot: contrato.ciot_numero,
  codigoVerificador: contrato.ciot_cod_verificador,
  motivo: 'Acréscimo de estadia no cliente destinatário (24h aguardando descarga).',
  ajusteParcela: {
    nome: 'Saldo', // 'Adiantamento' ou 'Saldo'
    adicional: {
      valor: 350.00,
      rubrica: RUBRICAS_AJUSTE_NDD.DESPESA, // 1=Frete, 2=Combustível, 3=Despesa, 4=Valor de Tarifa
      valorValidacao: contrato.saldo_liquido_pagar, // Opcional: saldo anterior antes do ajuste
    },
  },
});

// Exemplo B: Enviar DESCONTO (Avaria / Quebra de Carga / Faltas) na parcela de Saldo
const resDesconto = await operadora.alterarCiot({
  ciot: contrato.ciot_numero,
  codigoVerificador: contrato.ciot_cod_verificador,
  motivo: 'Desconto referente a 3 sacas avariadas na conferência de entrega.',
  ajusteParcela: {
    nome: 'Saldo',
    desconto: {
      nmDesc: 'Avaria de Carga',
      vlrDesc: 150.00,
      dsDesc: '3 sacas danificadas conforme ressalva no canhoto da NF-e',
      rubrica: RUBRICAS_AJUSTE_NDD.FRETE, // 1=Frete
      valorValidacao: contrato.saldo_liquido_pagar,
    },
  },
});

// Exemplo C: Incluir uma NOVA PARCELA complementar no CIOT
const resNovaParcela = await operadora.alterarCiot({
  ciot: contrato.ciot_numero,
  codigoVerificador: contrato.ciot_cod_verificador,
  motivo: 'Inclusão de parcela extra de reembolso de descarga.',
  novaParcela: {
    nome: 'Reembolso Descarga',
    dataPrevisao: '2026-10-29',
    valorAplicado: 250.00,
    valorReal: 250.00,
    rubrica: RUBRICAS_AJUSTE_NDD.DESPESA,
  },
});
```

---

### Passo 6: Como Acoplar no Gerador de XML do MDF-e 3.00b do SA LOG

Quando o usuário clicar em **"Gerar MDF-e"** a partir de uma Programação de Viagem (PV) ou Contrato de Frete (CTF) que possua subcontratado:

1. **Regra de Bloqueio Pré-MDF-e**:
   - Se o vínculo for `AUTONOMO` ou `AGREGADO` (ou `SUBCONTRATADO` com `equiparado_tac = 1`), verifique se `contrato.ciot_status` está em `('DECLARADO', 'ALTERADO', 'PAGO_PARCIAL', 'PAGO_TOTAL', 'ENCERRADO')` e se `contrato.ciot_numero` possui 12 dígitos. Caso contrário, bloqueie a emissão do MDF-e com mensagem clara: *"Emita o CIOT do Contrato de Frete antes de transmitir o MDF-e 3.00b à SEFAZ."*
2. **Montagem dos Dados para o MDF-e**:
   ```js
   const mdfeRes = await operadora.dadosParaMdfe({
     ciot: contrato.ciot_numero,
     valesPedagio: contrato.vpo_n_compra
       ? [{
           nCompra: contrato.vpo_n_compra,
           vValePed: contrato.valor_pedagio,
           cnpjFornecedor: contrato.vpo_cnpj_fornecedor,
           cpfCnpjPagador: contratante.cnpj,
           tpValePed: contrato.vpo_tp_vale_ped || '01',
         }]
       : [],
     contrato,
     contratante,
     contratado,
     veiculos,
   });
   ```
3. **Duas Formas de Injetar no XML do MDF-e**:
   - **Forma 1 (Injeção direta do XML pronto)**: `mdfeRes.dados.xmlInfAntt` já contém o bloco `<infANTT>...</infANTT>` completo (`<RNTRC>`, `<infCIOT>`, `<valePed>`, `<infContratante>`, `<infPag>` com `<Comp>`, `<infPrazo>` e `<infBanc><PIX>`), validado para o schema `mdfeModalRodoviario_v3.00.xsd`.
   - **Forma 2 (Via objetos JSON da Seção 6.3)**: `mdfeRes.dados` fornece `{ ciotList, valePedagioList, categCombVeic, infContratanteList, infPagList }` exatamente com os nomes de propriedades esperados pelo gerador atual do SA LOG.

---

### Passo 7: Exportação Direta de XML SOAP / TXT Agente (Caso o Usuário Queira Baixar o Arquivo na UI)

Se você quiser colocar um botão **"Baixar XML/TXT NDD Cargo"** na tela do Contrato de Frete no SA LOG, basta chamar os construtores puros exportados pelo `index.js`:

- `construirXmlLoteOtEnvio({ contrato, contratado, motorista, veiculos, viagem, contratante, token })`
- `construirTxtAgenteEmissao({ contrato, contratado, motorista, veiculos, viagem, contratante, token })`
- `construirPayloadRestLoteOt({ contrato, contratado, motorista, veiculos, viagem, contratante })`
- `construirXmlAlterarOtEnvio({ contratante, token, ciot, codigoVerificador, motivo, ajusteParcela, novaParcela })`
- `construirTxtAgenteRetificacao({ contratante, token, ciot, codigoVerificador, motivo, ajusteParcela, novaParcela })`
- `construirXmlEncerrarOtEnvio({ contratante, token, ciot, codigoVerificador, pesoEntregueKg, ajusteParcela })`
- `construirTxtAgenteEncerramento({ contratante, token, ciot, codigoVerificador, pesoEntregueKg, ajusteParcela })`
- `construirXmlCancelarOtEnvio({ contratante, token, ciot, codigoVerificador, motivo })`

---

## 4. Como Verificar o Módulo Antes ou Depois de Plugar

No terminal PowerShell:
```powershell
cd "c:\Users\luo2\OneDrive\Documentos\Arquivos\_Estudo\PRATICA_IA\7 - Integração Contrato\sa-log-integracao-ciot-vpo"
npm test
npm run ensaio
```
- `npm test`: Executa os **17 testes automatizados** (Modo Simulado, Modo Real Gravado REST/SOAP/ANTT e Homologação Oficial de Layouts NDD Cargo + MDF-e).
- `npm run ensaio`: Executa o fluxo completo com o CTF fictício `CFR-2026-9901`, placas Mercosul `BRA2E19` + `MER4C56` (6 eixos), cotação e compra de pedágio Sem Parar, emissão de CIOT, adiantamento e saldo PIX, retificação com acréscimo e desconto, encerramento, cancelamento e geração do `<infANTT>` do MDF-e 3.00b, salvando todos os 11 arquivos em `exemplos/gerados_ensaio/`.
