// Welcher Agent die Werkbank bedient. Standard ist Claude Code und bleibt es, solange nichts anderes gewählt ist.
// Die Umgebung (URS_APP_ANBIETER oder VIRTUV_PROVIDER) schlägt die gespeicherte Wahl in ~/.urs-app/anbieter.json.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appHome, schreibe } from "./store.ts";

export type AnbieterName = "claude" | "grok";

const datei = () => join(appHome(), "anbieter.json");

function ausEnv(): AnbieterName | null {
  const roh = (process.env.URS_APP_ANBIETER ?? process.env.VIRTUV_PROVIDER ?? "").trim().toLowerCase();
  return roh === "claude" || roh === "grok" ? roh : null;
}

/** true, wenn die Umgebung die Wahl festlegt — die Datei gilt dann nicht. */
export function anbieterFest(): boolean {
  return ausEnv() !== null;
}

/** Claude, außer die Umgebung oder die gespeicherte Wahl sagt Grok. Kaputte Datei → Claude. */
export function anbieter(): AnbieterName {
  const env = ausEnv();
  if (env) return env;
  try {
    if (!existsSync(datei())) return "claude";
    const name = (JSON.parse(readFileSync(datei(), "utf8")) as { anbieter?: unknown }).anbieter;
    if (name === "grok" || name === "claude") return name;
  } catch { /* Claude */ }
  return "claude";
}

export function setzeAnbieter(name: AnbieterName): void {
  mkdirSync(appHome(), { recursive: true });
  schreibe(datei(), { anbieter: name });
}
