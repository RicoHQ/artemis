# Artemis

Exam practice, a private paper library, an exam maker and marking for IGCSE, AS and A Level.

Artemis is independent. It is not endorsed by Cambridge University Press & Assessment or Pearson.

## What it does

- **Subjects:** every current Cambridge and Edexcel IGCSE, AS and A Level subject, with links to the official paper pages.
- **Practice:** original questions with mark schemes, worked steps and other versions of the same question.
- **Library:** each person's own PDFs, visible only to them. Papers can be marked up, edited, zipped by subject and year, and split into questions beside their mark scheme.
- **Exams:** build a paper from topics and a mark total, print it, sit it against the clock, or set it for a class.
- **Marking:** the student's answer beside the mark scheme, then returned with marks, comments and a grade.

It does not include past papers or textbook text. Those belong to their publishers.

## How it is put together

- The site is React, TypeScript and Vite, published with GitHub Pages.
- Accounts, the database and file storage run on Lovable Cloud (Supabase). `backend/schema.sql` holds the full schema.
- The database rules, not the website, decide who can read what. Every rule needs a confirmed email address.
- `public/bank.bin` is the subject list and question bank, encrypted. Only the site owner's account can read the key.
- `src/lib/ai.ts` is the place to connect an AI marker later.

## Run it

```
npm install
npm run dev
npm test
npm run build
```
