-- Tentativas de entrada por endereço de rede. Em D1, e não em memória, porque cada requisição do Worker pode
-- cair num isolado diferente: um contador em memória seria zerado a cada vez e não limitaria nada.
CREATE TABLE IF NOT EXISTS login_tries (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  first_at INTEGER NOT NULL,
  until INTEGER
);

CREATE INDEX IF NOT EXISTS login_tries_janela ON login_tries (first_at);
