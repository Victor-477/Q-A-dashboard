# Rodando na nuvem

Guia para publicar o Q&A Dashboard na internet, para testes com a turma fora da
rede local.

> O painel Electron **não** vai para a nuvem. Lá o servidor roda sozinho; o
> painel continua sendo a forma de usar na rede da escola.

---

## O que muda em relação à rede local

| | Rede local (Electron) | Nuvem |
|---|---|---|
| Quem inicia | Painel dá `spawn` no servidor | Plataforma roda o container |
| HTTPS | Certificado autoassinado próprio | Certificado real da plataforma |
| Porta | Tenta 3000, 3001, 3002... | Exatamente a porta atribuída |
| Banco | `%APPDATA%\qa-dashboard\data` | Volume montado em `/data` |
| Acesso | Quem está no Wi-Fi | Qualquer um com a URL → **código de sala** |
| Senha | Gerada e mostrada no painel | Definida como secret |

O servidor detecta a nuvem sozinho (`FLY_APP_NAME`, `RENDER`, `RAILWAY_ENVIRONMENT`
ou `QA_CLOUD=true`) e aplica os ajustes: desliga o TLS próprio, confia no
proxy para ler o IP real do aluno e falha alto se não conseguir a porta.

---

## Passo a passo

### 1. Instalar e entrar

```bash
# Windows (PowerShell)
iwr https://fly.io/install.ps1 -useb | iex

fly auth signup   # ou: fly auth login
```

### 2. Criar o app

O `fly.toml` já está no repositório. Crie o app sem subir nada ainda:

```bash
fly launch --no-deploy --copy-config --name qa-board --region gru
```

Troque `qa-board` por um nome livre — ele vira `https://SEU-NOME.fly.dev`.

### 3. Criar o volume

**Este passo não é opcional.** Sem volume, o SQLite é recriado vazio a cada
deploy e todas as perguntas somem junto.

```bash
fly volumes create qa_board_data --region gru --size 1
```

1 GB é muito mais do que uma escola inteira usa; o banco de uma aula cheia fica
na casa de poucos megabytes.

### 4. Definir os segredos

```bash
fly secrets set TEACHER_PASSWORDS="escolha-uma-senha-forte"
fly secrets set QA_ROOM_CODE="AULA-7X2K"
```

- **`TEACHER_PASSWORDS`** — defina explicitamente. Se deixar em branco o
  servidor gera uma e grava no banco, mas aí ela só aparece nos logs.
- **`QA_ROOM_CODE`** — o código que os alunos digitam para entrar. Troque a cada
  turma: trocar o código invalida na hora todos os acessos anteriores.

### 5. Subir

```bash
fly deploy
```

O Fly constrói a imagem nos servidores dele — **não precisa ter Docker na sua
máquina**.

### 6. Conferir

```bash
fly logs
fly status
curl https://SEU-NOME.fly.dev/healthz
```

Links para a turma:

```text
https://SEU-NOME.fly.dev/student     alunos
https://SEU-NOME.fly.dev/teacher     professor
```

---

## Como fica para o aluno

1. Abre o link.
2. Digita o código da sala (`AULA-7X2K`).
3. Digita o nome.
4. Envia perguntas normalmente.

O código é pedido **uma vez por dispositivo** e vale 12 horas
(`QA_ROOM_TTL_HOURS`). Não há cadastro, senha nem e-mail.

---

## Variáveis

| Variável | Onde definir | Para quê |
|---|---|---|
| `TEACHER_PASSWORDS` | secret | Senha do professor |
| `QA_ROOM_CODE` | secret | Código de entrada dos alunos |
| `QA_ROOM_TTL_HOURS` | `fly.toml` | Validade do acesso do aluno (12) |
| `QA_SESSION_TTL_HOURS` | `fly.toml` | Validade do login do professor (12) |
| `QA_DATA_DIR` | `fly.toml` | `/data`, o volume |
| `QA_CLOUD` | `fly.toml` | Força o modo nuvem |
| `QA_TRANSLATE_URL` | secret | Servidor de tradução (opcional) |

Trocar o código da sala no meio do semestre:

```bash
fly secrets set QA_ROOM_CODE="AULA-9K4M"   # reinicia o app sozinho
```

---

## Limites que você precisa conhecer

### Uma instância só

O `fly.toml` fixa **uma** máquina, e isso é proposital. A lista de conexões SSE
vive dentro do processo: com duas instâncias, alunos conectados na instância A
nunca veriam perguntas enviadas para a B. O quadro simplesmente não atualizaria
para metade da turma.

Uma máquina `shared-cpu-1x` com 512 MB aguenta uma sala com folga — cada aluno
custa uma conexão aberta, não CPU.

Para escalar de verdade seria preciso um canal de pub/sub (Redis) entre as
instâncias. É trabalho real e desnecessário para uso em sala.

