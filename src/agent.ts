// Lokale Schnittstelle für einen externen Agenten (z. B. einen Grok-Chat auf diesem Mac).
// Nur 127.0.0.1, nur mit dem Schlüssel dieses Starts (Kopfzeile x-urs-agent).
// Kein Freigeben. Bauen liefert die freigegebene URS erst, wenn die Freigabe in dieser App nachgewiesen ist.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { pruefeSmart } from "./smart.ts";
import {
  UrsFehler, anmelden, appHome, feedback, freigabeBestaetigt, freigegeben, ladeProjekt, ladeVersion, offen, submit, vorpruefen,
} from "./store.ts";

export const AGENT_KOPF = "x-urs-agent";

export function neuerAgentSchluessel(): string {
  return randomBytes(32).toString("hex");
}

export function schluesselGleich(gegeben: string, erwartet: string): boolean {
  if (!erwartet || gegeben.length !== erwartet.length) return false;
  const a = Buffer.from(gegeben);
  const b = Buffer.from(erwartet);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Hinweisdatei für den Nutzer (Modus 0600). Enthält nicht den Schlüssel der Mac-App. */
export function schreibeAgentHinweis(port: number, key: string): void {
  mkdirSync(appHome(), { recursive: true });
  const datei = join(appHome(), "agent.json");
  writeFileSync(datei, JSON.stringify({
    base: `http://127.0.0.1:${port}`,
    header: AGENT_KOPF,
    key,
  }, null, 2) + "\n", { mode: 0o600 });
  chmodSync(datei, 0o600);
}

const planKörper = z.object({
  projekt_ordner: z.string().min(1),
  stand: z.string().optional(),
  erledigteKommentare: z.array(z.string()).optional(),
  urs: z.unknown(),
});

const ordnerKörper = z.object({ projekt_ordner: z.string().min(1) });

/** Neue Version anlegen — dieselbe Prüfung wie urs_submit. Baut nicht und gibt nicht frei. */
export async function planEinreichen(projektOrdner: string, urs: unknown, stand?: string, erledigte: string[] = []) {
  const id = anmelden(projektOrdner);
  const inhalt = vorpruefen(projektOrdner, urs, stand);
  const p = ladeProjekt(projektOrdner);
  const smart = await pruefeSmart(inhalt, p ? ladeVersion(projektOrdner, p.aktuelleVersion) : undefined, projektOrdner);
  const verfehlt = Object.entries(smart).filter(([, e]) => !e.ok);
  if (verfehlt.length) {
    throw new UrsFehler("SMART-Prüfung nicht bestanden — keine Version angelegt. Korrigieren und neu schicken:\n" +
      verfehlt.map(([u, e]) => `- ${u}: ${e.grund}`).join("\n"));
  }
  const { version } = submit(projektOrdner, inhalt, stand, erledigte, smart);
  return { id, version };
}

/** Freigegebene Fassung nur mit Nachweis in dieser App. Sonst derselbe Satz wie urs_get_approved. */
export function bauAbruf(projektOrdner: string) {
  if (!freigabeBestaetigt(projektOrdner)) {
    try { freigegeben(projektOrdner); } catch (e) { throw e; }
    throw new UrsFehler("Nicht freigegeben – nicht bauen. Die Freigabe ist in dieser App nicht nachgewiesen.");
  }
  const v = freigegeben(projektOrdner);
  return { darfBauen: true as const, version: v.version, inhalt: v.inhalt };
}

export function freigabeStand(projektOrdner: string) {
  const p = ladeProjekt(projektOrdner);
  if (!p) throw new UrsFehler("Noch keine URS");
  const darfBauen = freigabeBestaetigt(projektOrdner);
  return {
    freigegeben: darfBauen,
    darfBauen,
    status: p.status,
    version: p.aktuelleVersion,
    offen: offen(projektOrdner),
  };
}

/**
 * Eine bereits geprüfte Agenten-Anfrage (Schlüssel und Host hat der Server geprüft).
 * teile beginnt bei dem Segment nach "agent".
 */
export async function agentAnfrage(methode: string, teile: string[], suche: URLSearchParams, koerper: unknown): Promise<unknown> {
  const ordnerAusSuche = () => {
    const roh = suche.get("projekt_ordner") ?? "";
    if (!roh) throw new UrsFehler("projekt_ordner fehlt");
    return roh;
  };

  if (methode === "GET" && teile.length === 0) {
    return {
      ok: true,
      hinweis: "Plan anlegen und Rückmeldung lesen geht. Freigeben geht nicht. Bauen erst nach dem Klick auf Freigeben.",
    };
  }
  if (methode === "POST" && teile[0] === "plan" && teile.length === 1) {
    const b = planKörper.parse(koerper);
    const { id, version } = await planEinreichen(b.projekt_ordner, b.urs, b.stand, b.erledigteKommentare);
    return {
      id, version,
      hinweis: "Version angelegt. Nicht bauen, bevor der Nutzer freigegeben hat und bauAbruf sie liefert.",
    };
  }
  if (methode === "GET" && teile[0] === "feedback" && teile.length === 1) {
    const pfad = ordnerAusSuche();
    anmelden(pfad);
    return { ...feedback(pfad), darfBauen: freigabeBestaetigt(pfad) };
  }
  if (methode === "GET" && teile[0] === "approval" && teile.length === 1) {
    const pfad = ordnerAusSuche();
    anmelden(pfad);
    return freigabeStand(pfad);
  }
  if (methode === "GET" && teile[0] === "approved" && teile.length === 1) return bauAbruf(ordnerAusSuche());
  if (methode === "POST" && teile[0] === "build" && teile.length === 1) return bauAbruf(ordnerKörper.parse(koerper).projekt_ordner);
  if (teile[0] === "freigeben") throw new UrsFehler("Freigeben kann nur der Nutzer in Virtuv.");
  return null;
}
