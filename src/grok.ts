// Grok als zweiter Anbieter. Die Werkbank startet die offizielle `grok`-CLI (Grok Build): sie läuft im Terminal,
// spricht MCP und kennt dieselben Schalter wie Claude Code (--append-system-prompt, --session-id, --resume, --deny).
// Die unabhängige SMART-Prüfung ist ein einzelner Aufruf ohne Werkzeuge: die CLI, wenn sie da ist, sonst die
// xAI-API (XAI_API_KEY) — die ist dafür dokumentiert und kommt ohne ARG_MAX für lange Lastenhefte aus.
// Den App-Schlüssel und den Agenten-Schlüssel bekommt Grok nie: damit kann es nicht selbst freigeben.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeUmgebung } from "./claude.ts";
import { UrsFehler, appHome } from "./store.ts";

const BEGIN = "# BEGIN virtuv-urs-werkbank";
const END = "# END virtuv-urs-werkbank";
const GEHEIM = ["URS_APP_SCHLUESSEL", "URS_APP_AGENT_SCHLUESSEL", "VIRTUV_AGENT_KEY"];

/** Wie claudeUmgebung, aber der Agenten-Schlüssel ist auch weg — auch wenn ihn jemand als extra mitgibt. XAI_API_KEY bleibt. */
export function grokUmgebung(extra: Record<string, string> = {}): Record<string, string> {
  const env = claudeUmgebung(extra);
  for (const k of GEHEIM) delete env[k];
  return env;
}

/** Voller Pfad der grok-CLI. Nie aus node_modules. */
export function grokBefehl(): string {
  for (const d of grokUmgebung().PATH.split(delimiter)) {
    if (!isAbsolute(d) || d.includes("node_modules")) continue;
    const p = join(d, "grok");
    try { accessSync(p, constants.X_OK); return p; } catch { /* weiter */ }
  }
  throw new Error("grok-CLI nicht gefunden (erwartet z. B. in ~/.local/bin — https://docs.grok.com/build/overview)");
}

export function grokVorhanden(): boolean {
  try { grokBefehl(); return true; } catch { return false; }
}

const toml = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Startargumente der Werkbank. Die Anweisung ist dieselbe wie bei Claude (Planen bzw. Bauen). */
export function grokArgumente(anweisung: string): string[] {
  return [
    "--append-system-prompt", anweisung,
    "--allow", "MCPTool(urs-werkbank__*)",
    "--deny", "Edit(**/.urs/**)",
    "--deny", "Edit(~/.urs-app/**)",
    "--deny", `Edit(${appHome()}/**)`,
    "--deny", "Edit(**/.grok/config.toml)",
  ];
}

/** Was der MCP-Prozess von Virtuv braucht — ohne App- und ohne Agenten-Schlüssel. */
export function virtuvMcp(): { command: string; args: string[]; env: Record<string, string> } {
  const args: string[] = process.env.URS_APP_MCP_ARGS
    ? JSON.parse(process.env.URS_APP_MCP_ARGS) as string[]
    : [join(dirname(fileURLToPath(import.meta.url)), "mcp.ts")];
  const env: Record<string, string> = {};
  for (const k of ["URS_APP_PORT", "URS_APP_BUILD", "URS_APP_HOME"]) if (process.env[k]) env[k] = process.env[k]!;
  env.URS_APP_IN_WERKBANK = "1";
  env.URS_APP_KEIN_BROWSER = "1";
  return { command: process.execPath, args, env };
}

/** Projekt-.grok/config.toml um den Virtuv-MCP-Server ergänzen, ohne den Rest der Datei zu verwerfen. */
export function grokMcpBlock(mcp = virtuvMcp()): string {
  const env = Object.entries(mcp.env).map(([k, v]) => `${k} = ${toml(v)}`).join(", ");
  return [
    BEGIN,
    "[mcp_servers.urs-werkbank]",
    `command = ${toml(mcp.command)}`,
    `args = [${mcp.args.map(toml).join(", ")}]`,
    `env = { ${env} }`,
    END,
    "",
  ].join("\n");
}

export function merkeGrokMcp(projektPfad: string, block = grokMcpBlock()): void {
  const dir = join(projektPfad, ".grok");
  mkdirSync(dir, { recursive: true });
  const datei = join(dir, "config.toml");
  const alt = existsSync(datei) ? readFileSync(datei, "utf8") : "";
  const neu = alt.includes(BEGIN)
    ? alt.replace(new RegExp(`${BEGIN}[\\s\\S]*?${END}\\n?`), block)
    : `${alt.endsWith("\n") || alt === "" ? alt : `${alt}\n`}${block}`;
  writeFileSync(datei, neu);
}

/** Argumente der kopflosen SMART-Prüfung. Der Auftrag steht in der Prompt-Datei, nicht auf der Befehlszeile. */
export function grokPruefArgumente(schema: string, anweisung: string, promptDatei: string): string[] {
  return [
    "--no-auto-update", "--prompt-file", promptDatei, "--output-format", "json", "--json-schema", schema,
    "--system-prompt", anweisung, "--tools", "", "--max-turns", "1",
  ];
}

