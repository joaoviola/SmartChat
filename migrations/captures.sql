-- Captura de contato: o que a pessoa respondeu no nó "Pedir contato" de uma automação.
-- Guarda o andamento (em que pergunta está) e o resultado, para o CSV e para o webhook.
CREATE TABLE IF NOT EXISTS captures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id TEXT NOT NULL,
  trigger_id INTEGER NOT NULL,
  node_id TEXT NOT NULL,
  -- name | phone | email = esperando essa resposta; done = terminou
  step TEXT NOT NULL DEFAULT 'name',
  name TEXT,
  phone TEXT,            -- E.164, ex.: +244923000000
  email TEXT,
  username TEXT,         -- o @ do Instagram no momento da captura
  automation TEXT,       -- nome da automação, para nomear o CSV
  tries INTEGER NOT NULL DEFAULT 0,
  asked_at INTEGER,      -- quando a última pergunta saiu: fora da janela de 24h a captura expira
  created_at INTEGER NOT NULL,
  done_at INTEGER,
  sent_at INTEGER,       -- quando o webhook confirmou a entrega
  send_error TEXT
);

-- Uma captura aberta por pessoa: a resposta que chega pertence à pergunta que está de pé.
CREATE UNIQUE INDEX IF NOT EXISTS captures_open ON captures (subscriber_id) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS captures_trigger ON captures (trigger_id, done_at);
-- A fila do webhook lê por aqui: terminadas que ainda não foram entregues.
CREATE INDEX IF NOT EXISTS captures_pending ON captures (done_at, sent_at);
