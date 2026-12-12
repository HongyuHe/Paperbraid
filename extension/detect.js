export function collectPage() {
  return {
    title: document.title,
    url: location.href,
    contentType: document.contentType,
    meta: [...document.querySelectorAll("meta[name], meta[property]")].slice(0, 1000).map((node) => ({
      name: (node.getAttribute("name") || node.getAttribute("property") || "").toLowerCase(),
      content: (node.getAttribute("content") || "").slice(0, 3000),
    })),
    links: [...document.querySelectorAll("a[href], link[type='application/pdf'], embed[type='application/pdf'][src], object[type='application/pdf'][data]")].slice(0, 1500).map((node) => ({
      href: node.href || node.src || node.data, text: node.textContent.trim().slice(0, 100), type: node.getAttribute("type"),
    })),
  };
}

export function safeWebUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    url.hash = "";
    return url.href;
  } catch { return ""; }
}

export function figshareArticle(value) {
  const url = safeWebUrl(value);
  if (!url) return null;
  const source = new URL(url);
  if (source.protocol !== "https:" || source.port ||
      !/^(?:kilthub\.cmu\.edu|(?:[a-z0-9-]+\.)*figshare\.com)$/.test(source.hostname))
    return null;
  const match = source.pathname.match(/^\/articles\/(?:[^/]+\/[^/]+\/)?([1-9]\d{0,14})(?:\/([1-9]\d{0,8}))?\/?$/);
  if (!match) return null;
  return { url, id: match[1], version: match[2], fileId: source.searchParams.get("file") };
}

export function detectPaper(tabUrl, page = {}) {
  const sourceUrl = safeWebUrl(tabUrl);
  if (!sourceUrl) throw new Error("Open an academic page or PDF in an HTTP or HTTPS tab.");
  const source = new URL(sourceUrl);
  const meta = page.meta || [];
  const values = (...keys) => meta.filter((m) => keys.includes(m.name)).map((m) => m.content.trim()).filter(Boolean);
  const first = (...keys) => values(...keys)[0] || "";
  const arxiv = /(^|\.)arxiv\.org$/.test(source.hostname) && source.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?$/)?.[1];
  const doiPath = /(^|\.)acm\.org$/.test(source.hostname) && source.pathname.match(/^\/doi\/(?:abs\/|full\/|pdf\/|epdf\/)?(10\.[^?#]+)/)?.[1];
  const primary = [
    first("citation_pdf_url", "eprints.document_url"),
    page.contentType === "application/pdf" || /\.pdf$/i.test(source.pathname) ? sourceUrl : "",
    arxiv ? `https://arxiv.org/pdf/${arxiv}` : "",
    doiPath ? `https://dl.acm.org/doi/pdf/${doiPath}` : "",
  ].filter(Boolean).map((url) => safeWebUrl(url, sourceUrl)).filter(Boolean);
  const links = (page.links || []).filter((link) =>
    link.href && (link.type === "application/pdf" || /\.pdf(?:[?#]|$)/i.test(link.href) || /^(?:download\s+)?pdf$/i.test(link.text))
  );
  const candidates = [...new Set([...primary, ...links.map((link) => safeWebUrl(link.href, sourceUrl)).filter(Boolean)])];
  const authors = [...new Set(values("citation_author", "dc.creator", "dc.creator.personalname"))].map((name) => {
    if (name.includes(",")) { const [family, ...given] = name.split(","); return { family: family.trim(), given: given.join(",").trim(), literal: "" }; }
    const parts = name.split(/\s+/);
    let family = parts.pop();
    while (parts.length > 1 && /^(?:van|von|de|der|den|da|del|di|la|le)$/i.test(parts.at(-1))) family = `${parts.pop()} ${family}`;
    return { family, given: parts.join(" "), literal: "" };
  });
  const journal = first("citation_journal_title");
  const booktitle = first("citation_conference_title");
  const firstPage = first("citation_firstpage");
  const lastPage = first("citation_lastpage");
  const title = first("citation_title", "dc.title", "og:title");
  const publicationDate = first("citation_publication_date", "citation_date", "dc.date", "citation_online_date");
  return {
    sourceUrl,
    pdfUrl: primary[0] || (candidates.length === 1 ? candidates[0] : ""),
    candidates,
    bibliography: {
      title: title || page.title || decodeURIComponent(source.pathname.split("/").at(-1)) || "Untitled paper",
      titleSource: title ? "metadata" : "fallback",
      authors,
      year: publicationDate.match(/\b\d{4}\b/)?.[0] || "",
      ...(publicationDate ? { publicationDate } : {}),
      type: journal ? "article" : booktitle ? "inproceedings" : "misc",
      typeSource: journal || booktitle || arxiv || first("citation_arxiv_id") ? "metadata" : "fallback",
      journal, booktitle, volume: first("citation_volume"), number: first("citation_issue"),
      pages: firstPage && lastPage ? `${firstPage}--${lastPage}` : firstPage,
      publisher: first("citation_publisher"),
      doi: first("citation_doi", "dc.identifier.doi").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") || (doiPath ? decodeURIComponent(doiPath) : ""),
      url: sourceUrl,
      eprint: arxiv || first("citation_arxiv_id"),
    },
  };
}

export function serverUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new Error("Use a local Paperbraid address, such as http://127.0.0.1:4317.");
  return url.origin;
}
