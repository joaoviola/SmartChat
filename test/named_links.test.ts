// Links nomeados: {{LINK:nome}} nas automações e nas respostas da IA, sem tirar o {{SKOOL_LINK}} de cena.
import { beforeEach, describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { fillLink } from "../src/manychat";
import { linkMap, mapFor, namedLinks, namesIn, saveNamedLinks } from "../src/named_links";

let DB: D1Database;
beforeEach(async () => {
  DB = makeD1();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`).run();
});

describe("links nomeados", () => {
  it("saves, reads back and drops anything that isn't a real https link", async () => {
    await saveNamedLinks(DB, [
      { name: "  Catálogo  ", url: "https://exemplo.com/catalogo" },
      { name: "vazio", url: "nao-e-url" },
      { name: "", url: "https://exemplo.com/x" },
      { name: "inseguro", url: "http://exemplo.com/http" },
    ]);
    expect(await namedLinks(DB)).toEqual([{ name: "Catálogo", url: "https://exemplo.com/catalogo" }]);
  });

  it("keeps the first of two links with the same name, ignoring case and spacing", async () => {
    await saveNamedLinks(DB, [
      { name: "catalogo", url: "https://exemplo.com/um" },
      { name: "  CATALOGO ", url: "https://exemplo.com/dois" },
    ]);
    expect(await namedLinks(DB)).toHaveLength(1);
    expect((await namedLinks(DB))[0].url).toBe("https://exemplo.com/um");
  });

  it("fills {{LINK:nome}} and leaves {{SKOOL_LINK}} working as before", async () => {
    await saveNamedLinks(DB, [
      { name: "catalogo", url: "https://exemplo.com/catalogo" },
      { name: "agenda", url: "https://exemplo.com/agenda" },
    ]);
    const named = await mapFor(DB);
    const out = fillLink(["pega aqui {{LINK:catalogo}}", "ou marca em {{LINK: Agenda }}", "e o principal {{SKOOL_LINK}}"], "https://principal.com", named);
    expect(out).toEqual(["pega aqui https://exemplo.com/catalogo", "ou marca em https://exemplo.com/agenda", "e o principal https://principal.com"]);
  });

  it("leaves an unknown name in place instead of sending a message with a hole in it", () => {
    const out = fillLink(["veja {{LINK:nao-existe}}"], "https://principal.com", linkMap([{ name: "catalogo", url: "https://exemplo.com/c" }]));
    expect(out).toEqual(["veja {{LINK:nao-existe}}"]);
  });

  it("still fills {{SKOOL_LINK}} when no named link exists at all", () => {
    expect(fillLink(["entra em {{SKOOL_LINK}}"], "https://principal.com")).toEqual(["entra em https://principal.com"]);
  });

  it("lists the names a text asks for, so the editor can warn about a typo", () => {
    expect(namesIn("{{LINK:catalogo}} e {{LINK: Agenda  Online }}")).toEqual(["catalogo", "Agenda Online"]);
  });

  it("survives a corrupted setting instead of throwing mid-send", async () => {
    await DB.prepare(`INSERT INTO settings (key, value) VALUES ('named_links', '{nao e json')`).run();
    expect(await namedLinks(DB)).toEqual([]);
  });
});
