import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pruefeEinrichtung } from "../src/einrichtung.ts";
import {
  grokApi, grokApiKoerper, grokArgumente, grokBefehl, grokMcpBlock, grokPruefArgumente, grokUmgebung,
  liesStrukturiert, merkeGrokMcp, setzeGrokHole,
} from "../src/grok.ts";
import { terminalArgumente, terminalUmgebung, werkbankArgumente } from "../src/terminal.ts";

const gesichert = { ...process.env };
const zurueck = () => {
  for (const k of Object.keys(process.env)) if (!(k in gesichert)) delete process.env[k];
  Object.assign(process.env, gesichert);
  setzeGrokHole(null);
};

beforeEach(() => {
  zurueck();
  delete process.env.URS_APP_ANBIETER;
  delete process.env.VIRTUV_PROVIDER;
});
afterEach(zurueck);

describe("grokUmgebung", () => {
  it("behält XAI_API_KEY und streicht App- und Agenten-Schlüssel, auch aus extra", () => {
    process.env.XAI_API_KEY = "xai-test";
    process.env.URS_APP_SCHLUESSEL = "ui";
    process.env.URS_APP_AGENT_SCHLUESSEL = "agent";
    process.env.VIRTUV_AGENT_KEY = "agent2";
    const env = grokUmgebung({ URS_APP_SCHLUESSEL: "nochmal", NEU: "1" });
    expect(env.XAI_API_KEY).toBe("xai-test");
    expect(env.NEU).toBe("1");
    expect(env).not.toHaveProperty("URS_APP_SCHLUESSEL");
    expect(env).not.toHaveProperty("URS_APP_AGENT_SCHLUESSEL");
    expect(env).not.toHaveProperty("VIRTUV_AGENT_KEY");
    expect(Object.values(env)).not.toContain("ui");
    expect(Object.values(env)).not.toContain("agent");
    expect(Object.values(env)).not.toContain("nochmal");
  });
});

describe("grokBefehl", () => {
  it("liefert die erste ausführbare grok-Datei und nie eine aus node_modules", () => {
    const basis = mkdtempSync(join(tmpdir(), "urs-grok-bin-"));
    try {
      const gut = join(basis, "bin");
      const schlecht = join(basis, "node_modules", ".bin");
      mkdirSync(gut);
      mkdirSync(schlecht, { recursive: true });
      writeFileSync(join(schlecht, "grok"), "#!/bin/sh\n");
      chmodSync(join(schlecht, "grok"), 0o755);
      writeFileSync(join(gut, "grok"), "#!/bin/sh\n");
      chmodSync(join(gut, "grok"), 0o755);
      process.env.PATH = [schlecht, gut].join(delimiter);
      expect(grokBefehl()).toBe(join(gut, "grok"));
    } finally { rmSync(basis, { recursive: true, force: true }); }
  });
});