### Limites de taxa

Já ativos, por IP:

| Rota | Limite |
|---|---|
| `POST /api/questions` | 10/min |
| `POST /api/teacher/login` | 5/min |
| `POST /api/room/join` | 10/min |

O limite de login é o que impede alguém de ficar chutando a senha do professor
da internet aberta — na rede local isso não era um risco realista.

Atenção: numa escola, a turma inteira costuma sair pelo **mesmo IP** (NAT). Se
os alunos começarem a tomar 429 ao enviar perguntas, suba o limite em
`server.ts` (`rateLimit({ name: "ask", ... })`).

### Custo

Fly cobra por máquina e volume. Uma `shared-cpu-1x` 512 MB com 1 GB de volume
fica na faixa de poucos dólares por mês. `auto_stop_machines` está **desligado**
de propósito: parar a máquina no meio da aula derrubaria todas as conexões SSE.

Para não pagar fora de uso:

```bash
fly scale count 0    # desliga (o volume e os dados continuam)
fly scale count 1    # liga de novo
```

---

## Testar a imagem localmente

Precisa de Docker rodando:

```bash
docker build -t qa-board .

docker volume create qa-board-data

docker run --rm -p 8080:8080 -v qa-board-data:/data \
  -e QA_ROOM_CODE="AULA-7X2K" \
  -e TEACHER_PASSWORDS="senha-de-teste" \
  qa-board
```

Abra <http://localhost:8080/student>.

---

## Problemas comuns

**Perguntas somem a cada deploy.** O volume não está montado. Confira com
`fly volumes list` e veja se `[mounts]` no `fly.toml` aponta para o mesmo nome.

**Alunos tomam 403.** O `QA_ROOM_CODE` mudou ou o token de 12h venceu. Basta
digitar o código de novo.

**Alunos tomam 429 em massa.** A escola sai toda pelo mesmo IP. Aumente o limite
de `ask`.

**O quadro não atualiza.** Confirme que há só uma máquina: `fly status` deve
mostrar uma. Se houver duas, `fly scale count 1`.

**`npm run build` falha no Docker.** Use `build:docker`. O script do Windows
chama o esbuild via `node node_modules/esbuild/bin/esbuild`, que no Linux é o
binário nativo e não um script JS.

---

# Azure App Service (App Service for Students)

Este projeto já rodou em produção no Azure. O caminho abaixo é o que funcionou,
com as quatro armadilhas que custaram tempo — leia a seção de armadilhas antes
de começar, não depois.

## Recursos criados

| Item | Valor usado |
| :--- | :--- |
| Grupo de recursos | `rg-qa-board` |
| Plano | **B1 Básico**, Linux (começou no F1 gratuito — ver armadilha 5) |
| Região | Brazil South |
| Runtime | Node 24 LTS |
| Deploy | GitHub Actions com credencial federada (OIDC) |

## Passo a passo

### 1. Criar o Web App

No portal: **Create a resource → Web App**. Publish `Code`, runtime `Node 24
LTS`, OS `Linux`. A região mais próxima no Brasil é Brazil South.

Escolha o plano **B1 Básico**, não o `F1 Free`. O gratuito serve para ver o app
de pé, mas derruba uma aula de verdade — a armadilha 5 explica por quê. Em
**Settings → Configuration → General settings**, ligue **Always On**; o campo só
existe a partir do B1.

### 2. Configurar as variáveis de ambiente

Em **Settings → Environment variables**, antes de qualquer deploy:

| Nome | Valor | Por quê |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | **Obrigatório.** Sem isso o app não sobe (ver armadilhas) |
| `QA_CLOUD` | — | **Não é mais preciso.** O servidor reconhece a Azure sozinho pelo `WEBSITE_SITE_NAME`; defina só para forçar o contrário |
| `QA_DATA_DIR` | `/home/data` | Único caminho que persiste entre reinícios |
| `QA_ROOM_CODE` | o código da sua aula | Sem isso o quadro fica aberto na internet |
| `TEACHER_PASSWORDS` | a senha do professor | Senhas separadas por vírgula |
| `QA_SESSION_TTL_HOURS` | `12` | Validade da sessão do professor |
| `QA_ROOM_TTL_HOURS` | `12` | Validade do token de sala do aluno |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` | **Obrigatório.** Ver armadilhas |

### 3. Comando de inicialização

Em **Settings → Configuration → Startup Command**:

```
node server.cjs
```

Deixe esse campo **vazio** até o primeiro deploy existir. Um comando de
inicialização apontando para um arquivo que ainda não foi publicado põe o
contêiner em loop de falha e queima a cota do F1 (ver armadilhas).

### 4. Deploy pelo GitHub Actions

Conecte o repositório em **Deployment → Deployment Center** (o portal cria a
credencial federada e o workflow). Depois **substitua** o workflow gerado: o
arquivo do portal não compila nada. O workflow deste repositório
(`.github/workflows/main_qa-board-aula.yml`) compila no CI e publica só o
conteúdo de `dist/`.

### 5. Conferir

```powershell
curl https://SEU-APP.azurewebsites.net/healthz
```

O hostname **não** é `SEU-APP.azurewebsites.net`. O Azure acrescenta um sufixo
único e a região, e o nome curto não existe no DNS — uma consulta a ele responde
`Non-existent domain`, o que parece app fora do ar e não é. O valor real está em
**Overview → Domínio padrão**, no formato:

```
SEU-APP-<sufixo>.brazilsouth-01.azurewebsites.net
```

## As cinco armadilhas

### 1. Sem `NODE_ENV=production` o app nunca sobe (503 permanente)

O `server.ts` tem:

```ts
if (process.env.NODE_ENV !== "production") await import("vite");
```

e `vite` é `--external` no bundle, ou seja, não está em `dist/`. O Azure não
define `NODE_ENV` por conta própria, então o import falha, o processo morre, e o
contêiner entra em loop de reinício. O sintoma é um 503 que não melhora e um log
de `Cannot find module 'vite'`. Foi o último bloqueio do deploy.

### 2. `SCM_DO_BUILD_DURING_DEPLOYMENT=true` quebra o deploy

Como o workflow publica apenas o conteúdo de `dist/` (sem `package.json`), o
Oryx tenta compilar um pacote que não tem nada para compilar e falha com
`Could not detect any platform in the source directory` e
`Couldn't detect a version for the platform 'nodejs'`. Deixe `false`: a
compilação acontece no CI.

### 3. O workflow que o portal gera não compila nada

O workflow do Deployment Center faz checkout, zipa o repositório cru e manda
para o Azure, contando com a compilação do lado do servidor. Com
`SCM_DO_BUILD_DURING_DEPLOYMENT=false` (que é o que você quer), nada é
compilado e o deploy publica fonte TypeScript que o Node não executa.
Substitua por um workflow que roda `npm ci` e `npm run build:docker` e sobe só
`dist/`.

### 4. A cota do F1 esgota e bloqueia até o deploy

O F1 dá 60 minutos de CPU por dia. Um contêiner em loop de falha consome isso em
pouco tempo e o app passa a responder `403 Site Disabled` — e o deploy também
falha, com `Site Disabled (CODE: 403)`, então você não consegue nem corrigir o
problema pelo caminho normal. A espera é até o reset diário.

Para saber se é cota, olhe **Status** na página **Overview** do app: ele mostra
`Cota excedida`. Não confie na página **Quotas** mostrando zero — aqueles
contadores reiniciam em horários próprios e dão um falso "já liberou".

### 5. O F1 é incompatível com este app

Esta é a armadilha que não aparece no deploy, e sim no meio da aula. O quadro
vive de conexões SSE abertas o tempo todo, e o plano gratuito tem dois
mecanismos que as matam:

**Sem Always On.** O campo existe, mas o portal recusa com *"O Always On requer
um Plano do Serviço de Aplicativo básico ou superior"*. Sem ele, o Azure
descarrega o processo após ~20 minutos sem requisições **de entrada**. O
heartbeat do SSE é do servidor para o cliente, então não conta: numa turma em
que ninguém pergunta por 20 minutos, o worker cai e derruba todas as conexões de
uma vez.

**Cota de CPU com parada do site.** A própria página de Cotas avisa: *"Se
qualquer cota for excedida, o site será interrompido até que essa cota seja
redefinida."* São duas janelas — 60 minutos por dia e, a pior, **3 minutos a
cada 5 minutos**. Exportar PDF e trinta alunos carregando o bundle ao mesmo
tempo são exatamente os picos que estouram isso.

O conserto é subir o plano para **B1 Básico** (~0,02 USD/h, coberto pelo crédito
do Azure for Students), que elimina a cota e libera o Always On. Lembre que o B1
cobra por hora **ininterruptamente**: fora do semestre, pare o app ou volte ao
F1 para não queimar crédito à toa.

## O que foi verificado em produção

Rodando na URL pública, com os ajustes acima:

- Gate de sala: 403 sem token na leitura, no POST e no SSE; código errado 403;
  código correto emite token.
- Fluxo completo pergunta → resposta → edição, com `previousAnswer`,
  `answeredBy` e acentuação preservados.
- SSE (`init`, `new_question`) e exportações XLSX/PDF com token do professor
  (401 sem token).