/**
 * Rohantwort der CLI (oder ein ähnlich geformtes JSON) → structured output.
 * Claude legt es unter structured_output ab, Grok unter text bzw. als Objekt mit ergebnisse.
 */
export function liesStrukturiert(stdout: string): unknown {
  let j: { structured_output?: unknown; text?: unknown; result?: unknown; ergebnisse?: unknown };
  try { j = JSON.parse(stdout) as typeof j; } catch { throw new Error("keine Antwort"); }
  if (j && typeof j === "object" && j.structured_output !== undefined) return j.structured_output;
  if (j && typeof j === "object" && Array.isArray(j.ergebnisse)) return j;
  const text = typeof j?.text === "string" ? j.text : typeof j?.result === "string" ? j.result : "";
  if (!text.trim()) throw new Error("keine Antwort");
  return JSON.parse(text);
}

export const GROK_MODELL = () => process.env.XAI_MODEL || process.env.GROK_MODEL || "grok-4.7";
export const XAI_BASIS = () => (process.env.XAI_API_BASE ?? "https://api.x.ai/v1").replace(/\/$/, "");

/** Körper für POST /v1/chat/completions. Enthält nie den API-Schlüssel. */
export function grokApiKoerper(anweisung: string, aufgabe: string, schema: string) {
  return {
    model: GROK_MODELL(),
    messages: [
      { role: "system", content: anweisung },
      { role: "user", content: aufgabe },
    ],
    response_format: { type: "json_schema", json_schema: { name: "smart", strict: true, schema: JSON.parse(schema) as unknown } },
  };
}

export type GrokLauf = (args: string[], aufgabe: string) => Promise<string>;
let lauf: GrokLauf | null = null;
/** Nur für Tests: die CLI nicht wirklich starten. null hebt die Ersetzung auf. */
export function setzeGrokLauf(n: GrokLauf | null): GrokLauf | null {
  const alt = lauf;
  lauf = n;
  return alt;
}

type Hole = typeof fetch;
let hole: Hole = globalThis.fetch.bind(globalThis);
/** Nur für Tests: fetch der xAI-API ersetzen. null stellt das echte fetch wieder her. */
export function setzeGrokHole(n: Hole | null): void {
  hole = n ?? globalThis.fetch.bind(globalThis);
}

export async function grokApi(anweisung: string, aufgabe: string, schema: string): Promise<unknown> {
  const key = process.env.XAI_API_KEY ?? "";
  if (!key) throw new UrsFehler("SMART-Prüfung nicht möglich: XAI_API_KEY fehlt");
  const r = await hole(`${XAI_BASIS()}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(grokApiKoerper(anweisung, aufgabe, schema)),
    signal: AbortSignal.timeout(180_000),
  });
  const roh = await r.json().catch(() => ({})) as { choices?: { message?: { content?: unknown } }[]; error?: { message?: string } };
  if (!r.ok) {
    const m = (roh.error?.message ?? "").replaceAll(key, "…").split("\n")[0].slice(0, 200);
    throw new UrsFehler(`SMART-Prüfung nicht möglich: xAI ${r.status}${m ? ` ${m}` : ""}`);
  }
  const content = roh.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new UrsFehler("SMART-Prüfung nicht möglich: keine Antwort");
  try { return JSON.parse(content) as unknown; } catch {
    throw new UrsFehler("SMART-Prüfung nicht möglich: Antwort des Prüfers unlesbar");
  }
}

function grokCli(anweisung: string, aufgabe: string, schema: string): Promise<unknown> {
  const datei = join(tmpdir(), `urs-grok-${randomUUID()}.txt`);
  writeFileSync(datei, aufgabe, { mode: 0o600 });
  chmodSync(datei, 0o600);
  let befehl: string;
  try { befehl = grokBefehl(); } catch (e) {
    rmSync(datei, { force: true });
    return Promise.reject(new UrsFehler(`SMART-Prüfung nicht möglich: ${(e as Error).message}`));
  }
  return new Promise((ok, nein) => {
    execFile(befehl, grokPruefArgumente(schema, anweisung, datei), {
      env: grokUmgebung(), cwd: tmpdir(), timeout: 180_000, maxBuffer: 10_000_000,
    }, (err, stdout) => {
      rmSync(datei, { force: true });
      try { ok(liesStrukturiert(stdout)); } catch (e) {
        nein(new UrsFehler(`SMART-Prüfung nicht möglich: ${err ? err.message.split("\n")[0] : (e as Error).message}`));
      }
    });
  });
}

/** Unabhängiger Prüfer: Tests zuerst, dann die CLI (Abo oder Schlüssel der CLI), sonst die xAI-API. */
export const grokPruefer = async (anweisung: string, aufgabe: string, schema: string): Promise<unknown> => {
  if (lauf) return liesStrukturiert(await lauf(grokPruefArgumente(schema, anweisung, "PROMPTDATEI"), aufgabe));
  if (grokVorhanden()) return grokCli(anweisung, aufgabe, schema);
  if (process.env.XAI_API_KEY) return grokApi(anweisung, aufgabe, schema);
  throw new UrsFehler("SMART-Prüfung nicht möglich: grok-CLI nicht gefunden und XAI_API_KEY fehlt");
};
