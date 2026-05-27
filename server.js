require("dotenv").config();
const express = require("express");
const cors = require("cors");
const axios = require("axios");
const { v4: uuidv4 } = require("uuid");
const sqlite3 = require("sqlite3").verbose();

const app = express();
app.use(cors());
app.use(express.json());

const db = new sqlite3.Database("./banco_agente.db", (err) => {
  if (err) console.error("Erro ao criar o banco:", err.message);
  console.log("🌱 Banco SQLite criado e rodando direto no VS Code!");
});

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS historico (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sessionId TEXT,
    message TEXT,
    role TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
});

const sessions = {};

const tools = {
  getTime: () => new Date().toLocaleString("pt-BR"),
  calculate: (expression) => {
    try {
      return eval(expression).toString();
    } catch {
      return "Erro ao calcular";
    }
  },
};

const SYSTEM_PROMPT = `
Você é um assistente de IA inteligente e conversacional.
Responda perguntas normalmente em português.

Você possui duas ferramentas, use-as APENAS quando o usuário pedir explicitamente:

1. Se o usuário pedir para calcular algo → use: TOOL: calculate | expressão
   Exemplo: "quanto é 2+2?" → TOOL: calculate | 2+2

2. Se o usuário pedir o horário ou data atual → use: TOOL: getTime |
   Exemplo: "que horas são?" → TOOL: getTime |

Para qualquer outra pergunta, responda normalmente SEM usar ferramentas.
Nunca use TOOL: para perguntas sobre conhecimento geral.
`;

app.post("/chat", async (req, res) => {
  const { message, sessionId } = req.body;

  if (!message || message.trim() === "") {
    return res.status(400).json({ error: "Mensagem é obrigatória" });
  }

  const id = sessionId || uuidv4();

  if (!sessions[id]) {
    sessions[id] = [{ role: "system", content: SYSTEM_PROMPT }];
  }

  sessions[id].push({ role: "user", content: message });

  db.run(
    "INSERT INTO historico (sessionId, role, message) VALUES (?, ?, ?)",
    [id, "user", message],
    (err) => { if (err) console.error("Erro ao salvar:", err.message); }
  );

  try {
    const response = await axios.post(
      "https://api.groq.com/openai/v1/chat/completions",
      { model: "llama-3.1-8b-instant", messages: sessions[id] },
      {
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
      }
    );

    let reply = response.data.choices[0].message.content;

    if (reply.startsWith("TOOL:")) {
      const [, rest] = reply.split("TOOL:");
      const [toolName, arg] = rest.split("|").map((s) => s.trim());

      if (tools[toolName]) {
        const result = tools[toolName](arg);
        sessions[id].push({
          role: "assistant",
          content: `Resultado da tool ${toolName}: ${result}`,
        });
        reply = `🛠️ Resultado: ${result}`;
      } else {
        reply = "Tool não encontrada";
      }
    } else {
      sessions[id].push({ role: "assistant", content: reply });
    }

    db.run(
      "INSERT INTO historico (sessionId, role, message) VALUES (?, ?, ?)",
      [id, "assistant", reply],
      (err) => { if (err) console.error("Erro ao salvar:", err.message); }
    );

    return res.status(200).json({ reply, sessionId: id });

  } catch (err) {
    console.error(err.response?.data || err.message);
    return res.status(500).json({ error: "Erro no agente" });
  }
});

app.post("/reset", (req, res) => {
  const { sessionId } = req.body;
  if (sessionId && sessions[sessionId]) {
    delete sessions[sessionId];
  }
  res.json({ mensagem: "Sessão reiniciada" });
});

app.get("/", (req, res) => {
  res.json({ mensagem: "Agente de IA rodando com sucesso" });
});

const PORT = process.env.PORT || 3001;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🤖 Agente rodando em http://localhost:${PORT}`);
  });
}

module.exports = { app, tools, sessions };