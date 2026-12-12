import { figshareArticle } from "../extension/detect.js";
import { AppError } from "./schema.js";

const api = "https://api.figshare.com/v2";
const downloadUrl = (id) => `${api}/file/download/${id}`;
const clean = (value) => typeof value === "string" ? value.trim().slice(0, 3000) : "";

async function readBody(response, limit, message) {
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new AppError(message, 502);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new AppError(message, 502);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function fileHost(url) {
  return url.protocol === "https:" && !url.port && !url.username && !url.password &&
    (url.hostname === "ndownloader.figshare.com" ||
      /^(?:figshare-[a-z0-9-]+\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname));
}

async function fetchFile(pdfUrl, fetcher, limit) {
  const signal = AbortSignal.timeout(90000);
  let url = new URL(pdfUrl);
  for (let hop = 0; hop < 5; hop++) {
    const response = await fetcher(url.href, { redirect: "manual", signal });
    if (response.ok) return readBody(response, limit, "The PDF is larger than 100 MiB or could not be read.");
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(response.status) || !location)
      throw new AppError(`Figshare could not provide the PDF (HTTP ${response.status}).`, 502);
    url = new URL(location, url);
    if (!fileHost(url)) throw new AppError("Figshare redirected to an unsupported download host.", 502);
  }
  throw new AppError("Figshare returned too many download redirects.", 502);
}

export async function fetchFigsharePaper(sourceUrl, chosenUrl, limit, fetcher = fetch) {
  const source = figshareArticle(sourceUrl);
  if (!source) throw new AppError("Open a public Figshare or KiltHub paper.");
  try {
    const version = source.version ? `/versions/${source.version}` : "";
    const response = await fetcher(`${api}/articles/${source.id}${version}`, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(`Figshare could not load this paper (HTTP ${response.status}).`, 502);
    }
    const record = JSON.parse(await readBody(response, 2 * 1024 * 1024, "The Figshare record could not be read."));
    if (String(record?.id) !== source.id || !Array.isArray(record.files))
      throw new AppError("Figshare returned an invalid paper record.", 502);

    const files = record.files.filter((file) =>
      Number.isSafeInteger(file?.id) && file.id > 0 && !file.is_link_only &&
      (source.fileId === null || String(file.id) === source.fileId) &&
      (file.mimetype === "application/pdf" || /\.pdf$/i.test(clean(file.name))),
    );
    const candidateNames = Object.fromEntries(files.map((file) => [downloadUrl(file.id), clean(file.name)]));
    const candidates = Object.keys(candidateNames);
    if (chosenUrl && !candidates.includes(chosenUrl))
      throw new AppError("The PDF link changed. Click Paperbraid again.");
    if (!candidates.length) return {
      state: "none",
      message: source.fileId === null ? "This Figshare record has no downloadable PDF." : "The selected Figshare file is not a downloadable PDF.",
    };
    if (!chosenUrl && candidates.length > 1) return { state: "choose", candidates, candidateNames };

    const pdfUrl = chosenUrl || candidates[0];
    const publicationDate = clean(record.published_date);
    const title = clean(record.title);
    const authors = (Array.isArray(record.authors) ? record.authors.slice(0, 500) : [])
      .map((author) => {
        const given = clean(author?.first_name);
        const family = clean(author?.last_name);
        return family ? { given, family } : { literal: clean(author?.full_name) || given };
      })
      .filter((author) => author.family || author.literal);
    return {
      bytes: await fetchFile(pdfUrl, fetcher, limit),
      pdfUrl,
      bibliography: {
        title,
        titleSource: title ? "metadata" : "fallback",
        authors,
        publicationDate,
        year: publicationDate.match(/^\d{4}\b/)?.[0] || "",
        doi: clean(record.doi),
        url: source.url,
      },
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("Figshare did not return a readable record or file. Try again.", 502);
  }
}
