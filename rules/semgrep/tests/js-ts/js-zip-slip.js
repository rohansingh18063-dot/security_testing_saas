// Test cases for rules/semgrep/js-ts/js-zip-slip.yml (own snippets).
const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");

function extractAll(buf, dest) {
  const zip = new AdmZip(buf);
  zip.getEntries().forEach((entry) => {
    // ruleid: js-zip-slip
    fs.writeFileSync(path.join(dest, entry.entryName), entry.getData());
  });
}

function extractStream(stream, dest) {
  stream.on("entry", (entry) => {
    const target = path.resolve(dest, entry.path);
    // ruleid: js-zip-slip
    entry.pipe(fs.createWriteStream(target));
  });
}

function extractChecked(buf, dest) {
  const root = path.resolve(dest);
  const zip = new AdmZip(buf);
  zip.getEntries().forEach((entry) => {
    const full = path.resolve(root, entry.entryName);
    if (!full.startsWith(root + path.sep)) {
      return;
    }
    // ok: js-zip-slip
    fs.writeFileSync(full, entry.getData());
  });
}

function extractFlat(buf, dest) {
  const zip = new AdmZip(buf);
  zip.getEntries().forEach((entry) => {
    // ok: js-zip-slip
    fs.writeFileSync(path.join(dest, path.basename(entry.entryName)), entry.getData());
  });
}
