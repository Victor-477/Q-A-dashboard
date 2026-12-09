# Rodando na nuvem (Fly.io)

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
