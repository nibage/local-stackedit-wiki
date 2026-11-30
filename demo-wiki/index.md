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

Switch the sidebar to **Search** and search for the word `Python` or `music`.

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
> This warning is collapsed by default. Click its title to reveal the text, then collapse it again. Compare the behavior in the live preview, HTML export and expanded PDF output.

![[Attachments/sample.pdf]]
![[Attachments/video.webm]]
![[Attachments/tone.wav]]

> [!SUCCESS] End of the demo
> You have reached the last attachment. Try returning to the contents using the link below.

[Back to contents](#Contents)

## Long Markdown table — PDF pagination test

This ordinary Markdown table contains 100 numbered rows. Some cells have longer text so that rows have different heights. Export to PDF with Center on and off in Dark, Light and StackEdit themes. Each row should stay intact, the column headings should repeat on continuation pages, and the final border should be followed by a clear gap.

| Row | Category | Description | Status |
| --- | --- | --- | --- |
| 001 | Reference | Short test entry. | Ready |
| 002 | Example | Short test entry. | Checked |
| 003 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 004 | Review | Short test entry. | Checked |
| 005 | Reference | Short test entry. | Ready |
| 006 | Example | A medium-length description to check wrapping and row height. | Checked |
| 007 | Testing | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 008 | Review | Short test entry. | Checked |
| 009 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 010 | Example | Short test entry. | Checked |
| 011 | Testing | Short test entry. | Ready |
| 012 | Review | A medium-length description to check wrapping and row height. | Checked |
| 013 | Reference | Short test entry. | Ready |
| 014 | Example | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 015 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 016 | Review | Short test entry. | Checked |
| 017 | Reference | Short test entry. | Ready |
| 018 | Example | A medium-length description to check wrapping and row height. | Checked |
| 019 | Testing | Short test entry. | Ready |
| 020 | Review | Short test entry. | Checked |
| 021 | Reference | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 022 | Example | Short test entry. | Checked |
| 023 | Testing | Short test entry. | Ready |
| 024 | Review | A medium-length description to check wrapping and row height. | Checked |
| 025 | Reference | Short test entry. | Ready |
| 026 | Example | Short test entry. | Checked |
| 027 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 028 | Review | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 029 | Reference | Short test entry. | Ready |
| 030 | Example | A medium-length description to check wrapping and row height. | Checked |
| 031 | Testing | Short test entry. | Ready |
| 032 | Review | Short test entry. | Checked |
| 033 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 034 | Example | Short test entry. | Checked |
| 035 | Testing | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 036 | Review | A medium-length description to check wrapping and row height. | Checked |
| 037 | Reference | Short test entry. | Ready |
| 038 | Example | Short test entry. | Checked |
| 039 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 040 | Review | Short test entry. | Checked |
| 041 | Reference | Short test entry. | Ready |
| 042 | Example | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 043 | Testing | Short test entry. | Ready |
| 044 | Review | Short test entry. | Checked |
| 045 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 046 | Example | Short test entry. | Checked |
| 047 | Testing | Short test entry. | Ready |
| 048 | Review | A medium-length description to check wrapping and row height. | Checked |
| 049 | Reference | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 050 | Example | Short test entry. | Checked |
| 051 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 052 | Review | Short test entry. | Checked |
| 053 | Reference | Short test entry. | Ready |
| 054 | Example | A medium-length description to check wrapping and row height. | Checked |
| 055 | Testing | Short test entry. | Ready |
| 056 | Review | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 057 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 058 | Example | Short test entry. | Checked |
| 059 | Testing | Short test entry. | Ready |
| 060 | Review | A medium-length description to check wrapping and row height. | Checked |
| 061 | Reference | Short test entry. | Ready |
| 062 | Example | Short test entry. | Checked |
| 063 | Testing | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 064 | Review | Short test entry. | Checked |
| 065 | Reference | Short test entry. | Ready |
| 066 | Example | A medium-length description to check wrapping and row height. | Checked |
| 067 | Testing | Short test entry. | Ready |
| 068 | Review | Short test entry. | Checked |
| 069 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 070 | Example | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 071 | Testing | Short test entry. | Ready |
| 072 | Review | A medium-length description to check wrapping and row height. | Checked |
| 073 | Reference | Short test entry. | Ready |
| 074 | Example | Short test entry. | Checked |
| 075 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 076 | Review | Short test entry. | Checked |
| 077 | Reference | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 078 | Example | A medium-length description to check wrapping and row height. | Checked |
| 079 | Testing | Short test entry. | Ready |
| 080 | Review | Short test entry. | Checked |
| 081 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 082 | Example | Short test entry. | Checked |
| 083 | Testing | Short test entry. | Ready |
| 084 | Review | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 085 | Reference | Short test entry. | Ready |
| 086 | Example | Short test entry. | Checked |
| 087 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 088 | Review | Short test entry. | Checked |
| 089 | Reference | Short test entry. | Ready |
| 090 | Example | A medium-length description to check wrapping and row height. | Checked |
| 091 | Testing | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Ready |
| 092 | Review | Short test entry. | Checked |
| 093 | Reference | A medium-length description to check wrapping and row height. | Ready |
| 094 | Example | Short test entry. | Checked |
| 095 | Testing | Short test entry. | Ready |
| 096 | Review | A medium-length description to check wrapping and row height. | Checked |
| 097 | Reference | Short test entry. | Ready |
| 098 | Example | A deliberately long description that wraps across multiple lines. The entire cell, including its final sentence, should remain on the same PDF page as the other cells in this row. | Checked |
| 099 | Testing | A medium-length description to check wrapping and row height. | Ready |
| 100 | Review | Short test entry. | Checked |

1. First list item after the long table.
2. Second list item — neither list should overlap the table.
3. The next block must remain separated.

- [ ] Unchecked task after the table
- [x] Checked task after the table

> [!WARNING]- Folded warning — PDF export test
> This warning is intentionally collapsed in the live preview. Its full text should appear in the PDF without changing the live disclosure state.

> [!NOTE]- Folded note — PDF export test
> This is a second collapsed callout. The exported PDF should include this paragraph and the entire list below.
>
> - First hidden item
> - Second hidden item
