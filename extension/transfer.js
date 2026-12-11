export async function fetchPdf(url, { fetcher = fetch, maxBytes = 100 * 1024 * 1024, signal = AbortSignal.timeout(120000) } = {}) {
  const response = await fetcher(url, { credentials: "include", signal });
  if (!response.ok) throw new Error(`The PDF site returned HTTP ${response.status}. Open the PDF in Chrome, sign in if needed, and try again.`);
  if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("The PDF is larger than 100 MiB.");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw new Error("The PDF is larger than 100 MiB.");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const pdf = new Blob(chunks, { type: "application/pdf" });
  if (!(await pdf.slice(0, 1024).text()).includes("%PDF-"))
    throw new Error("The site returned a web page instead of a PDF. Open an accessible PDF or sign in, then try again.");
  return pdf;
}
