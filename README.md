# status.veridical.dev

The public status page of Veridical.dev.

## Write a note from your phone (about one minute)

1. In the phone browser, signed in to GitHub, open `github.com/Veridical-dev/status/edit/main/notes.txt`.
2. Go to the end of the file and write:

        == A short headline
        state: slow
        parts: reviews
        2026-01-10 13:52 What people see, and what we are doing.

3. Press **Commit changes**, then **Commit changes** again. The page shows it in about 5 minutes.

## The lines

| Line | What it does |
|---|---|
| `== headline` | Starts a note. Needed. |
| `state:` | `slow` or `not working`. Leave it out to only say something. |
| `parts:` | `app`, `reviews`, `ship`, `scans`, `sign-in`, `website`, or `all`. Needed with `state:`. |
| `when:` | For planned work: `2026-01-17 06:00 to 06:20`. It leaves by itself when it ends. |
| date, time, text | One update. Times are UTC. Add a new line for each update. |
| `over` | Alone on its line: the problem has ended. The note moves to Earlier notes. |

- **Add `over` when a problem ends.** Until then the page keeps showing it.
- A note can make a part look worse, never better. Green comes only from our own checks.
- During the `when:` time a part named in the note says "Planned work", also if its check fails. Its bars still show the failure.
- If the whole service is down, use `state: not working` and `parts: all`.
- This repository is public. Every earlier wording stays readable, also after you delete it. Do not write customer names, repository names or technical details.

## The files

`index.html`, `page.css`, `page.js` and `logic.js` are the page, with no build step. `notes.txt` is yours.
The numbers are in `status.json` on the branch `data`, written by our system.
Tests: `node --test tests/logic.test.js`.

Fonts: Geist, Geist Mono and Schibsted Grotesk, SIL Open Font License 1.1, texts in `fonts/`.
The Veridical.dev name and mark belong to Veridical.dev.
