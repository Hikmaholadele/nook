import { describe, expect, it } from "vitest";
import { sharedLink } from "./share";

const shared = (fields: Record<string, string>) => sharedLink(new URLSearchParams(fields));

describe("sharedLink", () => {
  it("is null when nothing was shared", () => {
    expect(shared({})).toBeNull();
    expect(shared({ id: "1", url: "", text: " " })).toBeNull();
  });

  it("takes the fields as they are when the app fills them in", () => {
    expect(shared({ url: "https://example.com/a?b=1&c=2", title: "A page", text: "Worth reading" })).toEqual({
      url: "https://example.com/a?b=1&c=2",
      title: "A page",
      description: "Worth reading",
    });
  });

  it("finds the link in the text, as Android apps send it", () => {
    expect(shared({ title: "A page", text: "https://example.com/a" })).toEqual({ url: "https://example.com/a", title: "A page", description: "" });
    expect(shared({ text: "“A quote”\nhttps://example.com/a#part" })).toEqual({
      url: "https://example.com/a#part",
      title: "",
      description: "“A quote”",
    });
  });

  it("finds the link in the title", () => {
    expect(shared({ title: "https://example.com/" })).toEqual({ url: "https://example.com/", title: "", description: "" });
  });

  it("leaves out punctuation after the link, but keeps brackets that belong to it", () => {
    expect(shared({ text: "Read this (https://example.com/a)." })?.url).toBe("https://example.com/a");
    expect(shared({ text: "See https://example.com/a, then rest" })?.url).toBe("https://example.com/a");
    expect(shared({ text: "https://en.wikipedia.org/wiki/Nook_(company)" })?.url).toBe("https://en.wikipedia.org/wiki/Nook_(company)");
  });

  it("does not repeat the title in the notes", () => {
    expect(shared({ title: "A page", text: "A page https://example.com/" })?.description).toBe("");
  });

  it("keeps text without a link, so nothing shared is lost", () => {
    expect(shared({ text: "Just a thought" })).toEqual({ url: "", title: "", description: "Just a thought" });
  });

  it("does not take other kinds of address for a link", () => {
    expect(shared({ text: "javascript:alert(1)" })?.url).toBe("");
  });

  it("keeps to the lengths that sync, without cutting an emoji in half", () => {
    const { title, description } = shared({ title: "a".repeat(499) + "😀", text: "b".repeat(6_000) })!;
    expect(title).toBe("a".repeat(499));
    expect(description).toHaveLength(5_000);
  });
});
