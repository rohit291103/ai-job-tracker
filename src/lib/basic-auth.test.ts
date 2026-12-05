import { describe, expect, it } from "vitest";
import { basicAuthPasses } from "./basic-auth";

const header = (user: string, pass: string) =>
  `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${pass}`)))}`;

describe("basicAuthPasses", () => {
  it("accepts the right password under any username", () => {
    expect(basicAuthPasses(header("me", "s3cret"), "s3cret")).toBe(true);
    expect(basicAuthPasses(header("", "s3cret"), "s3cret")).toBe(true);
  });

  it("rejects a wrong, longer, shorter or missing password", () => {
    expect(basicAuthPasses(header("me", "s3cres"), "s3cret")).toBe(false);
    expect(basicAuthPasses(header("me", "s3cret!"), "s3cret")).toBe(false);
    expect(basicAuthPasses(header("me", "s3cre"), "s3cret")).toBe(false);
    expect(basicAuthPasses(null, "s3cret")).toBe(false);
  });

  it("keeps everything after the first colon as the password", () => {
    expect(basicAuthPasses(header("me", "a:b:c"), "a:b:c")).toBe(true);
  });

  it("handles a non-ASCII password", () => {
    expect(basicAuthPasses(header("me", "pässwörd"), "pässwörd")).toBe(true);
  });

  it("rejects malformed headers instead of throwing", () => {
    expect(basicAuthPasses("Bearer abc", "s3cret")).toBe(false);
    expect(basicAuthPasses("Basic !!!not-base64", "s3cret")).toBe(false);
    expect(basicAuthPasses(`Basic ${btoa("no-colon")}`, "s3cret")).toBe(false);
  });

  it("never passes when no password is configured", () => {
    expect(basicAuthPasses(header("me", ""), "")).toBe(false);
  });
});
