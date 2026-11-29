# Integração CIOT e Vale-Pedágio (VPO): briefing para desenvolvimento externo

Data: 24/10/2026. Projeto de origem: **SA LOG** (TMS com emissão de CT-e 4.00, MDF-e 3.00b e Contrato de Frete).

---

## 0. Regras para quem for desenvolver (leia antes de tudo)

1. **Não mexa na pasta do projeto SA LOG nem no repositório GitHub dele.** Não clone, não abra PR, não faça push, não altere arquivos de lá.
2. **Crie tudo numa pasta nova e separada**, por exemplo `sa-log-integracao-ciot-vpo/`. Depois o dono do projeto traz o resultado para o SA LOG junto com o assistente que já trabalha nele.
3. Entregue um **módulo isolado**, que conversa com o resto só pela interface da seção 6. Ele não grava nada em banco: o SA LOG guarda os dados.
4. **Nenhum segredo no código** (tokens, senhas, certificados). Tudo entra pela configuração, e no SA LOG os segredos ficam cifrados.
5. Precisa ter um **modo simulado** (funciona sem a operadora, com respostas no formato real) e um **modo real** (chama a operadora). O simulado é o padrão.
6. Tudo em **Node.js 20, CommonJS** (`require`/`module.exports`), com poucas dependências e testes com `node:test`.
7. Quando não tiver certeza de uma regra legal ou de um campo da operadora, **marque como "a confirmar"**. Não invente.

---

## 1. O que é o SA LOG (contexto mínimo)

- **Backend:** Express e Prisma (SQLite no desenvolvimento, PostgreSQL em produção). **Frontend:** React e Vite.
- **Dados da emissão:** um único JSON (cotações, cargas, viagens, notas, CT-es, MDF-es, contratos e cadastros), lido e gravado por um serviço central. As alterações rodam em fila, uma de cada vez.
- **Segredos:** o SA LOG já tem um cofre AES-256-GCM, onde ficam o certificado A1 e as senhas das integrações. As credenciais da operadora vão para lá.
- **Fluxo operacional:** Cotação → Programação de Carga (PC) → Programação de Viagem (PV: veículo, motorista e frete contratado) → CT-e → MDF-e → **Contrato de Frete** (quando a viagem é feita por terceiro: TAC, agregado ou ETC).
- A emissão de CT-e e MDF-e já assina o XML e valida pelo schema oficial. A transmissão à SEFAZ ainda é simulada.

---

## 2. O que existe hoje sobre CIOT e vale-pedágio (estado real)

| Item | Situação hoje | Problema |
|---|---|---|
| **CIOT no Contrato de Frete** | Gerado como **número aleatório de 12 dígitos** quando não é informado | Fictício: não existe na ANTT |
| **CIOT no MDF-e** (`infANTT/infCIOT`) | Sai no XML, mas o valor padrão é **fixo `123456789012`** quando não é informado | Fictício |
| **Vale-pedágio no MDF-e** | Os dados são montados (fornecedor fixo `04.088.208/0001-65`, `nCompra = VP-<nº MDF-e>`, valor da PV), mas **não saem no XML** | Falta o grupo `valePed/disp` no XML; os dados são fixos |
| **Contratante e pagamento do frete no MDF-e** | Os dados são montados (`infContratanteList`, `infPagList`), mas **não saem no XML** | Faltam os grupos `infContratante` e `infPag` |
| **Valor de pedágio** | Fica na PV (`valorPedagioContratado`) e no Contrato (`valorPedagio`) | Valor digitado à mão; não vem de uma compra de VPO |
| **Retenções do TAC (pessoa física)** | Calculadas no contrato: INSS, SEST/SENAT e IRRF | Regras simplificadas, a revisar com a contabilidade |
| **Adiantamento e saldo** | `adiantamentoPercent`, `adiantamentoValor`, `saldoLiquidoPagar`; quitação manual | Não há pagamento eletrônico (PEF) |
| **Cancelamento do contrato** | Permitido antes da quitação; grava `pendenciaCiot` ("cancelar o CIOT X na administradora") | Só um aviso: não cancela nada na operadora |

