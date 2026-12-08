// Test cases for rules/semgrep/js-ts/js-express-static-root.yml (own snippets).
const express = require("express");
const path = require("path");
const app = express();

// ruleid: js-express-static-root
app.use(express.static(__dirname));

// ruleid: js-express-static-root
app.use("/files", express.static("."));

// ruleid: js-express-static-root
app.use(express.static(process.cwd()));

// ruleid: js-express-static-root
app.use(express.static(path.join(__dirname, "public"), { dotfiles: "allow" }));

// ok: js-express-static-root
app.use(express.static(path.join(__dirname, "public")));

// ok: js-express-static-root
app.use("/assets", express.static("public", { dotfiles: "deny", maxAge: "1d" }));
