#!/usr/bin/env node
"use strict";

const { startServer } = require("../src/codex-usage/server");

const args = process.argv.slice(2);
const portIndex = args.indexOf("--port");
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : undefined;

startServer({ port });
