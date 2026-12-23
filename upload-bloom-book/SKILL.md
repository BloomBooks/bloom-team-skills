---
name: upload-bloom-book
description: Upload Bloom books to Bloom Library (dev.bloomlibrary.org or bloomlibrary.org) from the command line with `Bloom.exe upload`, and sign in with `Bloom.exe login`. Use whenever a book has to go on Bloom Library: publishing or re-uploading a book, putting a test book on dev, or uploading a whole collection.
argument-hint: "the book's folder, and dev or production"
---

# Upload a Bloom book

`Bloom.exe upload` makes the same checks as Bloom's Publish > Web screen and writes the same record
on the site, with no window to drive. Never put a book's files on S3 yourself: only an upload through
Bloom writes the record that the site needs.

## What the developer decides

- **Which site.** Use `-d dev`. Use `-d production` only when the developer has asked for this book to
  go on bloomlibrary.org, where the public sees it.
- **The agreements.** `--accept-agreements` states, for the person whose account it is, that they have
  permission to publish everything in the book, that it gives credit to its creators, and that they
  accept the Terms of Use. Pass it for a book of someone's only when they have said so. For a test book
  that you made yourself on dev, a request to upload it is enough.
- **Replacing a book.** Without `--update`, a book that is already on the site is refused, and the
  message gives its title, uploader and address. Pass `--update` when replacing that book is what the
  developer asked for.

## 1. Find a Bloom that has these commands

They were added in Bloom 6.6 (BL-17622). `Bloom.exe --help` lists `login` when a Bloom has them.

- **An installed Bloom:** `Bloom.exe` is in the folder that its shortcut opens.
- **A BloomDesktop worktree:** `dotnet build src/BloomExe/BloomExe.csproj`, then
  `output/Debug/AnyCPU/Bloom.exe`. The worktree also needs its front end built (`./init.sh`), because
  an upload makes the book's thumbnails and PDF.

Use the same `Bloom.exe` for every step here, because each version of Bloom keeps its own login. Quit
Bloom first if it has the book's collection open: an upload changes the book's files.

Run the commands from Git Bash with the output sent to a file, then read the file and the exit code:

```bash
"$BLOOM" upload "D:/books/My Collection/My Book" -u "$EMAIL" -d dev --dry-run --accept-agreements > upload.out 2>&1; echo "exit $?"
```

Exit code 0 is success. On any other, the last `Error:` line says what is wrong and usually what to
do.

## 2. Sign in

```bash
"$BLOOM" login -d dev > login.out 2>&1; echo "exit $?"
```

This opens the site's sign-in page in the developer's browser and waits up to 10 minutes, so tell them
first, and run it in the background. A browser that is already signed in to the site finishes by
itself. The output ends with `Signed in to … as <email>`; that email is what `-u` takes.

A login is saved, and lasts until the site stops accepting it. So try step 3 first, and sign in when it
says that you are not signed in, or that the site did not accept the sign-in.

## 3. Upload

Run it with `--dry-run` first, which makes every check and sends nothing, then again without it. (A dry
run of a collection still updates the books' own files, as opening them in Bloom does.) A
successful upload prints the book's address. Open that address and check the book there: the title,
the languages, and the features that you expect, such as audio.

- **One book** (its own folder): its collection needs a Pro subscription or higher. With a Pro one,
  sign in with the email address that the subscription belongs to.
- **A whole collection** (the collection's folder, or a folder that holds several): needs an Enterprise
  subscription and a default bookshelf that belongs to it. Books that have not changed are skipped,
  and books that are already on the site are replaced without `--update`. `BloomBulkUploadResults.json`,
  in the folder that you named, says what happened to each book.

A subscription code belongs to whoever has it. Never add one to a collection, or write one in a file or
a message, unless the developer gave it to you for that collection. BloomDesktop's
`src/BloomE2E/helpers/collectionSettings.ts` has codes for test books on dev.

The command has no option for the summary that the site shows. Set it beforehand, as `summary` in the
book's `meta.json`.

## When to use Bloom's window instead

- **Choosing languages or audio.** The command uploads the languages that the Publish > Web screen has
  ticked for the book. Text in a language that is not one of the collection's is left out by default,
  and its audio with it.
- **Several books on the site with this book's ID,** none of them uploaded by this account. The command
  refuses, because only a person can say which one to replace.

## After a test

Delete a test book from dev once it has served its purpose, from its page on the site, signed in as the
account that uploaded it.
