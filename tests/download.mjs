import assert from "node:assert/strict";
import { hfBase, proxyFor } from "../lib/download.ts";

const env = { HTTPS_PROXY: "http://127.0.0.1:7890", NO_PROXY: "corp.local,.internal" };
assert.equal(proxyFor(new URL("https://huggingface.co/x"), env)?.host, "127.0.0.1:7890");
assert.equal(proxyFor(new URL("https://a.corp.local/x"), env), null);
assert.equal(proxyFor(new URL("https://b.internal/x"), env), null);
assert.equal(proxyFor(new URL("http://127.0.0.1:3000/x"), env), null);
assert.equal(proxyFor(new URL("https://huggingface.co/x"), {}), null);
assert.equal(proxyFor(new URL("https://huggingface.co/x"), { ALL_PROXY: "socks5://127.0.0.1:1080" }), null);
assert.equal(proxyFor(new URL("https://huggingface.co/x"), { https_proxy: "127.0.0.1:8080" })?.port, "8080");
assert.equal(hfBase({}), "https://huggingface.co");
assert.equal(hfBase({ HF_ENDPOINT: "https://hf-mirror.com/" }), "https://hf-mirror.com");
assert.equal(hfBase({ LUBIAN_HF_ENDPOINT: "ftp://x" }), "https://huggingface.co");
console.log("download checks ok");
