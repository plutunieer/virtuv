import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pruefeSmart, setzePruefer, type Pruefer } from "../src/smart.ts";
import { setzeGrokLauf } from "../src/grok.ts";
import { minimaleUrs, gefragt } from "./fixtures.ts";

const gesichert = { ...process.env };
afterEach(() => {
  setzeGrokLauf(null);
  for (const k of Object.keys(process.env)) if (!(k in gesichert)) delete process.env[k];
  Object.assign(process.env, gesichert);
});

describe("SMART-Prüfer folgt dem Anbieter", () => {
  it("bei Grok die Grok-Argumente, nicht die Claude-CLI", async () => {
    const home = mkdtempSync(join(tmpdir(), "urs-smart-"));
    process.env.URS_APP_HOME = home;
    process.env.URS_APP_ANBIETER = "grok";
    let args: string[] = [];
    setzeGrokLauf(async (a, aufgabe) => {
      args = a;
      const ids = gefragt(aufgabe);
      return JSON.stringify({ text: JSON.stringify({ ergebnisse: ids.map((id) => ({ id, ok: true, grund: "klar" })) }) });
    });
    const projekt = mkdtempSync(join(tmpdir(), "urs-smart-proj-"));
    try {
      const erg = await pruefeSmart(minimaleUrs(), undefined, projekt);
      expect(erg.U1).toEqual({ ok: true, grund: "klar" });
      expect(args).toContain("--json-schema");
      expect(args).toContain("--tools");
      expect(args).toContain("--max-turns");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(projekt, { recursive: true, force: true });
    }
  });

  it("ein gesetzter Test-Prüfer gilt auch bei Grok (Claude-Tests bleiben unabhängig)", async () => {
    process.env.URS_APP_ANBIETER = "grok";
    setzeGrokLauf(async () => { throw new Error("Grok darf hier nicht laufen"); });
    const alt: Pruefer = setzePruefer(async () => ({ ergebnisse: [{ id: "U1", ok: true, grund: "mock" }] }));
    try {
      const erg = await pruefeSmart(minimaleUrs());
      expect(erg.U1.grund).toBe("mock");
    } finally { setzePruefer(alt); }
  });
});
