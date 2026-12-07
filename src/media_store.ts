// As imagens que as automações enviam. Duas origens, o mesmo resultado: um endereço https público.
//
// 1. Upload: o arquivo vai para o R2 (binding MEDIA) e é servido em /m/<chave>.
// 2. URL colada: fica como está, só validada.
//
// Por que precisa ser público: a Send API do Instagram não recebe bytes. Você manda uma URL e a Meta busca a imagem
// nos servidores dela. Então uma imagem de automação é, por definição, acessível a quem tiver o endereço — é por
// isso que a chave inclui um sufixo aleatório, para o endereço não ser adivinhável a partir do nome do arquivo.
//
// Sem R2 ligado na conta o binding não existe (setup.mjs). Tudo aqui trata MEDIA como opcional: o upload avisa que
// não dá, e colar a URL continua funcionando.

export const MEDIA_MAX_BYTES = 5 * 1024 * 1024; // 5 MB, o que o dono pediu e o que a Meta aceita com folga
export const MEDIA_TYPES = /^image\/(png|jpeg|webp|gif)$/i;
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export const isHttps = (url: string) => /^https:\/\/\S+$/i.test(url.trim());

// O que o editor e os fluxos guardam é sempre uma URL. Esta diz se ela é nossa (R2) ou de fora.
export const isOwnMedia = (url: string) => /\/m\/[A-Za-z0-9_-]+\.[a-z]+$/.test(url);

export type UploadResult = { ok: true; url: string } | { ok: false; why: string };

function key(type: string): string {
  const rand = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  return `${Date.now().toString(36)}${rand}.${EXT[type.toLowerCase()] ?? "bin"}`;
}

export async function putImage(bucket: R2Bucket | undefined, file: File, origin: string): Promise<UploadResult> {
  if (!bucket) return { ok: false, why: "O R2 não está ligado nesta conta, então não dá para enviar arquivo. Cole o endereço de uma imagem hospedada, ou ligue o R2 em dash.cloudflare.com e rode `npm run setup`." };
  if (!file.size) return { ok: false, why: "Nenhum arquivo escolhido." };
  if (!MEDIA_TYPES.test(file.type)) return { ok: false, why: "Formato não aceito. Use PNG, JPEG, WebP ou GIF." };
  if (file.size > MEDIA_MAX_BYTES) return { ok: false, why: `A imagem tem ${(file.size / 1024 / 1024).toFixed(1)} MB e o limite é 5 MB.` };
  const k = key(file.type);
  await bucket.put(k, await file.arrayBuffer(), { httpMetadata: { contentType: file.type.toLowerCase(), cacheControl: "public, max-age=31536000, immutable" } });
  return { ok: true, url: `${origin.replace(/\/+$/, "")}/m/${k}` };
}

// GET /m/<chave>: quem busca é a Meta, para entregar a imagem na DM. Sem sessão, de propósito.
export async function serveImage(bucket: R2Bucket | undefined, k: string): Promise<Response> {
  if (!bucket || !/^[A-Za-z0-9_-]+\.[a-z]+$/.test(k)) return new Response("not found", { status: 404 });
  const obj = await bucket.get(k);
  if (!obj) return new Response("not found", { status: 404 });
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": String(obj.size),
    },
  });
}

// Apagar some com a imagem de verdade. Só vale para o que é nosso: URL de fora não é nossa para apagar.
export async function dropImage(bucket: R2Bucket | undefined, url: string): Promise<void> {
  if (!bucket || !isOwnMedia(url)) return;
  await bucket.delete(url.slice(url.lastIndexOf("/m/") + 3));
}