Em resumo: **não existe integração com operadora**. Tudo é preenchido à mão ou inventado.

---

## 3. Dados atuais que a integração vai usar (formato real, exemplos do cadastro de demonstração)

**Parceiro contratado (TAC pessoa física):**
```json
{ "id": "PAR-PROP-01", "tipoDocumento": "CPF", "documento": "318.442.918-04",
  "razaoSocial": "JOSE CARLOS PEREIRA TRANSPORTES (TAC AGREGADO)", "rntrc": "44910234",
  "cMunIbge": "3550308", "municipio": "São Paulo", "uf": "SP",
  "papeis": ["PROPRIETARIO_VEICULO", "CONTRATADO"], "modalidadeParceiro": "TAC_PF", "vinculoOperacional": "AGREGADO",
  "pisNit": "124.88910.72-1", "dependentesIrrf": 1,
  "dadosBancarios": { "banco": "341 - Itaú", "agencia": "0412", "conta": "88412-9", "chavePix": "318.442.918-04" } }
```
`modalidadeParceiro` pode ser `TAC_PF`, `ETC_PJ`, `CLIENTE` e outros. `vinculoOperacional` pode ser `FROTA`, `AGREGADO` ou `TERCEIRO`.

**Veículo:**
```json
{ "id": "VEI-CAV-01", "placa": "BRA2E19", "renavam": "01192837465", "papel": "TRACAO", "tipoFrota": "CARRETA",
  "tipoVeiculoTabela": "Carreta Refri", "vinculo": "FROTA", "ufLicenciamento": "SP", "taraKg": 9200,
  "capacidadeKg": 32000, "rntrc": "12345678", "proprietarioId": null }
```
Hoje **não existe** quantidade de eixos nem categoria de pedágio. A compra de VPO precisa disso, então a integração deve dizer quais campos faltam.

**Motorista:** `{ "id": "MOT-01", "nome": "...", "cpf": "284.910.338-15", "cnh": "...", "categoriaCnh": "AE", "validadeCnh": "2028-09-15" }`

**Viagem (PV), campos relevantes:** `origemCidade/origemUf`, `destinoCidade/destinoUf`, `percursoUfs` (ex.: `["PR"]`), `placaCavalo`, `placaCarreta1`, `motoristaCpf`, `vinculoOperacional`, `valorFreteContratado`, `valorPedagioContratado`, `coletaPrevista`, `entregaPrevista`.

**Contrato de Frete (hoje):**
```json
{ "id": "CFR-2026-0001", "empresaId": "EMP-02", "pvId": "PV-2026-0002", "parceiroContratadoId": "PAR-PROP-01",
  "contratadoDocumento": "318.442.918-04", "modalidadeParceiro": "TAC_PF", "vinculoOperacional": "AGREGADO",
  "motoristaCpf": "318.442.918-04", "placaCavalo": "FGH4J21", "placaCarreta1": "FGH5K99",
  "origemCidade": "Rio das Pedras", "origemUf": "SP", "destinoCidade": "Rio de Janeiro", "destinoUf": "RJ",
  "ciot": "884120993812", "valorBrutoFrete": 5530, "valorPedagio": 485,
  "baseInss": 1106, "inssRetido": 121.66, "sestSenatRetido": 27.65, "irrfRetido": 0, "totalRetencoes": 149.31,
  "adiantamentoPercent": 70, "adiantamentoValor": 3871, "saldoLiquidoPagar": 1509,
  "quitacaoStatus": "ADIANTAMENTO_LIBERADO", "status": null }
```

**Empresa emitente (contratante):** `cnpj`, `razaoSocial`, `rntrc`, `uf`, `cMunIbge`.

---

## 4. Regras de negócio e legais (base; confirmar a versão vigente)

- **CIOT:** obrigatório para a contratação de transportador autônomo (TAC) ou equiparado. É gerado por uma administradora de pagamento homologada pela ANTT (a "operadora"), que registra a operação de transporte. Base: Lei 11.442/2007 e a resolução vigente da ANTT sobre Pagamento Eletrônico de Frete (PEF) e CIOT (**confirmar o número e a versão**).
  - Ciclo típico: **declarar/gerar** a operação (CIOT) → **pagamentos** (adiantamento e saldo, pelo meio eletrônico da operadora) → **encerrar** a operação. Também há **cancelamento** (antes de pagar ou dentro do prazo da operadora) e, conforme a operadora, **retificação**.
  - Existe também o CIOT de **agregado** (operação por período, com várias viagens). Confirmar como a operadora trata esse caso.
