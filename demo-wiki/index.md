# Welcome to the Local StackEdit Wiki demo

This folder is a **safe example wiki**. Open it in Chrome or Edge with read/write access to test the editor without changing your personal notes.

> [!WARNING] Demo wiki only
> Use this example folder to experiment with editing, moving files and exporting documents. Your personal wiki is not affected.

## Contents

Use these in-document links to verify the navigation both in the **HTML export** and in the **printed PDF**. They should jump directly to the heading rather than merely scroll to the next paragraph.

- [Links between notes](#Links%20between%20notes)
- [Links to headings](#Links%20to%20headings)
- [Mathematics](#Mathematics)
- [Obsidian-compatible attachments](#Obsidian-compatible%20attachments)
- [draw.io / diagrams.net (offline)](#draw.io%20%2F%20diagrams.net%20(offline))

## Links between notes

- [Python – relative Markdown link](Programming/Python.md)
- [[Python|Python – Obsidian wiki link]]
- [Mermaid diagram](Diagrams/UML.md)
- [ABC music notation](Diagrams/Music.md)
- [Obsidian metadata, callouts, and images](Obsidian-formats.md)
- [Diagrams and sheet music](Diagrams-and-music.md)

## Links to headings

- [Installing Python on Windows](Programming/Python.md#Installing%20Python%20on%20Windows)
- [[Programming/Python#Introduction|Obsidian link to Introduction]]

> [!NOTE] Navigation test
> Try the [Python introduction](Programming/Python.md#Introduction) or return to [Contents](#Contents). This callout contains a normal Markdown link.

## Mathematics

An inline formula: $E=mc^2$ and $x_1+y_2=3$.

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

> [!QUESTION] Does the formula render correctly?
> The result above should be $1/3$. Check the formula in the live preview, HTML export and printed PDF.

## Image in a subfolder

![Sample diagram](images/schema.png)

## Explore the wiki

Switch the sidebar to **Fulltext** and search for the word `Python` or `music`.

The **Links** panel displays outbound and inbound links. Open `Programming/Python.md` and find out which other notes link to it.

Mermaid and ABC render locally with the bundled, verified JavaScript libraries. You can export finished diagrams as SVG.

## Obsidian-compatible attachments

Open [the attachment examples](Attachments/Examples.md) to test images, audio, video, PDF, Canvas, Bases and draw.io in Markdown. Expand **Attachments** to browse the files individually. Everything stays on your computer.

> [!TIP]+ Attachment preview tip (expanded by default)
> Select **Open larger** on an embedded Canvas, Base or draw.io diagram to inspect it separately.
>
> - Try changing the content font size.
> - Check that the attachment path remains readable.

## Large file-tree test

Read [Tree scrolling and long filenames](Tree-Test/README.md), click **Expand all**, and try horizontal and vertical scrolling. A deeply nested note and a folder with 45 files make it easy to test sidebar resizing and the **Move** action.

## draw.io / diagrams.net (offline)

Open the [two-page diagram](Attachments/example.drawio). Page one contains plain XML and page two standard Base64/DEFLATE-compressed data. The local viewer handles basic shapes, connectors, pages and zoom. Complex diagrams may need diagrams.net for full fidelity.

![[Attachments/example.base]]
> [!WARNING]+ Export layout check (expanded by default)
> This callout sits between a Bases table and a Canvas diagram. Check its width, spacing and text wrapping when changing the preview font size or exporting the document.

![[Attachments/example.canvas]]
![[Attachments/example.drawio]]
![icon](Attachments/icon.svg)
> [!WARNING]- Expand to see the hidden note
> This warning is collapsed by default. Click its title to reveal the text, then collapse it again. Compare the behavior in the live preview and HTML export.

![[Attachments/sample.pdf]]
![[Attachments/video.webm]]
![[Attachments/tone.wav]]

> [!SUCCESS] End of the demo
> You have reached the last attachment. Try returning to the contents using the link below.

[Back to contents](#Contents)
