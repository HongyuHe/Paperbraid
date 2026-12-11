import React from "react";
import { ArrowUpRight, FileText, Pencil, Quote, Trash2 } from "lucide-react";

export default function PaperCollection({
  papers,
  groups,
  view,
  onOpen,
  onDelete,
  onRename,
  onCite,
  selected = [],
  onSelect,
}) {
  return (
    <div
      className={view === "list" ? "paper-list" : "paper-grid"}
      aria-label="Papers"
    >
      {papers.map((paper) => {
        const memberships = groups.filter((group) =>
          group.paperIds.includes(paper.id),
        );
        const selection = <label className="paper-selection"><input type="checkbox" aria-label={`Select ${paper.title}`} checked={selected.includes(paper.id)} onChange={() => onSelect(paper.id)} /></label>;
        const citeButton = <button className="icon-button" aria-label={`Export BibTeX for ${paper.title}`} title="Export BibTeX" onClick={() => onCite(paper)}><Quote size={15} /></button>;
        const deleteButton = (
          <button
            className="icon-button danger delete-paper"
            aria-label={`Delete ${paper.title}`}
            title="Delete paper"
            onClick={() => onDelete(paper)}
          >
            <Trash2 size={16} />
          </button>
        );
        const renameButton = (
          <button
            className="icon-button rename-paper"
            aria-label={`Rename ${paper.title}`}
            title="Rename paper"
            onClick={() => onRename(paper)}
          >
            <Pencil size={15} />
          </button>
        );
        if (view === "list")
          return (
            <div className="paper-list-item" key={paper.id}>
              {selection}
              <button className="paper-row" onClick={() => onOpen(paper.id)}>
                <FileText size={22} strokeWidth={1.4} />
                <span className="paper-row-main">
                  <strong>{paper.title}</strong>
                  <span className="paper-row-groups">
                    <span>PDF</span>
                    {memberships.map((group) => (
                      <span className="paper-group-label" key={group.id}>
                        {group.name}
                      </span>
                    ))}
                  </span>
                </span>
                <span className="paper-row-pages">{paper.pageCount} pages</span>
                <ArrowUpRight size={17} aria-hidden="true" />
              </button>
              <div className="paper-entry-actions">{citeButton}{renameButton}{deleteButton}</div>
            </div>
          );
        return (
          <div className="paper-card-item" key={paper.id}>
            {selection}
            <button className="paper-card" onClick={() => onOpen(paper.id)}>
              <span className="paper-card-icon">
                <FileText size={22} strokeWidth={1.4} />
              </span>
              <h3>{paper.title}</h3>
              <p>
                {paper.pageCount} pages <span>·</span> PDF
              </p>
              <div className="paper-card-groups">
                {memberships.map((group) => (
                  <span key={group.id}>{group.name}</span>
                ))}
              </div>
              <div className="paper-card-footer">
                <span>Continue reading</span>
                <ArrowUpRight size={15} />
              </div>
            </button>
            <div className="paper-entry-actions">{citeButton}{renameButton}{deleteButton}</div>
          </div>
        );
      })}
    </div>
  );
}
