import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { readPaperLink } from "../shared/paper-links.js";
import { displayMarkdown } from "../shared/response-selections.js";

export default function MarkdownContent({
  children,
  className = "",
  compact = false,
  onPaperLink,
  flashLinks = false,
}) {
  return (
    <div className={`markdown-content ${className}${compact ? " compact" : ""}`}>
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          a: ({ node: _node, children, href, ...props }) => {
            if (compact) return <span>{children}</span>;
            const link = onPaperLink && href && readPaperLink(href, window.location.origin);
            if (!link) {
              return (
                <a {...props} href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              );
            }
            return (
              <a
                {...props}
                href={href}
                onClick={(event) => {
                  if (
                    event.button !== 0 || event.metaKey || event.ctrlKey ||
                    event.shiftKey || event.altKey || event.defaultPrevented
                  ) return;
                  event.preventDefault();
                  onPaperLink(link.paperId, flashLinks
                    ? { ...link.position, flashLabel: event.currentTarget.textContent.trim() }
                    : link.position);
                }}
              >
                {children}
              </a>
            );
          },
          img: ({ src, alt }) => !compact && src?.startsWith("data:image/")
            ? <img src={src} alt={alt} />
            : <span>{alt || "Image"}</span>,
        }}
      >
        {displayMarkdown(children || "")}
      </Markdown>
    </div>
  );
}
