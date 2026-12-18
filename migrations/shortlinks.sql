-- O encurtador de links: códigos do dono, no domínio dele, com o clique registrado.
-- Separado de `links`/`clicks`, que são os links gerados por pessoa para saber quem clicou numa DM.
CREATE TABLE IF NOT EXISTS short_links (
  code TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT,
  folder TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  archived_at INTEGER
);

CREATE TABLE IF NOT EXISTS short_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  at INTEGER NOT NULL,
  country TEXT,
  city TEXT,
  referer TEXT,
  device TEXT,
  browser TEXT,
  os TEXT
);

CREATE INDEX IF NOT EXISTS short_clicks_code ON short_clicks (code, at);
CREATE INDEX IF NOT EXISTS short_links_novos ON short_links (created_at);
