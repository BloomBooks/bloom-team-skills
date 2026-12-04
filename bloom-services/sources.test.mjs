import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { bookFolderName, s3Listing, unzip, withQueryParameters } from "./sources.mjs";

test("s3Listing reads each file's key and size whatever other elements S3 puts between them", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><KeyCount>2</KeyCount><IsTruncated>true</IsTruncated>`
        + `<NextContinuationToken>a&amp;b</NextContinuationToken>`
        + `<Contents><Key>id/1/زناٞور/a.css</Key><LastModified>2026-12-03T14:33:09.000Z</LastModified><ETag>&quot;95&quot;</ETag>`
        + `<ChecksumAlgorithm>CRC64NVME</ChecksumAlgorithm><ChecksumType>FULL_OBJECT</ChecksumType><Size>6727</Size><StorageClass>STANDARD</StorageClass></Contents>`
        + `<Contents><Key>id/1/Tom &amp; Jerry/b.png</Key><Size>10</Size></Contents></ListBucketResult>`;
    assert.deepEqual(s3Listing(xml), {
        files: [{ key: "id/1/زناٞور/a.css", size: 6727 }, { key: "id/1/Tom & Jerry/b.png", size: 10 }],
        nextToken: "a&b",
    });
});

test("s3Listing gives no next token for the last page", () => {
    assert.equal(s3Listing("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>").nextToken, undefined);
});

test("bookFolderName keeps letters and marks in any script and replaces punctuation", () => {
    assert.equal(bookFolderName("زناٞور"), "زناٞور");
    assert.equal(bookFolderName("The Lazy Goat: part 1?"), "The Lazy Goat_ part 1_");
});

// A zip holding these files, each deflated or stored as `method` says, with names written as
// UTF-8 bytes. It fills in the fields that unzip skips too, so that other zip tools open it.
function makeZip(files) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const { name, content, method } of files) {
        const nameBytes = Buffer.from(name, "utf8");
        const data = method === 8 ? zlib.deflateRawSync(content) : content;
        const crc = zlib.crc32(content);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(content.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        locals.push(local, nameBytes, data);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(method, 10);
        entry.writeUInt32LE(crc, 16);
        entry.writeUInt32LE(data.length, 20);
        entry.writeUInt32LE(content.length, 24);
        entry.writeUInt16LE(nameBytes.length, 28);
        entry.writeUInt32LE(offset, 42);
        central.push(entry, nameBytes);
        offset += local.length + nameBytes.length + data.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unzip-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return path.join(dir, "out");
}

test("unzip writes deflated and stored files, keeping non-ASCII names", (t) => {
    const dir = tempDir(t);
    const html = Buffer.from("<html>" + "page ".repeat(200) + "</html>");
    const order = Buffer.from("order");
    const written = unzip(makeZip([
        { name: "Book-1/Book-1.htm", content: html, method: 8 },
        { name: "Book-1/Koatəplan Nat.BloomBookOrder", content: order, method: 0 },
    ]), dir);
    assert.deepEqual(written, [path.join("Book-1", "Book-1.htm"), path.join("Book-1", "Koatəplan Nat.BloomBookOrder")]);
    assert.deepEqual(fs.readFileSync(path.join(dir, "Book-1", "Book-1.htm")), html);
    assert.deepEqual(fs.readFileSync(path.join(dir, "Book-1", "Koatəplan Nat.BloomBookOrder")), order);
});

test("unzip refuses a zip whose files unpack to more than its limit", (t) => {
    const dir = tempDir(t);
    const zeros = Buffer.alloc(600);
    // Each file alone fits in 1000 bytes; the two together do not.
    assert.throws(() => unzip(makeZip([{ name: "a", content: zeros, method: 8 }, { name: "b", content: zeros, method: 0 }]), dir, 1000), /more than/);
    // One deflated file over the limit is stopped while it unpacks.
    assert.throws(() => unzip(makeZip([{ name: "c", content: Buffer.alloc(5000), method: 8 }]), dir, 1000), /more than/);
});

test("unzip refuses a damaged or cut-off file", (t) => {
    const content = Buffer.from("a page of the book");
    const zip = makeZip([{ name: "page.htm", content, method: 0 }]);
    const damaged = Buffer.from(zip);
    damaged[30 + "page.htm".length] ^= 0xff; // the file's first byte
    assert.throws(() => unzip(damaged, tempDir(t)), /damaged/);
    // The directory says the file is longer than what the zip holds before its end.
    const cutOff = Buffer.from(zip);
    const entry = cutOff.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    cutOff.writeUInt32LE(cutOff.length, entry + 20);
    assert.throws(() => unzip(cutOff, tempDir(t)), /damaged/);
});

test("unzip refuses a file that would land outside its folder", (t) => {
    const dir = tempDir(t);
    const zip = makeZip([{ name: "../escaped.txt", content: Buffer.from("x"), method: 0 }]);
    assert.throws(() => unzip(zip, dir), /must be inside/);
    assert.equal(fs.existsSync(path.join(path.dirname(dir), "escaped.txt")), false);
});

test("withQueryParameters encodes each name=value argument and joins them to the path", () => {
    const parsed = (p) => {
        const url = new URL(p, "https://example.org");
        return [url.pathname, [...url.searchParams]];
    };
    assert.deepEqual(parsed(withQueryParameters("/agiles/89-5/sprints", ["fields=id,name,archived", "$top=200"])),
        ["/agiles/89-5/sprints", [["fields", "id,name,archived"], ["$top", "200"]]]);
    assert.deepEqual(parsed(withQueryParameters("/issues?fields=idReadable", ["query=project: BL tag: {Found by Greenhouse} a&b=c%+"])),
        ["/issues", [["fields", "idReadable"], ["query", "project: BL tag: {Found by Greenhouse} a&b=c%+"]]]);
    assert.equal(withQueryParameters("/users/me", []), "/users/me");
    assert.throws(() => withQueryParameters("/issues", ["=x"]), /name=value/);
    assert.throws(() => withQueryParameters("/issues", ["fields"]), /name=value/);
});
