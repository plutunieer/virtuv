import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { anbieter, anbieterFest, setzeAnbieter } from "../src/anbieter.ts";

const gesichert = { ...process.env };
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "urs-anb-"));
  process.env.URS_APP_HOME = home;
  delete process.env.URS_APP_ANBIETER;
  delete process.env.VIRTUV_PROVIDER;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in gesichert)) delete process.env[k];
  Object.assign(process.env, gesichert);
});

describe("anbieter", () => {
  it("ist Claude, wenn nichts gewählt ist", () => {
    expect(anbieter()).toBe("claude");
    expect(anbieterFest()).toBe(false);
  });

  it("URS_APP_ANBIETER=grok schlägt die Datei", () => {
    setzeAnbieter("claude");
    process.env.URS_APP_ANBIETER = "grok";
    expect(anbieter()).toBe("grok");
    expect(anbieterFest()).toBe(true);
  });

  it("VIRTUV_PROVIDER=grok gilt, wenn URS_APP_ANBIETER fehlt", () => {
    process.env.VIRTUV_PROVIDER = "Grok";
    expect(anbieter()).toBe("grok");
  });

  it("eine ungültige Umgebung fällt auf die Datei zurück, sonst Claude", () => {
    process.env.URS_APP_ANBIETER = "gemini";
    expect(anbieter()).toBe("claude");
    setzeAnbieter("grok");
    expect(anbieter()).toBe("grok");
  });

  it("speichert die Wahl und liest sie wieder", () => {
    setzeAnbieter("grok");
    expect(anbieter()).toBe("grok");
    setzeAnbieter("claude");
    expect(anbieter()).toBe("claude");
  });

  it("kaputte Datei heißt Claude", () => {
    writeFileSync(join(home, "anbieter.json"), "{");
    expect(anbieter()).toBe("claude");
  });

  it("Umgebung claude schlägt eine gespeicherte Grok-Wahl", () => {
    setzeAnbieter("grok");
    process.env.URS_APP_ANBIETER = "claude";
    expect(anbieter()).toBe("claude");
  });
});
