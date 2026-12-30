# Artemis

Exam practice, a private paper library, an exam maker and marking for IGCSE, AS and A Level.

Artemis is independent. It is not endorsed by Cambridge University Press & Assessment or Pearson.

## What it does

- **Subjects:** every current Cambridge and Edexcel IGCSE, AS and A Level subject, with links to the official paper pages.
- **Practice:** original questions with mark schemes, worked steps and other versions of the same question.
- **Papers:** 40 original practice papers with mark schemes for every subject and level (4,960 in all). Read them on screen, sit them against the clock, copy them to edit, or download one or many as PDFs.
- **Library:** each person's own PDFs, visible only to them. Papers can be marked up, edited, zipped by subject and year, and split into questions beside their mark scheme.
- **My exams:** build a paper from topics and a mark total, download it as a PDF, sit it against the clock, or set it for a class.
- **Marking:** the student's answer beside the mark scheme, then returned with marks, comments and a grade.

It does not include past papers or textbook text. Those belong to their publishers.

## How it is put together

- The site is React, TypeScript and Vite, published with GitHub Pages.
- Accounts, the database and file storage run on Lovable Cloud (Supabase). `backend/schema.sql` holds the full schema.
- The database rules, not the website, decide who can read what. Every rule needs a confirmed email address.
- `public/bank.bin` holds the subjects, questions and practice papers, encrypted. Only the site owner's account can read the key.
- `public/bank.json` holds its version and counts. When they differ from the database, the owner's next visit loads the new file for everyone and removes papers it replaces.
- `src/lib/paperPdf.ts` draws the PDFs, with real text and sharp formulas. Lines in scripts such as Arabic, Hindi or Chinese are drawn by the browser and placed as sharp pictures.
- `src/lib/ai.ts` is the place to connect an AI marker later.
- The fonts in `src/assets` are STIX Two Text, under the SIL Open Font License.

## Run it

```
npm install
npm run dev
npm test
npm run build
```
