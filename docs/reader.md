# Reading and annotations

## Mark a passage or a figure

An annotation connects something you want to remember or ask about to a particular part of the paper. Select text for a sentence you can copy. For an equation, figure, or scanned page, drawing a box gives the agent the same image you saw.

1. Open a PDF from the library. Use **Text** (V) to select a passage or **Region** (R) to draw a rectangle. Region selection works on a figure, a formula, or an entire scanned page. You can describe what the rectangle contains.
2. Choose a color beside the selection. **Save highlight** immediately saves the selection. To write something, use the annotation editor and choose **Save note**. **Ask agent** submits a question using the selected agent mode.
3. Reopen the highlight from the page or the list of annotations. Paperbraid remembers the page and the selection’s coordinates, so changing zoom does not move the highlight to another sentence. It also saves the selected words or a PNG crop of the region.

The selection stays highlighted while you write. Use the palette’s copy action or Cmd/Ctrl+C to copy the passage. The reader rejoins words split by a PDF line break when it can identify the break. Click an empty area or press Esc to dismiss the palette and deselect. Esc also exits Region mode and clears an unsaved selection.

## Discuss several pieces together

To ask how a figure supports a claim on another page, mark the figure and select the claim before saving. Both pieces appear in one draft, each with a link back to its own page. Remove a piece from the draft if you selected too much.

If you already saved one highlight, open it and choose **Add selection**. If both highlights are saved, choose **Combine annotations** in the list and select them there. Paperbraid starts a discussion with the expanded selection so new questions include both pieces. Earlier threads retain the context their answers were based on.

Write annotations and follow-ups in Markdown. The toolbar adds links, emphasis, lists, code, and equations. The following note uses a list and both forms of math.

~~~markdown
1. Which paths does the model admit?
2. Does the bound $d(v) < n$ hold for each path?

$$
d(v) = 1 + d(w)
$$
~~~

**Preview** renders the text and math. Enter continues a numbered, bullet, or task list. Enter on an empty item exits the list. Shift+Enter inserts a plain line break. Cmd/Ctrl+B, I, and K format selections. Cmd/Ctrl+Enter submits a question from a composer.

## Follow a discussion

Open a highlight to continue its thread. If you want the agent to reconsider a different opening question, edit the original note and choose **Save & restart**. You can still read the previous answers in the history selector. To remove a single exchange, choose **Delete question** beside it. Paperbraid discards any answer that arrives after that question is deleted or cancelled.

Select part of an agent reply to open its selection menu. **Reply to selection** sends a question about that passage. **Add to question** collects it in the composer and lets you attach a comment. You can collect up to 12 passages across replies. **Copy selected text** and the normal copy shortcut also work. Submitted questions retain quoted text and context even if the source reply is later removed.

Choose **All annotations** to return to the list at any time. Filter by color, open or resolved status, **Unanswered**, or **Unread replies**. Read status is local to the browser. Export the paper’s annotations and current and archived threads as Markdown or JSON from the reader or CLI. [Export commands](cli.md#exports-and-context)

## Navigate the paper

- Switch between papers in the tab bar. Closing a tab keeps the paper in the library. Open tabs and reading positions are restored in the same browser.
- Use page controls, PDF zoom, **Fit width**, or Cmd/Ctrl+F to search extracted text. **Settings → UI text size** changes the interface independently of PDF zoom. Settings also offers light, dark, and system themes.
- The outline combines embedded bookmarks with detected headings. Collapse it to the top level or use the outline editor to correct a title, page, nesting level, or position.
- Hover or keyboard-focus a citation, figure, equation, or table reference to preview it. Citation previews contain selectable text and a copy button. Visual targets have thumbnails. Click the reference or its page link to jump to the destination.
- Pages without a text layer can be marked with **Region**. Text search, inferred references, and automatic headings depend on the PDF’s text or bookmarks. Paperbraid does not perform OCR.
