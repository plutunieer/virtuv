import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { starteServer } from "../src/server.ts";
import { freigeben, ladeProjekt, speichereArbeit, ladeArbeit } from "../src/store.ts";
import { setzePruefer, type Pruefer } from "../src/smart.ts";
import { gefragt, minimaleUrs } from "./fixtures.ts";

const PORT = 18921;
const PORT_OHNE = 18922;
const UI = "ui-schluessel-test";
const AGENT = "agent-schluessel-test";
const ORIGIN = `http://127.0.0.1:${PORT}`;

let server: Server;
let offen: Server;
let home: string;
let projekt: string;
let original: Pruefer = async () => { throw new Error("Prüfer nicht vorbereitet"); };

function roh(port: number, o: { pfad: string; methode?: string; headers?: Record<string, string>; body?: unknown }) {
  return new Promise<{ status: number; json: any }>((ok, nein) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const req = httpRequest({
      hostname: "127.0.0.1", port, path: o.pfad, method: o.methode ?? "GET",
      headers: { host: `127.0.0.1:${port}`, ...o.headers },
    }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        let json: unknown = null;
        try { json = JSON.parse(body); } catch { /* */ }
        ok({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("error", nein);
    req.end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
}

const agentKopf = { "x-urs-agent": AGENT, "content-type": "application/json" };
const uiKopf = { "x-urs-schluessel": UI, origin: ORIGIN, "content-type": "application/json" };

beforeAll(async () => {
  original = setzePruefer(async () => { throw new Error("Prüfer nicht vorbereitet"); });
  setzePruefer(original);
  home = mkdtempSync(join(tmpdir(), "urs-agent-home-"));
  projekt = mkdtempSync(join(tmpdir(), "urs-agent-proj-"));
  process.env.URS_APP_HOME = home;
  delete process.env.URS_APP_ANBIETER;
  delete process.env.VIRTUV_PROVIDER;
  server = await starteServer(PORT, { schluessel: UI, agentSchluessel: AGENT });
  offen = await starteServer(PORT_OHNE, { agentSchluessel: AGENT });
});

afterAll(() => {
  setzePruefer(original);
  server.close();
  offen.close();
  rmSync(home, { recursive: true, force: true });
  rmSync(projekt, { recursive: true, force: true });
  delete process.env.URS_APP_HOME;
});

beforeEach(() => {
  setzePruefer(async (_a, aufgabe) => ({ ergebnisse: gefragt(aufgabe).map((id) => ({ id, ok: true, grund: "ok" })) }));
});

describe("Agenten-Schnittstelle", () => {
  it("schreibt den Schlüssel nach agent.json (0600), nicht den Schlüssel der Oberfläche", () => {
    const datei = join(home, "agent.json");
    expect(statSync(datei).mode & 0o777).toBe(0o600);
    const j = JSON.parse(readFileSync(datei, "utf8")) as { key: string; header: string; base: string };
    expect(j).toMatchObject({ key: AGENT, header: "x-urs-agent" });
    expect(j.base).toBe(`http://127.0.0.1:${PORT_OHNE}`);
    expect(JSON.stringify(j)).not.toContain(UI);
  });

  it("ohne Schlüssel 403, mit falschem Schlüssel 403, fremder Host 403", async () => {
    expect((await roh(PORT, { pfad: "/api/agent" })).status).toBe(403);
    expect((await roh(PORT, { pfad: "/api/agent", headers: { "x-urs-agent": "falsch" } })).status).toBe(403);
    expect((await roh(PORT, { pfad: "/api/agent", headers: { ...agentKopf, host: "evil.example:1" } })).status).toBe(403);
    // Der Oberflächenschlüssel öffnet die Agenten-Schnittstelle nicht.
    expect((await roh(PORT, { pfad: "/api/agent", headers: { "x-urs-schluessel": UI } })).status).toBe(403);
  });

  it("mit Schlüssel und ohne Origin: Status, kein Freigeben", async () => {
    const res = await roh(PORT, { pfad: "/api/agent", headers: { "x-urs-agent": AGENT } });
    expect(res.status).toBe(200);
    expect(res.json.hinweis).toMatch(/Freigeben geht nicht/);
    const frei = await roh(PORT, { pfad: "/api/agent/freigeben", methode: "POST", headers: agentKopf, body: { projekt_ordner: projekt } });
    expect(frei.status).toBe(409);
    expect(frei.json.fehler).toMatch(/Freigeben kann nur der Nutzer/);
  });

  it("legt einen Plan an, baut nicht, und der Agenten-Schlüssel gibt nicht frei", async () => {
    const plan = await roh(PORT, {
      pfad: "/api/agent/plan", methode: "POST", headers: agentKopf,
      body: { projekt_ordner: projekt, urs: minimaleUrs({ fragen: [{ id: "F1", text: "Welche Farbe?" }] }) },
    });
    expect(plan.status).toBe(200);
    expect(plan.json.version).toBe(1);
    expect(plan.json.hinweis).toMatch(/Nicht bauen/);
    expect(ladeProjekt(projekt)?.status).toBe("entwurf");

    const bau = await roh(PORT, { pfad: "/api/agent/build", methode: "POST", headers: agentKopf, body: { projekt_ordner: projekt } });
    expect(bau.status).toBe(409);
    expect(bau.json.fehler).toMatch(/Nicht freigegeben – nicht bauen/);
    expect(JSON.stringify(bau.json)).not.toContain("darfBauen");

    const stand = await roh(PORT, { pfad: `/api/agent/approval?projekt_ordner=${encodeURIComponent(projekt)}`, headers: { "x-urs-agent": AGENT } });
    expect(stand.status).toBe(200);
    expect(stand.json).toMatchObject({ freigegeben: false, darfBauen: false, version: 1 });

    const frei = await roh(PORT, {
      pfad: `/api/p/${plan.json.id}/freigeben`, methode: "POST",
      headers: { ...agentKopf, origin: ORIGIN }, body: { version: 1 },
    });
    expect(frei.status).toBe(403);
    expect(ladeProjekt(projekt)?.status).toBe("entwurf");
  });

  it("liefert Kommentare, offene Fragen und den Stand", async () => {
    const a = ladeArbeit(projekt);
    speichereArbeit(projekt, { ...a, kommentare: [{ id: "c1", knoten: "k1", text: "Bitte kürzer", zeit: "t", erledigt: false }] });
    const fb = await roh(PORT, { pfad: `/api/agent/feedback?projekt_ordner=${encodeURIComponent(projekt)}`, headers: { "x-urs-agent": AGENT } });
    expect(fb.status).toBe(200);
    expect(fb.json.offeneKommentare).toEqual([expect.objectContaining({ id: "c1", text: "Bitte kürzer" })]);
    expect(fb.json.unbeantworteteFragen).toEqual([expect.objectContaining({ id: "F1", text: "Welche Farbe?" })]);
    expect(fb.json.darfBauen).toBe(false);
    expect(typeof fb.json.stand).toBe("string");
  });

  it("ohne bekannten Stand keine neue Version über offene Rückmeldung", async () => {
    const nochmal = await roh(PORT, {
      pfad: "/api/agent/plan", methode: "POST", headers: agentKopf,
      body: { projekt_ordner: projekt, urs: minimaleUrs() },
    });
    expect(nochmal.status).toBe(409);
    expect(nochmal.json.fehler).toMatch(/geändert/);
    expect(ladeProjekt(projekt)?.aktuelleVersion).toBe(1);
  });

  it("nach der Freigabe in der App darf der Agent die Fassung holen, vorher nicht die approved-Route", async () => {
    const vorher = await roh(PORT, { pfad: `/api/agent/approved?projekt_ordner=${encodeURIComponent(projekt)}`, headers: { "x-urs-agent": AGENT } });
    expect(vorher.status).toBe(409);

    const a = ladeArbeit(projekt);
    speichereArbeit(projekt, { ...a, kommentare: [], antworten: { F1: "Blau" } });
    freigeben(projekt, 1);

    const bau = await roh(PORT, { pfad: "/api/agent/build", methode: "POST", headers: agentKopf, body: { projekt_ordner: projekt } });
    expect(bau.status).toBe(200);
    expect(bau.json.darfBauen).toBe(true);
    expect(bau.json.inhalt.name).toBe("Testprojekt");
    const frei = await roh(PORT, { pfad: `/api/agent/approval?projekt_ordner=${encodeURIComponent(projekt)}`, headers: { "x-urs-agent": AGENT } });
    expect(frei.json).toMatchObject({ freigegeben: true, darfBauen: true, version: 1 });
  });

  it("behauptete Freigabe ohne Nachweis in dieser App lässt nicht bauen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "urs-agent-falsch-"));
    try {
      const plan = await roh(PORT, {
        pfad: "/api/agent/plan", methode: "POST", headers: agentKopf, body: { projekt_ordner: dir, urs: minimaleUrs() },
      });
      expect(plan.status).toBe(200);
      writeFileSync(join(dir, ".urs", "projekt.json"), JSON.stringify({ name: "X", status: "freigegeben", aktuelleVersion: 1, freigegebeneVersion: 1 }));
      const bau = await roh(PORT, { pfad: "/api/agent/build", methode: "POST", headers: agentKopf, body: { projekt_ordner: dir } });
      expect(bau.status).toBe(409);
      expect(bau.json.fehler).toMatch(/nicht nachgewiesen|Nicht freigegeben/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("Verbindung: nur mit dem Oberflächenschlüssel, im Betrieb ohne ihn nicht über HTTP", async () => {
    expect((await roh(PORT, { pfad: "/api/agent/verbindung" })).status).toBe(403);
    expect((await roh(PORT, { pfad: "/api/agent/verbindung", headers: { "x-urs-agent": AGENT } })).status).toBe(403);
    const ok = await roh(PORT, { pfad: "/api/agent/verbindung", headers: { "x-urs-schluessel": UI } });
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ base: `http://127.0.0.1:${PORT}`, header: "x-urs-agent", key: AGENT });
    const ohneFenster = await roh(PORT_OHNE, { pfad: "/api/agent/verbindung" });
    expect(ohneFenster.status).toBe(200);
    expect(ohneFenster.json.key).toBeNull();
    expect(JSON.stringify(ohneFenster.json)).not.toContain(AGENT);
  });

  it("Anbieter wählen: Claude ist der Anfang, Grok nur nach PUT, Umgebung sperrt das", async () => {
    expect((await roh(PORT, { pfad: "/api/anbieter", headers: { "x-urs-schluessel": UI } })).json).toEqual({ anbieter: "claude" });
    const ohne = await roh(PORT, { pfad: "/api/anbieter", methode: "PUT", headers: { "content-type": "application/json", "x-urs-schluessel": UI }, body: { anbieter: "grok" } });
    expect(ohne.status).toBe(403); // ändernde Anfrage ohne Origin
    const gesetzt = await roh(PORT, { pfad: "/api/anbieter", methode: "PUT", headers: uiKopf, body: { anbieter: "grok" } });
    expect(gesetzt.json).toEqual({ anbieter: "grok" });
    expect((await roh(PORT, { pfad: "/api/anbieter", headers: { "x-urs-schluessel": UI } })).json).toEqual({ anbieter: "grok" });
    process.env.URS_APP_ANBIETER = "claude";
    const fest = await roh(PORT, { pfad: "/api/anbieter", methode: "PUT", headers: uiKopf, body: { anbieter: "grok" } });
    expect(fest.status).toBe(409);
    delete process.env.URS_APP_ANBIETER;
    await roh(PORT, { pfad: "/api/anbieter", methode: "PUT", headers: uiKopf, body: { anbieter: "claude" } });
  });

  it("POST ohne JSON ist 415", async () => {
    const res = await roh(PORT, { pfad: "/api/agent/plan", methode: "POST", headers: { "x-urs-agent": AGENT, "content-type": "text/plain" }, body: {} });
    expect(res.status).toBe(415);
  });
});
