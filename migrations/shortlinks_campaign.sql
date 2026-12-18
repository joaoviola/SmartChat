-- Campanha: agrupa os links de um mesmo lançamento, como a pasta agrupa por cliente ou produto.
ALTER TABLE short_links ADD COLUMN campaign TEXT;
CREATE INDEX IF NOT EXISTS short_links_campanha ON short_links (campaign);
CREATE INDEX IF NOT EXISTS short_links_pasta ON short_links (folder);
