# Reading and annotations

## Mark a passage or a figure

Select text when you want a quotable sentence, or draw a box around a figure, equation, or scanned page so the agent sees the exact image you're looking at.

1. Open a PDF from the library. Use **Text** (`V`) to highlight text or **Region** (`R`) to draw a box (you can add a quick description of what's inside).
2. Pick a color next to your selection. Hit **Save highlight** to save it as-is, **Save note** to jot down a note, or **Ask agent** to send a question using your selected agent mode.
3. Click the highlight on the page or in the sidebar to reopen it anytime. Paperbraid saves the page, zoom-proof coordinates, and either the selected text or a PNG crop.

Your selection stays highlighted while you type. Copy it with the toolbar button or `Cmd/Ctrl+C` (Paperbraid automatically rejoins words split across PDF line breaks when it can). Click outside or press `Esc` to dismiss the palette, exit Region mode, or clear an unsaved selection.

## Discuss several pieces together

Want to ask how a figure relates to a claim three pages later? Mark both before saving—they'll land in one draft, each linked back to its own page, and you can drop any piece you don't need.

Already saved them separately? Open one highlight and click **Add selection**, or hit **Combine annotations** in the list to merge existing highlights into a new thread. Earlier threads keep the original context their answers were based on.

Notes and follow-ups support Markdown and math (use the toolbar for links, formatting, code, lists, and equations):

~~~markdown
1. Which paths does the model admit?
2. Does the bound $d(v) < n$ hold for each path?

$$
d(v) = 1 + d(w)
$$
~~~

Hit **Preview** to see rendered text and math. `Enter` continues a list (press it on an empty item to exit), `Shift+Enter` adds a line break, `Cmd/Ctrl+B/I/K` formats selected text, and `Cmd/Ctrl+Enter` submits your question.

## Follow a discussion

Click a paper link in an agent's answer to jump to the source. Paperbraid briefly highlights the referenced heading, passage, figure, table, or equation. If the link identifies only a page, the page edge lights up. These highlights disappear without adding an annotation.

Click any highlight to pick up its thread. To try a different opening question, edit the original note and hit **Save & restart**—older answers stay tucked away in the history selector. Click **Delete question** to remove a single turn; any late answer arriving after a deletion or cancellation gets ignored.

Highlight part of an agent's reply to bring up its quick menu:

- **Reply to selection** asks a follow-up about that exact line right away.
- **Add to question** stages it in the composer so you can add a comment or bundle up to 12 quotes across replies.
- **Copy selected text** (or `Cmd/Ctrl+C`) copies as usual.

Submitted questions keep their quoted text and context even if you later delete the original reply.

Click **All annotations** to jump back to the full list, where you can filter by color, open/resolved status, **Unanswered**, or **Unread replies** (read status is stored per browser). You can export a paper's annotations and all current/archived threads as Markdown or JSON from the reader or CLI. [Export commands](cli.md#exports-and-context)

## Navigate the paper

Drag the left edge of the annotations sidebar to make more room for the paper or the conversation. Paperbraid remembers the width in this browser. Double-click the divider to reset it. With the divider focused, use the left and right arrow keys to resize or press Enter to reset.

- **Tabs:** Switch papers from the tab bar. Closing a tab doesn't remove the paper from your library, and open tabs and scroll positions are restored per browser.
- **View & search:** Use the page controls, zoom, **Fit width**, or `Cmd/Ctrl+F` to search text. **Settings → UI text size** scales the interface without changing PDF zoom, and you can switch between Light, Dark, and System themes.
- **Outline:** Combines PDF bookmarks with detected headings. Collapse it to top-level sections or open the outline editor to fix titles, pages, nesting, or positions.
- **Inline previews:** Hover or focus any citation, figure, equation, or table reference to preview it (with selectable text and a copy button for citations, or thumbnails for visuals). Click to jump straight there.
- **Scanned pages:** Paperbraid doesn't run OCR, so text search, auto-headings, and inferred references need an embedded text layer. You can still annotate any scanned page using **Region**.
