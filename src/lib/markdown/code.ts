/**
 * Regular expression source for text that is code, or a character after a
 * backslash, so that brackets in it are not read as links. Combine it with
 * what to look for, in one expression, so that whichever starts first wins.
 * Needs the flags `gm`, and to come first: it refers to its own two groups.
 * Code that is only indented, without a fence, is not recognised.
 */
export const CODE_OR_ESCAPE = [
  // A fenced code block, up to its closing fence or the end of the note. [1] the fence
  String.raw`^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(\x60{3,}(?=[^\x60\n]*$)|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t>]*\1[\x60~]*[ \t]*$|(?![\s\S]))|(?![\s\S]))`,
  // An escaped character
  String.raw`\\[\s\S]`,
  // Inline code, within a paragraph. [2] its backticks
  String.raw`(\x60+)(?!\x60)(?:(?!\n[ \t]*\n)[\s\S])*?[^\x60]\2(?!\x60)|\x60+`,
].join("|");
