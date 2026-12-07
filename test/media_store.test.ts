// Upload e entrega das imagens das automações. O R2 é dublado por um Map: o que importa testar é a validação
// (5 MB, tipo), o endereço gerado e o que acontece quando o R2 não está ligado na conta.
import { beforeEach, describe, expect, it } from "vitest";
import { dropImage, isOwnMedia, MEDIA_MAX_BYTES, putImage, serveImage } from "../src/media_store";

type Stored = { body: ArrayBuffer; httpMetadata?: { contentType?: string } };
let store: Map<string, Stored>;
let bucket: R2Bucket;

beforeEach(() => {
  store = new Map();
  bucket = {
    put: async (k: string, body: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) => {
      store.set(k, { body, httpMetadata: opts?.httpMetadata });
      return null;
    },
    get: async (k: string) => {
      const hit = store.get(k);
      return hit ? { body: hit.body, size: hit.body.byteLength, httpMetadata: hit.httpMetadata } : null;
    },
    delete: async (k: string) => void store.delete(k),
  } as unknown as R2Bucket;
});

const file = (bytes: number, type = "image/png") => new File([new Uint8Array(bytes)], "x", { type });

describe("imagens das automações", () => {
  it("stores an upload and hands back a public /m/ address", async () => {
    const r = await putImage(bucket, file(1024), "https://fewchat.example.workers.dev");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.url).toMatch(/^https:\/\/fewchat\.example\.workers\.dev\/m\/[A-Za-z0-9_-]+\.png$/);
    expect(isOwnMedia(r.url)).toBe(true);
    expect(store.size).toBe(1);
  });

  it("refuses anything over 5 MB, and says the real size", async () => {
    const r = await putImage(bucket, file(MEDIA_MAX_BYTES + 1), "https://x.dev");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.why).toContain("5 MB");
    expect(store.size).toBe(0);
  });

  it("refuses a type Instagram can't show", async () => {
    const r = await putImage(bucket, file(10, "application/pdf"), "https://x.dev");
    expect(r.ok).toBe(false);
    expect(store.size).toBe(0);
  });

  it("explains itself instead of throwing when R2 isn't on", async () => {
    const r = await putImage(undefined, file(10), "https://x.dev");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.why).toContain("R2");
    expect(r.why).toContain("Cole o endereço"); // aponta a alternativa que funciona sem R2
  });

  it("serves a stored image with its own content type, and 404s anything else", async () => {
    const r = await putImage(bucket, file(64, "image/webp"), "https://x.dev");
    if (!r.ok) throw new Error("upload falhou");
    const k = r.url.slice(r.url.lastIndexOf("/m/") + 3);

    const res = await serveImage(bucket, k);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");

    expect((await serveImage(bucket, "nao-existe.png")).status).toBe(404);
    expect((await serveImage(bucket, "../escapa")).status).toBe(404); // chave fora do formato nunca chega ao R2
    expect((await serveImage(undefined, k)).status).toBe(404);
  });

  it("deletes only its own images, never a pasted URL", async () => {
    const r = await putImage(bucket, file(32), "https://x.dev");
    if (!r.ok) throw new Error("upload falhou");
    await dropImage(bucket, "https://site-de-outra-pessoa.com/foto.png");
    expect(store.size).toBe(1);
    await dropImage(bucket, r.url);
    expect(store.size).toBe(0);
  });
});
