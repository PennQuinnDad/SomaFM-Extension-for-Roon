"use strict";

const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "..", "node_modules", "node-roon-api", "transport-websocket.js");

if (!fs.existsSync(file)) {
    console.log("Skipping patch: transport-websocket.js not found");
    process.exit(0);
}

let src = fs.readFileSync(file, "utf8");

// Patch: skip empty messages instead of closing the connection
const bad  = `if (!msg) {\n            this.close();\n            return;\n        }`;
const good = `if (!msg) {\n            // Skip empty/unparseable messages instead of closing the connection\n            return;\n        }`;

if (src.includes(good)) {
    console.log("Roon API transport already patched.");
} else if (src.includes(bad)) {
    src = src.replace(bad, good);
    fs.writeFileSync(file, src);
    console.log("Patched Roon API transport: skip empty messages instead of disconnecting.");
} else {
    console.log("Warning: could not find expected code in transport-websocket.js — patch skipped.");
}
