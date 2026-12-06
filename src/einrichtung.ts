// Einrichtungs-Prüfung: Ist der gewählte Agent da? Standard bleibt Claude Code (CLI und Abo).
// Bei Grok reicht die grok-CLI für die Werkbank; XAI_API_KEY braucht die Prüfung, wenn die CLI fehlt.
import { execFile } from "node:child_process";
import { anbieter } from "./anbieter.ts";
import { claudeBefehl, claudeUmgebung } from "./claude.ts";
import { grokVorhanden } from "./grok.ts";

export type Einrichtung = { claude: boolean; angemeldet: boolean; abo: boolean; hinweis: string };
export type GrokStand = { installiert: boolean; schluessel: boolean; bereit: boolean; hinweis: string };
export type EinrichtungAntwort = Einrichtung & { anbieter?: "grok"; grok?: GrokStand };

let letzte: { zeit: number; ergebnis: Promise<EinrichtungAntwort> } | null = null;

/** Wie pruefeEinrichtung, aber höchstens alle 3 s ein Aufruf der CLI (eine Webseite soll keine Prozess-Flut auslösen). */
export function pruefeEinrichtungGepuffert(): Promise<EinrichtungAntwort> {
  if (!letzte || Date.now() - letzte.zeit > 3_000) letzte = { zeit: Date.now(), ergebnis: pruefeEinrichtung() };
  return letzte.ergebnis;
}

/** Nach einem Anbieter-Wechsel sofort neu prüfen, nicht die letzten 3 s wiederholen. */
export function verwerfeEinrichtungPuffer(): void {
  letzte = null;
}

function pruefeGrok(): EinrichtungAntwort {
  const installiert = grokVorhanden();
  const schluessel = !!process.env.XAI_API_KEY;
  const bereit = installiert;
  const hinweis = !installiert
    ? "Grok CLI ist nicht installiert."
    : schluessel
      ? "Alles bereit."
      : "Grok CLI ist da. Für die unabhängige Prüfung ohne CLI-Anmeldung XAI_API_KEY setzen.";
  return {
    anbieter: "grok",
    claude: false, angemeldet: false, abo: false, hinweis,
    grok: { installiert, schluessel, bereit, hinweis },
  };
}

/** Fragt `claude auth status` (JSON). Nie über einen API-Schlüssel — der wird aus der Umgebung entfernt. Bei Grok die CLI. */
export function pruefeEinrichtung(): Promise<EinrichtungAntwort> {
  if (anbieter() === "grok") return Promise.resolve(pruefeGrok());
  let befehl: string;
  try { befehl = claudeBefehl(); } catch {
    return Promise.resolve({ claude: false, angemeldet: false, abo: false, hinweis: "Claude Code ist nicht installiert." });
  }
  return new Promise((ok) => {
    execFile(befehl, ["auth", "status", "--json"], { env: claudeUmgebung(), timeout: 15_000 }, (err, stdout) => {
      try {
        const j = (JSON.parse(stdout) ?? {}) as { loggedIn?: boolean; authMethod?: string };
        const angemeldet = !!j.loggedIn;
        const abo = angemeldet && j.authMethod === "claude.ai";
        ok({
          claude: true, angemeldet, abo,
          hinweis: !angemeldet ? "Claude Code ist installiert, aber nicht angemeldet."
            : !abo ? "Claude Code ist nicht mit einem Claude-Abo angemeldet." : "Alles bereit.",
        });
      } catch {
        ok({ claude: true, angemeldet: false, abo: false, hinweis: err ? `Claude Code antwortet nicht: ${err.message.split("\n")[0]}` : "Antwort von Claude Code nicht lesbar." });
      }
    });
  });
}