- **Vale-pedágio obrigatório (VPO):** Lei 10.209/2001. O embarcador ou contratante paga o pedágio antecipadamente, separado do frete, por fornecedor habilitado (TAG ou cartão, conforme a operadora). Depende da **rota** e da **categoria do veículo e eixos**. Tem compra, cancelamento e consulta.
- **No MDF-e** (schema `mdfeModalRodoviario_v3.00.xsd`, grupo `infANTT`):
  - `infCIOT`: `CIOT` + `CPF`/`CNPJ` do responsável pela geração;
  - `valePed/disp`: `CNPJForn` (fornecedor), `CNPJPg`/`CPFPg` (quem paga), `nCompra`, `vValePed`, `tpValePed`; `categCombVeic` (categoria da combinação veicular);
  - `infContratante`: quem contratou o transporte;
  - `infPag`: pagamento do frete, com `Comp` (`tpComp`, `vComp`, `xComp`), `vContrato`, `indAltoDesemp`, `indPag`, `vAdiant`, `indAntecipaAdiant`, `infPrazo` (`nParcela`…) e dados bancários ou PIX/IPEF. **Conferir no XSD** os tamanhos, os valores permitidos e a obrigatoriedade de cada campo.
- Os valores de VPO e de pagamento informados no MDF-e precisam bater com o que foi feito na operadora.

---

## 5. Escopo da integração a construir

Operadora a definir. Exemplos de mercado: Repom, Pamcard, e-Frete, NDDCargo. **Confirmar com o dono do projeto qual será a primeira.** Faça uma camada comum e um adaptador por operadora.

**CIOT / PEF**
1. Gerar (declarar) a operação de transporte e obter o número do CIOT.
2. Registrar e consultar pagamentos: adiantamento, saldo, quitação e meio de pagamento (cartão, conta ou PIX, conforme a operadora).
3. Encerrar a operação (com o valor final).
4. Cancelar a operação.
5. Consultar a situação.

**Vale-pedágio**
1. Cotar o pedágio da rota (origem, destino, percurso e categoria do veículo).
2. Comprar o VPO e obter o número da compra, o valor, o fornecedor e o tipo.
3. Cancelar a compra.
4. Consultar a situação.

**Para o MDF-e:** devolver pronto o bloco de dados de `infCIOT`, `valePed/disp`, `infContratante` e `infPag` (seção 6.3).

---

## 6. Interface que o módulo deve expor (é assim que o SA LOG vai plugar)

### 6.1 Criação
```js
const { criarOperadora } = require('./index')
const operadora = criarOperadora({
  provedor: 'NOME_DA_OPERADORA',     // escolhe o adaptador
  modo: 'SIMULADO',                  // 'SIMULADO' (padrão) | 'REAL'
  ambiente: 'HOMOLOGACAO',           // 'HOMOLOGACAO' | 'PRODUCAO'
  credenciais: { /* usuário, senha, token, certificado… — vindos do cofre do SA LOG */ },
  contratante: { cnpj, razaoSocial, rntrc, uf },
  fetch,                             // opcional, para testes
})
```

### 6.2 Métodos (todos `async`, todos devolvem o mesmo formato de resultado)
```js
operadora.gerarCiot({ contrato, contratado, motorista, veiculos, viagem })
operadora.consultarCiot({ ciot })
operadora.registrarPagamento({ ciot, tipo: 'ADIANTAMENTO'|'SALDO'|'QUITACAO', valor, meio, dadosBancarios })
operadora.encerrarCiot({ ciot, valorFinal, pesoEntregueKg })
operadora.cancelarCiot({ ciot, motivo })
operadora.cotarPedagio({ viagem, veiculos })
operadora.comprarValePedagio({ viagem, veiculos, pagador })
operadora.cancelarValePedagio({ nCompra, motivo })
operadora.consultarValePedagio({ nCompra })
operadora.dadosParaMdfe({ ciot, valesPedagio, contrato, contratante }) // monta os grupos do MDF-e (6.3)
```
As entradas usam os formatos da seção 3. Os campos que faltam hoje (eixos, categoria) entram como parâmetros e precisam estar listados no README.

