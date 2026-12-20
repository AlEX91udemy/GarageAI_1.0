import { describe, expect, it } from "vitest";
import worker, { apiRequest } from "./cloudflare-entry";

describe("Cloudflare API proxy boundary", () => {
  it("explains that Preview registration is unavailable without an API origin", async () => {
    const response = await worker.fetch(new Request("https://preview.example/api/auth/register", { method: "POST" }), {
      API_ORIGIN: "", ASSETS: { fetch: async () => new Response("static") },
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ code: "API_ORIGIN_UNAVAILABLE", error: expect.stringContaining("регистрация") });
  });
  it("does not forward caller-controlled proxy identity headers", () => {
    const request = new Request("https://garageai.site/api/health?check=1", {
      headers: {
        "x-forwarded-for": "203.0.113.9",
        "x-real-ip": "203.0.113.9",
        forwarded: "for=203.0.113.9",
        "cf-connecting-ip": "198.51.100.7",
        accept: "application/json",
      },
    });

    const forwarded = apiRequest(request, "https://origin.example");

    expect(forwarded.url).toBe("https://origin.example/api/health?check=1");
    expect(forwarded.headers.get("x-forwarded-for")).toBe("198.51.100.7");
    expect(forwarded.headers.get("x-real-ip")).toBeNull();
    expect(forwarded.headers.get("forwarded")).toBeNull();
    expect(forwarded.headers.get("accept")).toBe("application/json");
  });

  it("preserves API method and body while rebuilding the request", async () => {
    const request = new Request("https://garageai.site/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "demo@example.test", password: "secret" }),
    });

    const forwarded = apiRequest(request, "https://origin.example");

    expect(forwarded.method).toBe("POST");
    expect(await forwarded.json()).toEqual({ email: "demo@example.test", password: "secret" });
  });
});
