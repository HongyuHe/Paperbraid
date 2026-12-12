import React from "react";
import { ArrowUpRight, FolderPlus, Pencil, Quote, Trash2 } from "lucide-react";

export default function PaperCollection({
  papers,
  folders,
  view,
  sort,
  onOpen,
  onDelete,
  onRename,
  onCite,
  onManageFolders,
  selected = [],
  onSelect,
}) {
  const [sortField] = sort.split(":");
  const dateLabel = { addedAt: "Added", publicationDate: "Published" }[sortField];
  return (
    <div
      className={view === "list" ? "paper-list" : "paper-grid"}
      aria-label="Papers"
    >
      {papers.map((paper) => {
        const tags = folders
          .filter((folder) => folder.paperIds.includes(paper.id))
          .map((folder) => (
            <span className="paper-folder-label" key={folder.id} title={folder.name}>
              {folder.name}
            </span>
          ));
        const date = dateLabel && paper[sortField]?.slice(0, 10);
        const dateCaption = date && (
          <span>{dateLabel} <time dateTime={date}>{date}</time></span>
        );
        const selection = <label className="paper-selection"><input type="checkbox" aria-label={`Select ${paper.title}`} checked={selected.includes(paper.id)} onChange={() => onSelect(paper.id)} /></label>;
        const actions = (
          <div className="paper-entry-actions">
            <button
              className="icon-button"
              aria-label={`Manage folders for ${paper.title}`}
              aria-haspopup="dialog"
              title="Manage folders"
              onClick={() => onManageFolders([paper.id])}
            >
              <FolderPlus size={16} />
            </button>
            <button
              className="icon-button"
              aria-label={`Export BibTeX for ${paper.title}`}
              title="Export BibTeX"
              onClick={() => onCite(paper)}
            >
              <Quote size={15} />
            </button>
            <button
              className="icon-button rename-paper"
              aria-label={`Rename ${paper.title}`}
              title="Rename paper"
              onClick={() => onRename(paper)}
            >
              <Pencil size={15} />
            </button>
            <button
              className="icon-button danger delete-paper"
              aria-label={`Delete ${paper.title}`}
              title="Delete paper"
              onClick={() => onDelete(paper)}
            >
              <Trash2 size={16} />
            </button>
          </div>
        );
        if (view === "list")
          return (
            <div className="paper-list-item" key={paper.id}>
              {selection}
              <button className="paper-row" onClick={() => onOpen(paper.id)}>
                <span className="paper-row-main">
                  <strong>{paper.title}</strong>
                  <span className="paper-row-folders">
                    <span>PDF</span>
                    {dateCaption}
                    {tags}
                  </span>
                </span>
                <span className="paper-row-pages">{paper.pageCount} pages</span>
                <ArrowUpRight size={17} aria-hidden="true" />
              </button>
              {actions}
            </div>
          );
        return (
          <div className="paper-card-item" key={paper.id}>
            {selection}
            <button className="paper-card" onClick={() => onOpen(paper.id)}>
              <h3>{paper.title}</h3>
              <p>
                <span>{paper.pageCount} pages</span>
                <span>PDF</span>
                {dateCaption}
              </p>
              <div className="paper-card-folders">{tags}</div>
              <div className="paper-card-footer">
                <span>Continue reading</span>
                <ArrowUpRight size={15} />
              </div>
            </button>
            {actions}
          </div>
        );
      })}
    </div>
  );
}