- Arquivamento (`DELETE /api/questions`) e recuperação com `?all=1`.
- **SQLite em `/home` funciona.** Isso era um risco real: `/home` no Azure é
  Azure Files (SMB), e o modo WAL do SQLite normalmente não funciona sobre SMB.
  Na prática funcionou — perguntas, respostas e a sessão do professor
  sobreviveram a um reinício pelo portal.

## Quando a conexão cai

Com o B1 e Always On o app não hiberna mais, mas queda de rede, reinício por
deploy e token de sala vencido continuam existindo. O cliente trata os dois
casos de forma diferente, e a distinção importa:

- **Queda passageira** (servidor reiniciou, Wi-Fi oscilou): o aluno vê
  *"Tentando reconectar..."* e o quadro volta sozinho, sem recarregar a página.
  A reconexão tem backoff até 30 s com jitter, para que trinta aparelhos que
  perderam o mesmo servidor no mesmo instante não voltem todos juntos.
- **Token recusado** (venceu pelo `QA_ROOM_TTL_HOURS`, ou o professor trocou o
  código): o aluno volta para a tela de código da aula.

Essa separação é necessária porque o `EventSource` do navegador **não** tenta de
novo quando a resposta é 403 — ele fecha de vez. Antes disso o quadro ficava
prometendo reconectar enquanto nada reconectava, e só um F5 resolvia.

---

# Outras nuvens

A Azure e o Fly.io têm passo a passo acima porque foram os dois usados de
verdade. O resto desta seção é o que vale para qualquer outra plataforma.

## O servidor reconhece a plataforma sozinho

Não é preciso configurar `QA_CLOUD` em nenhuma destas. O servidor procura um
marcador que a própria plataforma define e, ao achar, liga o modo nuvem:

| Plataforma | Marcador | Caminho que persiste |
| :--- | :--- | :--- |
| Azure App Service | `WEBSITE_SITE_NAME` | `/home/data` |
| Azure Container Apps | `CONTAINER_APP_NAME` | o volume que você montar |
| Google Cloud Run | `K_SERVICE` | o volume que você montar |
| Fly.io | `FLY_APP_NAME` | `/data` |
| Render | `RENDER` | o disco que você anexar |
| Railway | `RAILWAY_ENVIRONMENT` | o volume que você montar |
| Heroku | `DYNO` | **nenhum** |
| Kubernetes | `KUBERNETES_SERVICE_HOST` | o `PersistentVolumeClaim` |

Os mais específicos vêm primeiro de propósito: Container Apps e Cloud Run rodam
sobre Kubernetes, e o marcador genérico engoliria os dois.

Numa plataforma fora da lista, defina `QA_CLOUD=true` à mão. Sem isso o app sobe
em modo sala de aula e erra de um jeito silencioso: tenta servir o próprio
certificado autoassinado por trás do proxy, escorrega para outra porta se a
atribuída estiver ocupada — e aí o roteador não acha mais ninguém — e trata a
internet inteira como um IP só no limitador de taxa.

## O caminho genérico é o contêiner

O `Dockerfile` da raiz não tem nada de específico de plataforma. Em qualquer
serviço que rode um contêiner:

```bash
docker build -t qa-board .
```

O que a plataforma precisa saber:

- **Porta**: o app escuta em `PORT` (8080 na imagem). Praticamente toda
  plataforma injeta `PORT`; deixe o app obedecer em vez de fixar outro valor.
- **Health check**: `GET /healthz`. Ele não toca no banco de propósito — um
  disco lento viraria loop de reinício.
- **Volume**: monte um disco e aponte `QA_DATA_DIR` para ele. Sem isso o SQLite
  grava dentro do contêiner e **cada deploy apaga as perguntas da turma**, junto
  com a senha do professor gerada na primeira execução. O servidor avisa disso
  no arranque, nomeando o caminho certo quando a plataforma tem um só.
- **Desligamento**: o app trata `SIGTERM` — fecha as respostas SSE, que nunca
  terminam sozinhas, e fecha o banco antes do kill.
- **Segredos**: `TEACHER_PASSWORDS` e `QA_ROOM_CODE` como segredo da plataforma,
  nunca no repositório.

`render.yaml` na raiz é um exemplo completo disso para a Render: imagem do mesmo
`Dockerfile`, disco de 1 GB em `/data`, `healthCheckPath`, e os dois segredos
marcados com `sync: false` para a plataforma perguntar em vez de lê-los do
arquivo.

## O limite que vale em toda nuvem

**Uma instância só.** A lista de clientes SSE vive na memória do processo. Com
duas instâncias, metade da turma não veria as perguntas da outra metade. Antes
de ligar autoscaling em qualquer plataforma, fixe o número de instâncias em 1.
Escalar de verdade exigiria pub/sub (Redis), que não está implementado.

Isso vale também para as salas múltiplas da v1.2.2: cada sala tem sua própria
lista de ouvintes, mas todas vivem no mesmo processo.