describe("grokArgumente und MCP-Datei", () => {
  it("hängt die Anweisung an und verbietet .urs, die Nachweisdatei und die MCP-Konfiguration", () => {
    const args = grokArgumente("PLANEN-BITTE");
    expect(args).toContain("--append-system-prompt");
    expect(args).toContain("PLANEN-BITTE");
    expect(args).toContain("--allow");
    expect(args).toContain("MCPTool(urs-werkbank__*)");
    expect(args.join("\n")).toContain("Edit(**/.urs/**)");
    expect(args.join("\n")).toContain("Edit(**/.grok/config.toml)");
  });

  it("schreibt nur den Virtuv-Block und lässt fremden Inhalt stehen", () => {
    const dir = mkdtempSync(join(tmpdir(), "urs-grok-proj-"));
    try {
      merkeGrokMcp(dir, grokMcpBlock());
      merkeGrokMcp(dir, grokMcpBlock());
      const text = readFileSync(join(dir, ".grok", "config.toml"), "utf8");
      expect(text.match(/BEGIN virtuv-urs-werkbank/g)).toHaveLength(1);
      expect(text).toContain("[mcp_servers.urs-werkbank]");
      expect(text).toContain("mcp.ts");
      const mitFremd = join(dir, ".grok", "config.toml");
      writeFileSync(mitFremd, "theme = \"light\"\n" + text);
      merkeGrokMcp(dir, grokMcpBlock());
      const neu = readFileSync(mitFremd, "utf8");
      expect(neu.startsWith("theme = \"light\"")).toBe(true);
      expect(neu.match(/BEGIN virtuv-urs-werkbank/g)).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("Terminal-Start bleibt Claude, solange nichts anderes gewählt ist", () => {
  it("Argumente sind werkbankArgumente plus Gespräch", () => {
    const gespraech = ["--session-id", "11111111-1111-1111-1111-111111111111"];
    expect(terminalArgumente("planen", false, gespraech)).toEqual({
      art: "claude",
      args: [...werkbankArgumente("planen", false), ...gespraech],
    });
    expect(terminalArgumente("bauen", true, [])).toEqual({ art: "claude", args: werkbankArgumente("bauen", true) });
  });

  it("Umgebung ist die Claude-Umgebung ohne App-Schlüssel", () => {
    process.env.URS_APP_SCHLUESSEL = "ui-geheim";
    process.env.URS_APP_PORT = "9999";
    const u = terminalUmgebung();
    expect(u.art).toBe("claude");
    expect(u.env).not.toHaveProperty("URS_APP_SCHLUESSEL");
    expect(u.env.URS_APP_PORT).toBe("9999");
    expect(u.env.URS_APP_IN_WERKBANK).toBe("1");
  });

  it("bei Grok andere Argumente, derselbe Bau-Auftrag, ohne Schlüssel", () => {
    process.env.URS_APP_ANBIETER = "grok";
    process.env.URS_APP_SCHLUESSEL = "ui-geheim";
    process.env.URS_APP_AGENT_SCHLUESSEL = "agent-geheim";
    process.env.XAI_API_KEY = "xai-bleibt";
    const a = terminalArgumente("bauen", false, ["--resume", "abc"]);
    expect(a.art).toBe("grok");
    expect(a.args).toContain("--resume");
    expect(a.args.join("\n")).toContain("BAUEN");
    expect(a.args.join("\n")).toContain("urs_get_approved");
    expect(a.args).not.toContain("--mcp-config");
    const u = terminalUmgebung();
    expect(u.art).toBe("grok");
    expect(u.env.XAI_API_KEY).toBe("xai-bleibt");
    expect(Object.values(u.env)).not.toContain("ui-geheim");
    expect(Object.values(u.env)).not.toContain("agent-geheim");
  });
});

describe("SMART-Antwort und xAI-Körper", () => {
  const schema = JSON.stringify({ type: "object", properties: { ergebnisse: { type: "array" } }, required: ["ergebnisse"] });

  it("liest structured_output, text und ein nacktes Ergebnis", () => {
    expect(liesStrukturiert(JSON.stringify({ structured_output: { ergebnisse: [{ id: "U1" }] } }))).toEqual({ ergebnisse: [{ id: "U1" }] });
    expect(liesStrukturiert(JSON.stringify({ text: "{\"ergebnisse\":[{\"id\":\"U2\"}]}" }))).toEqual({ ergebnisse: [{ id: "U2" }] });
    expect(liesStrukturiert(JSON.stringify({ ergebnisse: [{ id: "U3", ok: true, grund: "ok" }] }))).toEqual({ ergebnisse: [{ id: "U3", ok: true, grund: "ok" }] });
  });

  it("Prüf-Argumente: Prompt-Datei, Schema, keine Werkzeuge", () => {
    const args = grokPruefArgumente(schema, "Prüfer", "/tmp/auftrag.txt");
    expect(args).toContain("--prompt-file");
    expect(args).toContain("--json-schema");
    expect(args).toContain("--tools");
    expect(args).toContain("");
    expect(args).not.toContain("XAI");
  });

  it("API-Körper enthält den Auftrag und nie den Schlüssel", () => {
    process.env.XAI_API_KEY = "super-geheim";
    const koerper = grokApiKoerper("System", "Aufgabe", schema);
    const text = JSON.stringify(koerper);
    expect(text).toContain("Aufgabe");
    expect(text).toContain("json_schema");
    expect(text).not.toContain("super-geheim");
    expect(koerper.model).toBe("grok-4.7");
  });

  it("grokApi schickt den Schlüssel nur im Authorization-Kopf", async () => {
    process.env.XAI_API_KEY = "super-geheim";
    let auth = "";
    let body = "";
    setzeGrokHole(async (_url, init) => {
      auth = String((init?.headers as Record<string, string>).authorization);
      body = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: "{\"ergebnisse\":[]}" } }] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await expect(grokApi("System", "Aufgabe", schema)).resolves.toEqual({ ergebnisse: [] });
    expect(auth).toBe("Bearer super-geheim");
    expect(body).not.toContain("super-geheim");
  });
});

describe("pruefeEinrichtung bei Grok", () => {
  it("meldet fehlende CLI, ohne den API-Schlüssel in die Antwort zu schreiben", async () => {
    process.env.URS_APP_ANBIETER = "grok";
    process.env.XAI_API_KEY = "nicht-zeigen";
    process.env.PATH = "/nonexistent-urs-bin";
    const e = await pruefeEinrichtung();
    expect(e.anbieter).toBe("grok");
    expect(e.grok?.installiert).toBe(false);
    expect(e.grok?.schluessel).toBe(true);
    expect(e.grok?.bereit).toBe(false);
    expect(JSON.stringify(e)).not.toContain("nicht-zeigen");
  });

  it("mit grok im PATH ist die Werkbank bereit", async () => {
    const basis = mkdtempSync(join(tmpdir(), "urs-grok-ok-"));
    try {
      mkdirSync(join(basis, "bin"));
      writeFileSync(join(basis, "bin", "grok"), "#!/bin/sh\n");
      chmodSync(join(basis, "bin", "grok"), 0o755);
      process.env.PATH = join(basis, "bin");
      process.env.URS_APP_ANBIETER = "grok";
      delete process.env.XAI_API_KEY;
      const e = await pruefeEinrichtung();
      expect(e.grok).toMatchObject({ installiert: true, schluessel: false, bereit: true });
    } finally { rmSync(basis, { recursive: true, force: true }); }
  });
});

describe("MCP-Block existiert als Datei nur nach merkeGrokMcp", () => {
  it("legt .grok/config.toml an", () => {
    const dir = mkdtempSync(join(tmpdir(), "urs-grok-neu-"));
    try {
      expect(existsSync(join(dir, ".grok", "config.toml"))).toBe(false);
      merkeGrokMcp(dir);
      expect(existsSync(join(dir, ".grok", "config.toml"))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