**Resultado padrão de todo método:**
```js
{ ok: true|false,
  status: 'SUCESSO'|'RECUSADO'|'PENDENTE'|'ERRO_COMUNICACAO',
  codigo: 'código da operadora', mensagem: 'texto para o usuário', orientacao: 'o que fazer, se houver',
  dados: { /* ex.: { ciot, protocolo } ou { nCompra, vValePed, cnpjFornecedor, tpValePed } */ },
  simulado: true|false,
  bruto: { envio: '…sem segredos…', resposta: '…' } }   // para auditoria, sem senha ou token
```
Erros de rede ou prazo esgotado viram `ERRO_COMUNICACAO` sem lançar exceção. Uma recusa da operadora vira `RECUSADO`, com código e mensagem.

### 6.3 Formato do `dadosParaMdfe` (nomes como o SA LOG já usa em `modalRodoviario`)
```js
{ ciotList: [{ ciot, cpfCnpjResponsavel }],
  valePedagioList: [{ cnpjFornecedor, cpfCnpjPagador, nCompra, vValePed, tpValePed }],
  categCombVeic: '…',
  infContratanteList: [{ nome, cpfCnpj }],
  infPagList: [{ xNome, cpfCnpj, componentes: [{ tpComp, vComp, xComp }], vContrato, indAltoDesemp, indPag, vAdiant, indAntecipaAdiant, parcelas: [{ nParcela, dVenc, vParcela }], banco: { codBanco, codAgencia } | { pix } | { cnpjIpef } }] }
```

---

## 7. Onde isso entra no SA LOG (feito depois pelo assistente do projeto, não por você)

Fica aqui só para você saber o que vai consumir o módulo:
- **Gerar o Contrato de Frete** → `gerarCiot` (e `comprarValePedagio`, quando houver). O CIOT real substitui o número aleatório.
- **Cancelar o contrato** → `cancelarCiot` e `cancelarValePedagio`. Substitui o aviso `pendenciaCiot`.
- **Registrar o pagamento ou quitar** → `registrarPagamento` e `encerrarCiot`.
- **Emitir o MDF-e** → `dadosParaMdfe`. O SA LOG passa a gravar `valePed`, `infContratante` e `infPag` no XML e valida pelo schema oficial.
- **Configuração da emissão** → nova aba "Operadora CIOT/VPO", com as credenciais no cofre.
- **Cadastro de veículos** → os campos que você indicar como necessários (eixos, categoria).

---

## 8. Entregáveis esperados

1. Pasta separada com `index.js` (`criarOperadora`), uma camada comum, os adaptadores (pelo menos o simulado e o da operadora escolhida) e `README.md`.
2. **Modo simulado completo**, com recusas realistas: dados faltando, CIOT já encerrado, cancelamento fora do prazo, saldo insuficiente, rota sem praça de pedágio.
3. **Testes `node:test`** para cada método nos dois modos (o real com respostas gravadas em arquivo, sem rede).
4. Exemplos de requisição e resposta da operadora (com dados fictícios), na pasta `exemplos/`.
5. Lista de **"a confirmar"**: regras legais, campos da operadora e prazos.
6. Lista de **campos que o SA LOG precisa ter** e ainda não tem (ex.: eixos, categoria, tipo de cartão do motorista).

---

## 9. Perguntas para levar ao dono do projeto antes de começar o modo real

- Qual operadora será a primeira, e há contrato ou ambiente de homologação?
- O CIOT será por viagem ou de agregado (por período)?
- Qual meio de pagamento será usado: cartão da operadora, conta ou PIX?
- Quem paga o vale-pedágio em cada cliente (embarcador ou a própria SA LOG)?
- Qual é o fornecedor de VPO (TAG ou cartão)?
